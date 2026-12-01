use std::io::{self, Read, Write};

const WAV_HEADER_BYTES: usize = 44;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WaveformLevels {
    window_ms: f64,
    rms: Vec<u16>,
}

fn write_header(mut output: impl Write, sample_rate: u32, data_size: u32) -> io::Result<()> {
    output.write_all(b"RIFF")?;
    output.write_all(&(36 + data_size).to_le_bytes())?;
    output.write_all(b"WAVEfmt ")?;
    output.write_all(&16u32.to_le_bytes())?;
    output.write_all(&1u16.to_le_bytes())?; // PCM
    output.write_all(&1u16.to_le_bytes())?; // Mono
    output.write_all(&sample_rate.to_le_bytes())?;
    output.write_all(&(sample_rate * 2).to_le_bytes())?;
    output.write_all(&2u16.to_le_bytes())?;
    output.write_all(&16u16.to_le_bytes())?;
    output.write_all(b"data")?;
    output.write_all(&data_size.to_le_bytes())
}

fn read_header(header: &[u8; WAV_HEADER_BYTES]) -> Result<(u32, usize), String> {
    let rate = u32::from_le_bytes(header[24..28].try_into().unwrap());
    let bytes = u32::from_le_bytes(header[40..44].try_into().unwrap());
    if !(8_000..=192_000).contains(&rate)
        || bytes == 0
        || !bytes.is_multiple_of(2)
        || bytes > u32::MAX - 36
    {
        return Err("录音文件格式无效。".into());
    }
    let mut expected = [0; WAV_HEADER_BYTES];
    write_header(expected.as_mut_slice(), rate, bytes).map_err(|error| error.to_string())?;
    if *header != expected {
        return Err("录音文件格式无效。".into());
    }
    Ok((rate, bytes as usize))
}

pub fn waveform_levels(mut input: impl Read) -> Result<WaveformLevels, String> {
    let mut header = [0; WAV_HEADER_BYTES];
    input
        .read_exact(&mut header)
        .map_err(|error| error.to_string())?;
    let (rate, mut remaining) = read_header(&header)?;
    let window = (rate as usize / 25).max((remaining / 2).div_ceil(120_000));
    let mut buffer = vec![0; window * 2];
    let mut rms = Vec::with_capacity(remaining.div_ceil(buffer.len()));
    while remaining != 0 {
        let len = remaining.min(buffer.len());
        let samples = &mut buffer[..len];
        input
            .read_exact(samples)
            .map_err(|error| error.to_string())?;
        let energy: u64 = samples
            .chunks_exact(2)
            .map(|bytes| {
                let sample = i64::from(i16::from_le_bytes([bytes[0], bytes[1]]));
                (sample * sample) as u64
            })
            .sum();
        rms.push((energy as f64 / (len / 2) as f64).sqrt().round() as u16);
        remaining -= len;
    }
    Ok(WaveformLevels {
        window_ms: window as f64 * 1_000.0 / f64::from(rate),
        rms,
    })
}

pub struct RecordingAudio<'a> {
    sample_rate: u32,
    pcm: &'a [u8],
}

impl<'a> RecordingAudio<'a> {
    pub fn from_capture(body: &'a [u8]) -> Result<Self, String> {
        let (rate, pcm) = body.split_first_chunk::<4>().ok_or("未收到录音数据。")?;
        let sample_rate = u32::from_le_bytes(*rate);
        if !(8_000..=192_000).contains(&sample_rate)
            || pcm.is_empty()
            || !pcm.len().is_multiple_of(2)
            || pcm.len() > (u32::MAX - 36) as usize
        {
            return Err("录音数据为空或格式无效。".into());
        }
        Ok(Self { sample_rate, pcm })
    }

    pub fn from_wav(wav: &'a [u8]) -> Result<Self, String> {
        let (header, pcm) = wav
            .split_first_chunk::<WAV_HEADER_BYTES>()
            .ok_or("录音文件不完整。")?;
        let (sample_rate, bytes) = read_header(header)?;
        if pcm.len() != bytes {
            return Err("录音文件格式无效。".into());
        }
        Ok(Self { sample_rate, pcm })
    }

    pub fn write(&self, mut output: impl Write) -> io::Result<()> {
        write_header(&mut output, self.sample_rate, self.pcm.len() as u32)?;
        output.write_all(self.pcm)
    }

