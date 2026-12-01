use std::{
    fs,
    io::{self, Write},
    path::Path,
};

use crate::recording_audio::RecordingAudio;

use super::{ChapterTime, agents::Pause};

pub const SAMPLE_RATE: u32 = 24_000;
const MAX_WAVE_BYTES: usize = 8 * 1024 * 1024;
// DashScope's completed downloads can retain the streaming WAV header.
const DASHSCOPE_STREAMING_RIFF_SIZE: u32 = 0x7fff_ffbf;
const DASHSCOPE_STREAMING_DATA_SIZE: u32 = 0x7fff_ff9b;

fn format_error() -> String {
    "语音合成返回的 WAV 文件不完整或格式不受支持。".into()
}

pub fn samples(wav: &[u8]) -> Result<Vec<i16>, String> {
    if !wav.starts_with(b"RIFF") || wav.get(8..12) != Some(b"WAVE") {
        return Err(format_error());
    }
    let riff_size = u32::from_le_bytes(wav[4..8].try_into().unwrap());
    let streaming_header = riff_size == DASHSCOPE_STREAMING_RIFF_SIZE;
    let mut chunks = if streaming_header {
        &wav[12..]
    } else {
        let end = (riff_size as usize)
            .checked_add(8)
            .ok_or_else(format_error)?;
        wav.get(12..end).ok_or_else(format_error)?
    };
    let (mut format, mut data) = (None, None);
    while let Some((header, rest)) = chunks.split_first_chunk::<8>() {
        let size = u32::from_le_bytes(header[4..8].try_into().unwrap());
        if streaming_header && &header[..4] == b"data" {
            if size != DASHSCOPE_STREAMING_DATA_SIZE {
                return Err(format_error());
            }
            data = Some(rest);
            break;
        }
        let size = size as usize;
        let chunk = rest.get(..size).ok_or_else(format_error)?;
        match &header[..4] {
            b"fmt " => format = Some(chunk),
            b"data" => data = Some(chunk),
            _ => {}
        }
        if format.is_some() && data.is_some() {
            break;
        }
        chunks = rest.get(size + (size % 2)..).ok_or_else(format_error)?;
    }
    let format = format
        .filter(|chunk| chunk.len() >= 16)
        .ok_or_else(format_error)?;
    let data = data
        .filter(|chunk| !chunk.is_empty() && chunk.len() <= MAX_WAVE_BYTES)
        .ok_or_else(format_error)?;
    let code = u16::from_le_bytes(format[0..2].try_into().unwrap());
    let channels = u16::from_le_bytes(format[2..4].try_into().unwrap()) as usize;
    let rate = u32::from_le_bytes(format[4..8].try_into().unwrap());
    let frame_bytes = channels * 2;
    let bits = u16::from_le_bytes(format[14..16].try_into().unwrap());
    if code != 1
        || bits != 16
        || !matches!(channels, 1 | 2)
        || !(8_000..=192_000).contains(&rate)
        || !data.len().is_multiple_of(frame_bytes)
        || u16::from_le_bytes(format[12..14].try_into().unwrap()) as usize != frame_bytes
    {
        return Err(format_error());
    }

    let mono: Vec<i16> = data
        .chunks_exact(frame_bytes)
        .map(|frame| {
            let left = i16::from_le_bytes([frame[0], frame[1]]);
            if channels == 1 {
                return left;
            }
            let right = i16::from_le_bytes([frame[2], frame[3]]);
            ((i32::from(left) + i32::from(right)) / 2) as i16
        })
        .collect();
    if !mono.iter().any(|sample| sample.unsigned_abs() >= 128) {
        return Err("语音合成返回了静音片段。".into());
    }
    if rate == SAMPLE_RATE {
        return Ok(mono);
    }

    let source_rate = rate as u64;
    let output_rate = SAMPLE_RATE as u64;
    let frames = (mono.len() as u64 * output_rate).div_ceil(source_rate);
    Ok((0..frames)
        .map(|frame| {
            let time = frame * source_rate;
            let index = (time / output_rate) as usize;
            let fraction = (time % output_rate) as f64 / output_rate as f64;
            let first = f64::from(mono[index]);
            let second = f64::from(mono.get(index + 1).copied().unwrap_or(mono[index]));
            (first + (second - first) * fraction).round() as i16
        })
        .collect())
}

