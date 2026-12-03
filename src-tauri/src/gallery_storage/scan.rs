use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::SystemTime,
};

use serde::{Deserialize, Serialize};
use tauri::{Manager, State, WebviewWindow, async_runtime::spawn_blocking};
use tokio::sync::Semaphore;

use super::{
    LEGACY_EXAMPLES, UPLOAD_FILE_PREFIX, copy_photo, gallery_subdirectory, has_image_extension,
    image_metadata, link_or_copy_photo, require_main_window, with_storage,
};

const PAGE_SIZE: usize = 36;

pub struct GalleryScan {
    next_id: AtomicU32,
    current: Mutex<Option<(u32, Arc<Scan>)>>,
    thumbnails: Semaphore,
}

impl Default for GalleryScan {
    fn default() -> Self {
        Self {
            next_id: AtomicU32::default(),
            current: Mutex::default(),
            thumbnails: Semaphore::new(4),
        }
    }
}

impl GalleryScan {
    fn current(&self) -> Result<MutexGuard<'_, Option<(u32, Arc<Scan>)>>, String> {
        self.current
            .lock()
            .map_err(|_| "磁盘扫描暂时不可用。".into())
    }

    fn get(&self, id: u32) -> Result<Arc<Scan>, String> {
        self.current()?
            .as_ref()
            .filter(|(current_id, _)| *current_id == id)
            .map(|(_, scan)| Arc::clone(scan))
            .ok_or_else(|| "本次扫描已关闭，请重新扫描。".into())
    }
}

struct Scan {
    gallery_root: PathBuf,
    excluded: Vec<PathBuf>,
    stopped: AtomicBool,
    results: Mutex<ScanResults>,
    importing: Mutex<()>,
}

#[derive(Default)]
struct ScanResults {
    files: Vec<ScannedFile>,
    skipped: usize,
    done: bool,
}

impl Scan {
    fn results(&self) -> Result<MutexGuard<'_, ScanResults>, String> {
        self.results.lock().map_err(|_| "无法读取扫描结果。".into())
    }

    fn publish(&self, pending: &mut ScanResults, done: bool) -> Result<(), String> {
        let mut results = self.results()?;
        results.files.append(&mut pending.files);
        results.skipped += std::mem::take(&mut pending.skipped);
        results.done = done;
        Ok(())
    }
}

#[derive(Clone)]
struct ScannedFile {
    path: PathBuf,
    revision: FileRevision,
    imported: bool,
}

#[derive(Clone, PartialEq, Eq)]
struct FileRevision {
    bytes: u64,
    modified: Option<SystemTime>,
    #[cfg(unix)]
    identity: (u64, u64),
}

