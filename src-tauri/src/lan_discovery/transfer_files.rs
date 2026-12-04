use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use tempfile::TempDir;

const MAX_ENTRIES: usize = 20_000;
const MAX_DEPTH: usize = 64;
const MAX_FRAME: usize = 8 * 1024 * 1024;
pub(super) const DROP_CHUNK_SIZE: usize = 512 * 1024;

#[derive(Deserialize, Serialize)]
pub(crate) struct Entry {
    parts: Vec<String>,
    bytes: Option<u64>,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Offer {
    pub(super) sender: String,
    entries: Vec<Entry>,
}

pub(super) struct StagedDrop {
    directory: TempDir,
    roots: Vec<PathBuf>,
    files: Vec<Option<(PathBuf, u64)>>,
}

impl StagedDrop {
    pub(super) fn create(entries: Vec<Entry>) -> io::Result<Self> {
        let offer = Offer {
            sender: String::new(),
            entries,
        };
        offer.validate()?;
        let directory = tempfile::tempdir()?;
        let mut roots = Vec::new();
        let mut files = Vec::with_capacity(offer.entries.len());
        for entry in offer.entries {
            let path = entry
                .parts
                .iter()
                .fold(directory.path().to_owned(), |path, part| path.join(part));
            if entry.parts.len() == 1 {
                roots.push(path.clone());
            }
            if let Some(bytes) = entry.bytes {
                File::create_new(&path)?;
                files.push(Some((path, bytes)));
            } else {
                fs::create_dir(path)?;
                files.push(None);
            }
        }
        Ok(Self {
            directory,
            roots,
            files,
        })
    }

    pub(super) fn append(&mut self, index: usize, offset: u64, bytes: &[u8]) -> io::Result<()> {
        let (path, expected) = self
            .files
            .get(index)
            .and_then(Option::as_ref)
            .ok_or_else(|| invalid("拖入文件的索引无效。"))?;
        let mut file = fs::OpenOptions::new().append(true).open(path)?;
        if bytes.is_empty()
            || bytes.len() > DROP_CHUNK_SIZE
            || file.metadata()?.len() != offset
            || offset
                .checked_add(bytes.len() as u64)
                .is_none_or(|end| end > *expected)
        {
            return Err(invalid("拖入文件的数据分段无效。"));
        }
        file.write_all(bytes)
    }

    pub(super) fn finish(self) -> io::Result<(TempDir, Vec<PathBuf>)> {
        for (path, expected) in self.files.into_iter().flatten() {
            if path.metadata()?.len() != expected {
                return Err(invalid("拖入的文件未读取完整，请重试。"));
            }
        }
        Ok((self.directory, self.roots))
    }
}

pub(super) enum ReceiveProgress<'a> {
    File { name: &'a str, bytes: u64 },
    Bytes(u64),
}

#[derive(Debug, Deserialize, PartialEq, Serialize)]
pub(super) enum Reply {
    Accept,
    Decline,
    Done,
    Failed,
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

pub(super) fn write_frame(stream: &mut impl Write, value: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec(value)?;
    if bytes.len() > MAX_FRAME {
        return Err(invalid("传输清单过大。"));
    }
    stream.write_all(&(bytes.len() as u32).to_be_bytes())?;
    stream.write_all(&bytes)?;
    stream.flush()
}

pub(super) fn read_frame<T: DeserializeOwned>(stream: &mut impl Read) -> io::Result<T> {
    let mut size = [0; 4];
    stream.read_exact(&mut size)?;
    let size = u32::from_be_bytes(size) as usize;
    if size > MAX_FRAME {
        return Err(invalid("传输清单过大。"));
    }
    let mut bytes = vec![0; size];
    stream.read_exact(&mut bytes)?;
    Ok(serde_json::from_slice(&bytes)?)
}

fn valid_component(name: &str) -> bool {
    if name.is_empty()
        || name.len() > 255
        || name.ends_with([' ', '.'])
        || name.contains(['/', '\\', ':', '<', '>', '"', '|', '?', '*'])
        || name.chars().any(char::is_control)
    {
        return false;
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    !matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) && !["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|suffix| {
            matches!(
                suffix,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    })
}

impl Offer {
    pub(super) fn validate(&self) -> io::Result<u64> {
        if self.entries.is_empty() || self.entries.len() > MAX_ENTRIES {
            return Err(invalid("传输清单中的项目数量无效。"));
        }
        let mut seen = HashMap::<&[String], bool>::new();
        let mut bytes = 0_u64;
        for entry in &self.entries {
            let parts = entry.parts.as_slice();
            if parts.is_empty()
                || parts.len() > MAX_DEPTH
                || !parts.iter().all(|part| valid_component(part))
            {
                return Err(invalid("文件名或文件夹路径无法用于传输。"));
            }
            if parts.len() > 1 && seen.get(&parts[..parts.len() - 1]) != Some(&true) {
                return Err(invalid("传输清单中的文件夹结构无效。"));
            }
            if seen.insert(parts, entry.bytes.is_none()).is_some() {
                return Err(invalid("存在同名项目，请分开传输。"));
            }
            bytes = bytes
                .checked_add(entry.bytes.unwrap_or(0))
                .ok_or_else(|| invalid("传输体积过大。"))?;
        }
        Ok(bytes)
    }