pub fn cached_samples(path: &Path) -> Result<Option<Vec<i16>>, String> {
    let metadata = match fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(file_error(error)),
    };
    if metadata.len() > MAX_WAVE_BYTES as u64 {
        return Ok(None);
    }
    let wav = fs::read(path).map_err(file_error)?;
    Ok(samples(&wav).ok())
}

pub fn write_atomically(
    path: &Path,
    write: impl FnOnce(&mut fs::File) -> io::Result<()>,
) -> Result<(), String> {
    let parent = path.parent().ok_or("播客文件目录无效。")?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(file_error)?;
    write(temporary.as_file_mut()).map_err(file_error)?;
    temporary.as_file().sync_all().map_err(file_error)?;
    temporary
        .persist(path)
        .map_err(|error| file_error(error.error))?;
    Ok(())
}

pub fn save_segment(path: &Path, wav: &[u8]) -> Result<(), String> {
    samples(wav)?;
    write_atomically(path, |file| file.write_all(wav))
}

fn file_error(error: io::Error) -> String {
    format!("无法读写播客音频。{error}")
}

pub struct Mix {
    samples: Vec<i16>,
    chapters: Vec<ChapterTime>,
    pause: Option<Pause>,
}

impl Mix {
    pub fn new() -> Self {
        Self {
            samples: Vec::new(),
            chapters: Vec::new(),
            pause: None,
        }
    }

    pub fn append(
        &mut self,
        samples: &[i16],
        pause: Pause,
        chapter: Option<&str>,
    ) -> Result<u64, String> {
        let position = self.samples.len();
        if let Some(previous) = self.pause {
            let millis = match previous {
                Pause::Short => 160,
                Pause::Normal => 280,
                Pause::Long => 550,
                Pause::Beat => 2_000,
            };
            let millis = if chapter.is_some() {
                millis.max(650)
            } else {
                millis
            };
            self.samples
                .resize(position + millis * SAMPLE_RATE as usize / 1_000, 0);
        }
        let start_ms = millis_at(self.samples.len());
        let first = samples
            .iter()
            .position(|sample| sample.unsigned_abs() >= 128)
            .ok_or("语音合成返回了静音片段。")?;
        let last = samples
            .iter()
            .rposition(|sample| sample.unsigned_abs() >= 128)
            .unwrap();
        let padding = SAMPLE_RATE as usize * 25 / 1_000;
        let trimmed =
            &samples[first.saturating_sub(padding)..(last + 1 + padding).min(samples.len())];
        if self.samples.len() + trimmed.len() > SAMPLE_RATE as usize * 60 * 30 {
            return Err("播客音频超过 30 分钟，请缩短笔记后重新生成。".into());
        }
        let rms = energy(trimmed);
        let peak = trimmed
            .iter()
            .map(|sample| sample.unsigned_abs())
            .max()
            .unwrap_or(1) as f64;
        let gain = (3_900.0 / rms).clamp(0.25, 3.0).min(29_000.0 / peak);
        self.samples.extend(
            trimmed
                .iter()
                .map(|&sample| (f64::from(sample) * gain).round() as i16),
        );
        if let Some(title) = chapter {
            self.chapters.push(ChapterTime {
                title: title.to_owned(),
                start_ms,
            });
        }
        self.pause = Some(pause);
        Ok(start_ms)
    }