impl From<&fs::Metadata> for FileRevision {
    fn from(metadata: &fs::Metadata) -> Self {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Self {
            bytes: metadata.len(),
            modified: metadata.modified().ok(),
            #[cfg(unix)]
            identity: (metadata.dev(), metadata.ino()),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanPage {
    page_size: usize,
    total: usize,
    skipped: usize,
    done: bool,
    photos: Vec<ScanPhoto>,
}

#[derive(Serialize)]
struct ScanPhoto {
    id: usize,
    path: PathBuf,
    filename: String,
    imported: bool,
}

#[cfg(not(target_os = "windows"))]
fn disk_roots() -> Vec<PathBuf> {
    #[cfg(target_os = "linux")]
    if Path::new("/run/media").is_dir() {
        return vec![PathBuf::from("/"), PathBuf::from("/run/media")];
    }
    vec![PathBuf::from("/")]
}

#[cfg(target_os = "windows")]
fn disk_roots() -> Vec<PathBuf> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLogicalDrives() -> u32;
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    // Include fixed disks, removable media, optical disks and RAM disks.
    let drives = unsafe { GetLogicalDrives() };
    (0..26)
        .filter(|index| drives & (1 << index) != 0)
        .filter_map(|index| {
            let letter = b'A' + index;
            let root = [u16::from(letter), u16::from(b':'), u16::from(b'\\'), 0];
            let kind = unsafe { GetDriveTypeW(root.as_ptr()) };
            matches!(kind, 2 | 3 | 5 | 6)
                .then(|| PathBuf::from(format!("{}:\\", char::from(letter))))
        })
        .collect()
}

#[cfg(target_os = "macos")]
fn system_directory(path: &Path) -> bool {
    [
        "/Applications",
        "/Library",
        "/System",
        "/bin",
        "/dev",
        "/opt/homebrew",
        "/opt/local",
        "/private",
        "/sbin",
        "/usr",
    ]
    .iter()
    .any(|directory| path == Path::new(directory))
        || path.parent().is_some_and(|user| {
            user.parent() == Some(Path::new("/Users"))
                && user != Path::new("/Users/Shared")
                && matches!(
                    path.file_name().and_then(|name| name.to_str()),
                    Some("Applications" | "Library")
                )
        })
}

#[cfg(target_os = "linux")]
fn system_directory(path: &Path) -> bool {
    [
        "/bin",
        "/boot",
        "/dev",
        "/etc",
        "/lib",
        "/lib32",
        "/lib64",
        "/opt",
        "/proc",
        "/run",
        "/sbin",
        "/snap",
        "/sys",
        "/usr",
        "/var/cache",
        "/var/lib",
        "/var/snap",
        "/var/tmp",
    ]
    .iter()
    .any(|directory| path == Path::new(directory))
}

#[cfg(target_os = "windows")]
fn system_directory(path: &Path) -> bool {
    let Some(parent) = path.parent() else {
        return false;
    };
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    if parent.parent().is_none() {
        return [
            "$Recycle.Bin",
            "Program Files",
            "Program Files (x86)",
            "ProgramData",
            "Recovery",
            "System Volume Information",
            "Windows",
            "WindowsApps",
            "WpSystem",
        ]
        .iter()
        .any(|directory| name.eq_ignore_ascii_case(directory));
    }
    name.eq_ignore_ascii_case("AppData")
        && parent.parent().is_some_and(|users| {
            users.parent().is_some_and(|root| root.parent().is_none())
                && users
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.eq_ignore_ascii_case("Users"))
        })
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn system_directory(_path: &Path) -> bool {
    false
}

fn application_resources(directory: &Path) -> bool {
    if matches!(
        directory.file_name().and_then(|name| name.to_str()),
        Some(".cache" | ".config" | ".git" | ".Trash" | ".Trashes" | "__MACOSX" | "node_modules")
    ) || [".local/share", ".local/state"]
        .iter()
        .any(|path| directory.ends_with(path))
    {
        return true;
    }
    directory.extension().is_some_and(|extension| {
        [
            "app",
            "appex",
            "aplibrary",
            "bundle",
            "framework",
            "kext",
            "migratedphotolibrary",
            "photolibrary",
            "photoslibrary",
            "pkg",
            "plugin",
            "sparsebundle",
            "xcassets",
        ]
        .iter()
        .any(|suffix| extension.eq_ignore_ascii_case(suffix))
    })
}

fn scan_image(path: &Path) -> bool {
    has_image_extension(path)
        && !path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("ico"))
        && !path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("._"))
}