    pub(super) fn first_item(&self) -> Option<(&str, u64)> {
        let entry = self
            .entries
            .iter()
            .find(|entry| entry.bytes.is_some())
            .or(self.entries.first())?;
        Some((entry.parts.last()?.as_str(), entry.bytes.unwrap_or(0)))
    }
}

pub(super) struct Selection {
    pub(super) offer: Offer,
    sources: Vec<PathBuf>,
}

impl Selection {
    pub(super) fn scan(paths: Vec<PathBuf>, sender: String, stop: &AtomicBool) -> io::Result<Self> {
        let mut selection = Self {
            offer: Offer {
                sender,
                entries: Vec::new(),
            },
            sources: Vec::new(),
        };
        for path in paths {
            selection.visit(path, &[], stop)?;
        }
        selection.offer.validate()?;
        Ok(selection)
    }

    fn visit(&mut self, path: PathBuf, parent: &[String], stop: &AtomicBool) -> io::Result<()> {
        check_running(stop)?;
        if !path.is_absolute() || parent.len() >= MAX_DEPTH || self.sources.len() == MAX_ENTRIES {
            return Err(invalid("所选项目的路径、层级或数量超出传输范围。"));
        }
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .filter(|name| valid_component(name))
            .ok_or_else(|| invalid("文件名或文件夹名称无法用于传输。"))?;
        let mut parts = parent.to_vec();
        parts.push(name.to_owned());
        let metadata = fs::symlink_metadata(&path)?;
        let bytes = if metadata.is_file() {
            Some(metadata.len())
        } else if metadata.is_dir() {
            None
        } else {
            return Err(invalid("暂不支持符号链接或特殊文件。"));
        };
        self.offer.entries.push(Entry {
            parts: parts.clone(),
            bytes,
        });
        self.sources.push(path.clone());
        if bytes.is_none() {
            for child in path.read_dir()? {
                self.visit(child?.path(), &parts, stop)?;
            }
        }
        Ok(())
    }