    pub fn finish(self, path: &Path) -> Result<(u64, Vec<ChapterTime>, Vec<u8>), String> {
        let bars: Vec<_> = self
            .samples
            .chunks(self.samples.len().div_ceil(48).max(1))
            .map(energy)
            .collect();
        let peak = bars.iter().copied().fold(1.0, f64::max);
        let waveform = bars
            .iter()
            .map(|rms| (rms / peak * 100.0).round() as u8)
            .collect();
        let duration = millis_at(self.samples.len());
        let mut capture = Vec::with_capacity(4 + self.samples.len() * 2);
        capture.extend(SAMPLE_RATE.to_le_bytes());
        for sample in self.samples {
            capture.extend(sample.to_le_bytes());
        }
        let audio = RecordingAudio::from_capture(&capture)?;
        write_atomically(path, |file| audio.write(file))?;
        Ok((duration, self.chapters, waveform))
    }
}

fn energy(samples: &[i16]) -> f64 {
    (samples
        .iter()
        .map(|&sample| f64::from(sample).powi(2))
        .sum::<f64>()
        / samples.len() as f64)
        .sqrt()
}

fn millis_at(samples: usize) -> u64 {
    samples as u64 * 1_000 / u64::from(SAMPLE_RATE)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_wav(rate: u32, length: usize, sample: i16) -> Vec<u8> {
        let mut capture = Vec::from(rate.to_le_bytes());
        for _ in 0..length {
            capture.extend(sample.to_le_bytes());
        }
        let mut wav = Vec::new();
        RecordingAudio::from_capture(&capture)
            .unwrap()
            .write(&mut wav)
            .unwrap();
        wav
    }

    #[test]
    fn accepts_wav_with_metadata_and_resamples_to_output_rate() {
        let mut wav = test_wav(12_000, 1_200, 700);
        wav.splice(36..36, *b"JUNK\x03\x00\x00\x00abc\x00");
        let size = (wav.len() - 8) as u32;
        wav[4..8].copy_from_slice(&size.to_le_bytes());
        assert_eq!(samples(&wav).unwrap(), vec![700; 2_400]);
        assert!(samples(&wav[..wav.len() - 2]).is_err());
    }

    #[test]
    fn accepts_dashscope_streaming_sizes_and_uses_downloaded_pcm_length() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("segment-1.wav");
        let mut wav = test_wav(SAMPLE_RATE, 72_960, 700);
        wav[4..8].copy_from_slice(&0x7fff_ffbfu32.to_le_bytes());
        wav[40..44].copy_from_slice(&0x7fff_ff9bu32.to_le_bytes());

        save_segment(&path, &wav).unwrap();
        let decoded = cached_samples(&path).unwrap().unwrap();
        assert_eq!(decoded, vec![700; 72_960]);
        assert!(samples(&wav[..wav.len() - 1]).is_err());
        wav[40..44].copy_from_slice(&0x7fff_ff9au32.to_le_bytes());
        assert!(samples(&wav).is_err());
    }

    #[test]
    fn mixes_with_chapter_pauses_and_playable_wav() {
        let directory = tempfile::tempdir().unwrap();
        let output = directory.path().join("podcast.wav");
        let mut mix = Mix::new();
        let first = mix
            .append(&vec![2_000; 2_400], Pause::Short, Some("一"))
            .unwrap();
        let second = mix
            .append(&vec![4_000; 1_200], Pause::Normal, None)
            .unwrap();
        let third = mix
            .append(&vec![5_000; 2_400], Pause::Beat, Some("二"))
            .unwrap();
        let fourth = mix.append(&vec![5_000; 2_400], Pause::Short, None).unwrap();
        let (duration, chapters, waveform) = mix.finish(&output).unwrap();
        assert_eq!([first, second, third, fourth], [0, 260, 960, 3_060]);
        assert_eq!(duration, 3_160);
        assert_eq!(chapters[1].start_ms, third);
        let wav = fs::read(output).unwrap();
        let samples = samples(&wav).unwrap();
        assert_eq!(samples.len(), 75_840);
        assert_eq!(samples[0], 3_900);
        assert_eq!(samples[2_400], 0);
        assert_eq!(samples[6_240], 3_900);
        assert_eq!(samples[23_040], 3_900);
        assert!(samples[25_440..73_440].iter().all(|&sample| sample == 0));
        assert_eq!(samples[73_440], 3_900);
        assert!(!waveform.is_empty());
    }
}