fn scan_disks(scan: &Scan, mut directories: Vec<PathBuf>) -> Result<(), String> {
    let roots: HashSet<_> = directories.iter().cloned().collect();
    #[cfg(target_os = "linux")]
    let mut visited = HashSet::new();
    let mut pending = ScanResults::default();
    while let Some(directory) = directories.pop() {
        if scan.stopped.load(Ordering::Relaxed) {
            break;
        }
        if scan.excluded.iter().any(|path| directory.starts_with(path))
            || system_directory(&directory)
            || application_resources(&directory)
        {
            continue;
        }
        #[cfg(target_os = "linux")]
        if let Ok(metadata) = fs::symlink_metadata(&directory) {
            use std::os::unix::fs::MetadataExt;
            if !visited.insert((metadata.dev(), metadata.ino())) {
                continue;
            }
        }
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(_) => {
                pending.skipped += 1;
                continue;
            }
        };
        for entry in entries {
            if scan.stopped.load(Ordering::Relaxed) {
                break;
            }
            let Ok(entry) = entry else {
                pending.skipped += 1;
                continue;
            };
            let Ok(kind) = entry.file_type() else {
                pending.skipped += 1;
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                #[cfg(target_os = "windows")]
                {
                    use std::os::windows::fs::MetadataExt;
                    // Directory junctions and mounted drive aliases are reparse points.
                    if !entry
                        .metadata()
                        .is_ok_and(|file| file.file_attributes() & 0x400 == 0)
                    {
                        continue;
                    }
                }
                if !roots.contains(&path) {
                    directories.push(path);
                }
            } else if kind.is_file() && scan_image(&path) {
                match entry.metadata() {
                    Ok(metadata) if path.to_str().is_some() => pending.files.push(ScannedFile {
                        path,
                        revision: FileRevision::from(&metadata),
                        imported: false,
                    }),
                    _ => pending.skipped += 1,
                }
                if pending.files.len() >= PAGE_SIZE {
                    scan.publish(&mut pending, false)?;
                }
            }
        }
        if !pending.files.is_empty() || pending.skipped >= PAGE_SIZE {
            scan.publish(&mut pending, false)?;
        }
    }
    scan.publish(&mut pending, true)
}

#[tauri::command]
pub async fn start_gallery_scan(
    window: WebviewWindow,
    state: State<'_, GalleryScan>,
) -> Result<u32, String> {
    require_main_window(&window)?;
    let app = window.app_handle();
    let (gallery_root, excluded) = with_storage(app, |paths| {
        let root = paths.load()?;
        let canonical_root =
            dunce::canonicalize(&root).map_err(|error| format!("无法访问画廊目录。{error}"))?;
        let mut excluded = vec![
            root.clone(),
            canonical_root,
            paths.default_directory.clone(),
        ];
        excluded.extend(dunce::canonicalize(paths.default_directory));
        Ok((root, excluded))
    })?;
    let mut roots = disk_roots();
    let paths = app.path();
    // The scanner takes directories from the end, so personal folders are scanned first.
    let mut personal = vec![paths.home_dir()];
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    personal.push(paths.desktop_dir());
    personal.extend([
        paths.document_dir(),
        paths.download_dir(),
        paths.picture_dir(),
    ]);
    for directory in personal.into_iter().flatten() {
        if let Ok(directory) = dunce::canonicalize(directory)
            && directory.is_dir()
            && !directory.ancestors().any(application_resources)
            && !roots.contains(&directory)
        {
            roots.push(directory);
        }
    }
    let scan = Arc::new(Scan {
        gallery_root,
        excluded,
        stopped: AtomicBool::default(),
        results: Mutex::default(),
        importing: Mutex::default(),
    });
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    if let Some((_, previous)) = state.current()?.replace((id, Arc::clone(&scan))) {
        previous.stopped.store(true, Ordering::Relaxed);
    }
    spawn_blocking(move || {
        if let Err(error) = scan_disks(&scan, roots) {
            eprintln!("{error}");
        }
    });
    Ok(id)
}

#[tauri::command]
pub async fn get_gallery_scan(
    window: WebviewWindow,
    state: State<'_, GalleryScan>,
    scan_id: u32,
    page: usize,
) -> Result<ScanPage, String> {
    require_main_window(&window)?;
    let scan = state.get(scan_id)?;
    let results = scan.results()?;
    let start = page.saturating_mul(PAGE_SIZE);
    Ok(ScanPage {
        page_size: PAGE_SIZE,
        total: results.files.len(),
        skipped: results.skipped,
        done: results.done,
        photos: results
            .files
            .iter()
            .enumerate()
            .skip(start)
            .take(PAGE_SIZE)
            .map(|(id, file)| ScanPhoto {
                id,
                path: file.path.clone(),
                filename: file
                    .path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                imported: file.imported,
            })
            .collect(),
    })
}