    pub fn sample_count(&self) -> usize {
        self.pcm.len() / 2
    }

    pub fn millis_at(&self, sample: usize) -> u64 {
        (sample as u64 * 1_000).div_ceil(u64::from(self.sample_rate))
    }

    pub fn segment_end(&self, start: usize) -> usize {
        let rate = self.sample_rate as usize;
        let total = self.sample_count();
        if total - start <= 14 * rate {
            return total;
        }

        // Cut near a quiet spot between 6 and 12 seconds to keep words together.
        let window = rate / 50;
        (start + 6 * rate..=start + 12 * rate)
            .step_by(window)
            .min_by_key(|&point| {
                let energy: u64 = self.pcm[(point - window / 2) * 2..(point + window / 2) * 2]
                    .chunks_exact(2)
                    .map(|bytes| {
                        let sample = i64::from(i16::from_le_bytes([bytes[0], bytes[1]]));
                        (sample * sample) as u64
                    })
                    .sum();
                (energy, point.abs_diff(start + 9 * rate))
            })
            .unwrap()
    }

    pub fn segment_wav(&self, start: usize, end: usize) -> Result<Vec<u8>, String> {
        let pcm = &self.pcm[start * 2..end * 2];
        let mut wav = Vec::with_capacity(WAV_HEADER_BYTES + pcm.len());
        if [8_000, 16_000, 22_050, 24_000, 32_000, 44_100, 48_000].contains(&self.sample_rate) {
            Self {
                sample_rate: self.sample_rate,
                pcm,
            }
            .write(&mut wav)
        } else {
            // Preserve the original file and resample only the upload on unusual input devices.
            let rate = u64::from(self.sample_rate);
            let sample_count = (end - start) as u64;
            let mut resampled = Vec::new();
            for index in 0..(sample_count * 16_000).div_ceil(rate) {
                let first = (index * rate / 16_000) as usize;
                let last =
                    (((index + 1) * rate / 16_000).min(sample_count) as usize).max(first + 1);
                let sum: i32 = pcm[first * 2..last * 2]
                    .chunks_exact(2)
                    .map(|bytes| i32::from(i16::from_le_bytes([bytes[0], bytes[1]])))
                    .sum();
                resampled.extend_from_slice(&((sum / (last - first) as i32) as i16).to_le_bytes());
            }
            RecordingAudio {
                sample_rate: 16_000,
                pcm: &resampled,
            }
            .write(&mut wav)
        }
        .map_err(|error| error.to_string())?;
        Ok(wav)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waveform_measures_silence_loudness_and_partial_windows() {
        let rate = 8_000u32;
        let mut capture = Vec::from(rate.to_le_bytes());
        for (level, count) in [(0i16, 320), (16_384, 320), (-4_096, 160)] {
            for _ in 0..count {
                capture.extend_from_slice(&level.to_le_bytes());
            }
        }
        let mut wav = Vec::new();
        RecordingAudio::from_capture(&capture)
            .unwrap()
            .write(&mut wav)
            .unwrap();
        let levels = waveform_levels(wav.as_slice()).unwrap();
        assert_eq!(levels.window_ms, 40.0);
        assert_eq!(levels.rms, [0, 16_384, 4_096]);
        assert!(waveform_levels(&wav[..wav.len() - 1]).is_err());
    }

    #[test]
    fn quiet_boundary_and_last_segment_keep_all_samples() {
        let rate = 8_000u32;
        let mut capture = Vec::from(rate.to_le_bytes());
        let total = 18 * rate as usize;
        let quiet = 8 * rate as usize;
        for index in 0..total {
            let level = if index.abs_diff(quiet) < 80 {
                0i16
            } else {
                1_000i16
            };
            capture.extend_from_slice(&level.to_le_bytes());
        }
        let audio = RecordingAudio::from_capture(&capture).unwrap();
        let mut wav = Vec::new();
        audio.write(&mut wav).unwrap();
        let audio = RecordingAudio::from_wav(&wav).unwrap();
        assert_eq!(audio.millis_at(audio.sample_count()), 18_000);
        let split = audio.segment_end(0);
        assert_eq!(split, quiet);
        assert_eq!(audio.segment_end(split), total);
        let first = audio.segment_wav(0, split).unwrap();
        let last = audio.segment_wav(split, total).unwrap();
        assert_eq!([&first[44..], &last[44..]].concat(), &capture[4..]);
    }
}