    pub(super) fn send(
        &self,
        stream: &mut impl Write,
        stop: &AtomicBool,
        mut progress: impl FnMut(u64),
    ) -> io::Result<()> {
        let mut sent = 0;
        for (entry, path) in self.offer.entries.iter().zip(&self.sources) {
            check_running(stop)?;
            if let Some(bytes) = entry.bytes {
                let metadata = fs::symlink_metadata(path)?;
                if !metadata.is_file() || metadata.len() != bytes {
                    return Err(invalid("所选文件已变更，请重新选择。"));
                }
                copy_exact(File::open(path)?, &mut *stream, bytes, stop, |count| {
                    sent += count;
                    progress(sent);
                })?;
            }
        }
        stream.flush()
    }
}

pub(super) fn receive(
    offer: &Offer,
    root: &Path,
    stream: &mut impl Read,
    stop: &AtomicBool,
    mut progress: impl FnMut(ReceiveProgress<'_>),
) -> io::Result<PathBuf> {
    offer.validate()?;
    fs::create_dir_all(root)?;
    // Keep partial transfers disposable and put each batch in its own unique directory.
    let batch = tempfile::Builder::new()
        .prefix("Arrodes-")
        .tempdir_in(root)?;
    for entry in &offer.entries {
        check_running(stop)?;
        let path = entry
            .parts
            .iter()
            .fold(batch.path().to_owned(), |path, part| path.join(part));
        if let Some(bytes) = entry.bytes {
            progress(ReceiveProgress::File {
                name: entry.parts.last().unwrap().as_str(),
                bytes,
            });
            let mut file = File::create_new(path)?;
            let mut received = 0;
            copy_exact(&mut *stream, &mut file, bytes, stop, |count| {
                received += count;
                progress(ReceiveProgress::Bytes(received));
            })?;
            file.sync_all()?;
        } else {
            fs::create_dir(path)?;
        }
    }
    check_running(stop)?;
    Ok(batch.keep())
}

pub(super) fn check_running(stop: &AtomicBool) -> io::Result<()> {
    if stop.load(Ordering::Acquire) {
        return Err(io::Error::other("局域网传输已中断。"));
    }
    Ok(())
}

fn copy_exact(
    mut input: impl Read,
    mut output: impl Write,
    mut remaining: u64,
    stop: &AtomicBool,
    mut progress: impl FnMut(u64),
) -> io::Result<()> {
    let mut buffer = [0; 64 * 1024];
    while remaining != 0 {
        check_running(stop)?;
        let length = remaining.min(buffer.len() as u64) as usize;
        let count = input.read(&mut buffer[..length])?;
        if count == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "文件没有传输完整。",
            ));
        }
        output.write_all(&buffer[..count])?;
        remaining -= count as u64;
        progress(count as u64);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn staged_selection_keeps_dirs_and_requires_sequential_complete_chunks() {
        let mut stage = StagedDrop::create(vec![
            Entry {
                parts: vec!["资料".into()],
                bytes: None,
            },
            Entry {
                parts: vec!["资料".into(), "空目录".into()],
                bytes: None,
            },
            Entry {
                parts: vec!["资料".into(), "内容.txt".into()],
                bytes: Some(6),
            },
        ])
        .unwrap();
        assert!(stage.append(2, 3, b"two").is_err());
        stage.append(2, 0, b"one").unwrap();
        assert!(stage.append(2, 0, b"one").is_err());
        assert!(stage.append(2, 3, b"wrong size").is_err());
        stage.append(2, 3, b"two").unwrap();
        let (temp, roots) = stage.finish().unwrap();
        assert!(roots[0].join("空目录").is_dir());
        assert_eq!(fs::read(roots[0].join("内容.txt")).unwrap(), b"onetwo");
        drop(temp);
        assert!(!roots[0].exists());
    }

    #[test]
    fn receive_reports_current_file_and_resets_progress_for_next_file() {
        let root = tempfile::tempdir().unwrap();
        let offer = Offer {
            sender: "Device".into(),
            entries: vec![
                Entry {
                    parts: vec!["资料".into()],
                    bytes: None,
                },
                Entry {
                    parts: vec!["资料".into(), "a.txt".into()],
                    bytes: Some(3),
                },
                Entry {
                    parts: vec!["b.txt".into()],
                    bytes: Some(5),
                },
            ],
        };
        assert_eq!(offer.validate().unwrap(), 8);
        assert_eq!(offer.first_item(), Some(("a.txt", 3)));
        let mut updates = Vec::new();
        receive(
            &offer,
            root.path(),
            &mut &b"onetwoth"[..],
            &AtomicBool::new(false),
            |event| {
                updates.push(match event {
                    ReceiveProgress::File { name, bytes } => (Some(name.to_owned()), bytes),
                    ReceiveProgress::Bytes(bytes) => (None, bytes),
                });
            },
        )
        .unwrap();
        assert_eq!(
            updates,
            vec![
                (Some("a.txt".into()), 3),
                (None, 3),
                (Some("b.txt".into()), 5),
                (None, 5)
            ]
        );
    }

    #[test]
    fn rejects_unsafe_names_and_missing_parents_before_creating_any_files() {
        for parts in [
            vec!["..", "example.txt"],
            vec!["invalid/part"],
            vec!["NUL.txt"],
            vec!["missing", "child"],
        ] {
            let offer = Offer {
                sender: "Device".into(),
                entries: vec![Entry {
                    parts: parts.into_iter().map(str::to_owned).collect(),
                    bytes: Some(0),
                }],
            };
            assert!(offer.validate().is_err());
        }
    }

    #[test]
    fn interrupted_receive_removes_incomplete_batch() {
        let root = tempfile::tempdir().unwrap();
        let offer = Offer {
            sender: "Device".into(),
            entries: vec![Entry {
                parts: vec!["example.txt".into()],
                bytes: Some(12),
            }],
        };
        let error = receive(
            &offer,
            root.path(),
            &mut &b"partial"[..],
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::UnexpectedEof);
        assert_eq!(root.path().read_dir().unwrap().count(), 0);
    }
}