#[tauri::command]
pub async fn stop_gallery_scan(
    window: WebviewWindow,
    state: State<'_, GalleryScan>,
    scan_id: u32,
    discard: bool,
) -> Result<(), String> {
    require_main_window(&window)?;
    let mut current = state.current()?;
    if let Some((id, scan)) = current.as_ref()
        && *id == scan_id
    {
        scan.stopped.store(true, Ordering::Relaxed);
        if discard {
            current.take();
        }
    }
    Ok(())
}

fn check_source(file: &ScannedFile) -> Result<(), String> {
    if fs::symlink_metadata(&file.path)
        .is_ok_and(|metadata| metadata.is_file() && FileRevision::from(&metadata) == file.revision)
        && dunce::canonicalize(&file.path).is_ok_and(|path| path == file.path)
    {
        Ok(())
    } else {
        Err("原文件已变更或无法访问，请重新扫描。".into())
    }
}

#[tauri::command]
pub async fn get_gallery_scan_thumbnail(
    window: WebviewWindow,
    state: State<'_, GalleryScan>,
    scan_id: u32,
    photo_id: usize,
) -> Result<Option<String>, String> {
    require_main_window(&window)?;
    let _permit = state
        .thumbnails
        .acquire()
        .await
        .map_err(|_| "无法加载缩略图。")?;
    let scan = state.get(scan_id)?;
    let file = scan
        .results()?
        .files
        .get(photo_id)
        .filter(|file| !file.imported)
        .cloned()
        .ok_or("图片已不在扫描结果中。")?;
    spawn_blocking(move || {
        check_source(&file)?;
        Ok(image_metadata::thumbnail(&file.path, 192))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportMode {
    Copy,
    Move,
}

#[derive(Serialize)]
struct ImportFailure {
    path: PathBuf,
    message: String,
}

#[derive(Default, Serialize)]
pub struct ImportReport {
    imported: Vec<usize>,
    failures: Vec<ImportFailure>,
}

fn import_file(
    file: &ScannedFile,
    directory: &Path,
    mode: ImportMode,
    default_root: bool,
) -> Result<(), String> {
    check_source(file)?;
    let filename = file
        .path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("图片文件名无效。")?;
    if image_metadata::read(&file.path).is_none() {
        return Err("无法读取此图片格式或文件已损坏。".into());
    }
    // These names have special handling when the default gallery indexes its files.
    let reserved = default_root
        && (filename.starts_with(UPLOAD_FILE_PREFIX)
            || LEGACY_EXAMPLES.iter().any(|(name, _, _)| *name == filename));
    let stem = file
        .path
        .file_stem()
        .and_then(|name| name.to_str())
        .ok_or("图片文件名无效。")?;
    let extension = file
        .path
        .extension()
        .and_then(|extension| extension.to_str())
        .ok_or("图片扩展名无效。")?;
    for index in 1..=10_000 {
        let name = match index {
            1 if reserved => format!("导入-{filename}"),
            1 => filename.to_owned(),
            _ if reserved => format!("导入-{stem} ({index}).{extension}"),
            _ => format!("{stem} ({index}).{extension}"),
        };
        let destination = directory.join(name);
        if destination.symlink_metadata().is_ok() {
            continue;
        }
        let transfer = match mode {
            ImportMode::Copy => copy_photo(&file.path, &destination),
            ImportMode::Move => link_or_copy_photo(&file.path, &destination),
        };
        match transfer {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("无法写入画廊。{error}")),
            Ok(()) => {}
        }
        let finish = check_source(file).and_then(|()| match mode {
            ImportMode::Copy => Ok(()),
            ImportMode::Move => {
                fs::remove_file(&file.path).map_err(|error| format!("无法移除原文件。{error}"))
            }
        });
        if let Err(error) = finish {
            return match fs::remove_file(&destination) {
                Ok(()) => Err(error),
                Err(cleanup) => Err(format!(
                    "{error}无法清理画廊副本（{}）。{cleanup}",
                    destination.display()
                )),
            };
        }
        return Ok(());
    }
    Err("目标文件夹中有过多同名图片。".into())
}

#[tauri::command]
pub async fn import_gallery_scan(
    window: WebviewWindow,
    state: State<'_, GalleryScan>,
    scan_id: u32,
    photo_ids: Vec<usize>,
    mode: ImportMode,
    root_directory: PathBuf,
    folder: Option<String>,
) -> Result<ImportReport, String> {
    require_main_window(&window)?;
    let app = window.app_handle().clone();
    let scan = state.get(scan_id)?;
    spawn_blocking(move || {
        let _import = scan
            .importing
            .try_lock()
            .map_err(|_| "正在导入所选图片。")?;
        let (directory, default_root) = with_storage(&app, |paths| {
            let root = paths.load()?;
            if root != root_directory || root != scan.gallery_root {
                return Err("画廊存储目录已变更，请重新扫描。".into());
            }
            let directory = match &folder {
                Some(name) => gallery_subdirectory(&root, name)?,
                None => root.clone(),
            };
            Ok((
                directory,
                folder.is_none() && root == paths.default_directory,
            ))
        })?;
        let directory = dunce::canonicalize(&directory)
            .map_err(|error| format!("目标文件夹不可用。{error}"))?;
        let mut report = ImportReport::default();
        for id in photo_ids {
            let Some(file) = scan
                .results()?
                .files
                .get(id)
                .filter(|file| !file.imported)
                .cloned()
            else {
                continue;
            };
            match import_file(&file, &directory, mode, default_root) {
                Ok(()) => {
                    scan.results()?.files[id].imported = true;
                    report.imported.push(id);
                }
                Err(message) => report.failures.push(ImportFailure {
                    path: file.path,
                    message,
                }),
            }
        }
        Ok(report)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    const IMAGE: &[u8] = include_bytes!("../../tests/fixtures/gallery-image.webp");

    fn scanned_file(path: &Path) -> ScannedFile {
        let path = dunce::canonicalize(path).unwrap();
        let revision = FileRevision::from(&fs::metadata(&path).unwrap());
        ScannedFile {
            path,
            revision,
            imported: false,
        }
    }

    #[test]
    fn scan_excludes_gallery_and_returns_nested_images() {
        let disk = TempDir::new().unwrap();
        let gallery = disk.path().join("image-gallery");
        let pictures = disk.path().join("Pictures");
        fs::create_dir(&gallery).unwrap();
        fs::create_dir(&pictures).unwrap();
        fs::write(gallery.join("already-imported.webp"), IMAGE).unwrap();
        fs::write(pictures.join("outside.WEBP"), IMAGE).unwrap();
        fs::write(pictures.join("notes.txt"), "text").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&pictures, disk.path().join("alias")).unwrap();
        let scan = Scan {
            gallery_root: gallery.clone(),
            excluded: vec![gallery],
            stopped: AtomicBool::default(),
            results: Mutex::default(),
            importing: Mutex::default(),
        };

        scan_disks(&scan, vec![disk.path().to_path_buf(), pictures.clone()]).unwrap();

        let results = scan.results().unwrap();
        assert!(results.done);
        assert_eq!(results.files.len(), 1);
        assert_eq!(results.files[0].path, pictures.join("outside.WEBP"));
    }

    #[test]
    fn scan_prioritizes_personal_folders_and_skips_application_resources() {
        let disk = TempDir::new().unwrap();
        let root = disk.path();
        let documents = root.join("Documents");
        let pictures = root.join("Pictures");
        for path in [
            "Documents/project/icon.png",
            "Documents/Toolkit.APP/Contents/Resources/icon.png",
            "Documents/project/Assets.xcassets/AppIcon.appiconset/icon.png",
            "Documents/project/node_modules/component/logo.png",
            "Pictures/holiday.webp",
            "Pictures/Photos Library.photoslibrary/originals/photo.webp",
            "Pictures/._holiday.webp",
            "Documents/application.ico",
            ".cache/application/preview.webp",
            ".local/share/icons/theme/icon.png",
            "Photo Archive/portrait.webp",
        ] {
            let path = root.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, IMAGE).unwrap();
        }
        let scan = Scan {
            gallery_root: root.join("image-gallery"),
            excluded: Vec::new(),
            stopped: AtomicBool::default(),
            results: Mutex::default(),
            importing: Mutex::default(),
        };

        scan_disks(&scan, vec![root.to_path_buf(), documents, pictures]).unwrap();

        let results = scan.results().unwrap();
        let found: Vec<_> = results
            .files
            .iter()
            .map(|file| file.path.strip_prefix(root).unwrap())
            .collect();
        assert_eq!(
            found,
            [
                Path::new("Pictures/holiday.webp"),
                Path::new("Documents/project/icon.png"),
                Path::new("Photo Archive/portrait.webp"),
            ]
        );
        assert_eq!(results.skipped, 0);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_system_paths_leave_personal_and_external_folders_accessible() {
        for path in [
            "/Applications",
            "/System",
            "/Library",
            "/Users/example/Library",
            "/Users/example/Applications",
            "/opt/homebrew",
        ] {
            assert!(system_directory(Path::new(path)), "{path}");
        }
        for path in [
            "/Users/example/Pictures",
            "/Users/example/Documents/Library",
            "/Users/example/Downloads",
            "/Users/Shared/Library",
            "/Volumes/Camera/Library",
        ] {
            assert!(!system_directory(Path::new(path)), "{path}");
        }
    }

    #[test]
    fn copy_preserves_source_and_move_keeps_both_on_name_collision() {
        let disk = TempDir::new().unwrap();
        let gallery = disk.path().join("image-gallery");
        let source = disk.path().join("photo.webp");
        fs::create_dir(&gallery).unwrap();
        fs::write(&source, IMAGE).unwrap();
        let file = scanned_file(&source);

        import_file(&file, &gallery, ImportMode::Copy, false).unwrap();
        assert_eq!(fs::read(&source).unwrap(), IMAGE);
        assert_eq!(fs::read(gallery.join("photo.webp")).unwrap(), IMAGE);
        fs::write(gallery.join("photo.webp"), b"existing copy").unwrap();
        assert_eq!(fs::read(&source).unwrap(), IMAGE);

        import_file(&file, &gallery, ImportMode::Move, false).unwrap();
        assert!(!source.exists());
        assert_eq!(
            fs::read(gallery.join("photo.webp")).unwrap(),
            b"existing copy"
        );
        assert_eq!(fs::read(gallery.join("photo (2).webp")).unwrap(), IMAGE);
    }

    #[test]
    fn move_preserves_changed_or_unreadable_images() {
        let disk = TempDir::new().unwrap();
        let gallery = disk.path().join("image-gallery");
        let source = disk.path().join("photo.webp");
        fs::create_dir(&gallery).unwrap();
        fs::write(&source, IMAGE).unwrap();
        let original = scanned_file(&source);
        fs::write(&source, b"changed").unwrap();

        assert!(import_file(&original, &gallery, ImportMode::Move, false).is_err());
        assert!(import_file(&scanned_file(&source), &gallery, ImportMode::Move, false).is_err());
        assert_eq!(fs::read(&source).unwrap(), b"changed");
        assert!(fs::read_dir(&gallery).unwrap().next().is_none());
    }
}
