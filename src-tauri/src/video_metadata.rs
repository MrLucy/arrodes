#[cfg(not(target_os = "macos"))]
use std::path::Path;

/// Dimensions and length of a video container, as reported by AVFoundation.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VideoMetadata {
    pub width: u32,
    pub height: u32,
    pub duration_seconds: f64,
}

#[cfg(target_os = "macos")]
mod platform {
    use std::{
        ffi::{CString, c_char},
        os::unix::ffi::OsStrExt,
        path::Path,
    };

    use crate::image_metadata::CaptureMetadata;

    use super::VideoMetadata;

    #[repr(C)]
    struct VideoInfo {
        width: u32,
        height: u32,
        duration: f64,
    }

    unsafe extern "C" {
        fn arrodes_read_video_info(path: *const c_char, info: *mut VideoInfo) -> bool;
        fn arrodes_read_video_capture_metadata(path: *const c_char) -> *mut c_char;
        fn arrodes_create_video_thumbnail(path: *const c_char, max_size: u32) -> *mut c_char;
        fn arrodes_write_video_poster(
            path: *const c_char,
            seconds: f64,
            max_size: u32,
            destination: *const c_char,
        ) -> bool;
    }

    fn path_string(path: &Path) -> Option<CString> {
        CString::new(path.as_os_str().as_bytes()).ok()
    }

    pub fn read(path: &Path) -> Option<VideoMetadata> {
        let path = path_string(path)?;
        let mut info = VideoInfo {
            width: 0,
            height: 0,
            duration: 0.0,
        };
        // The C helper fills this stack struct only when it returns true.
        let read = unsafe { arrodes_read_video_info(path.as_ptr(), &mut info) };
        (read && info.width > 0 && info.height > 0).then_some(VideoMetadata {
            width: info.width,
            height: info.height,
            duration_seconds: info.duration,
        })
    }

    /// Device, capture time and GPS recorded by the camera app.
    pub fn read_capture_metadata(path: &Path) -> Option<CaptureMetadata> {
        let path = path_string(path)?;
        let json = unsafe { take_json(arrodes_read_video_capture_metadata(path.as_ptr())) }?;
        serde_json::from_str(&json).ok()
    }

    /// Base64 JPEG of a frame near the start, used for upload previews.
    pub fn thumbnail(path: &Path, max_size: u32) -> Option<String> {
        let path = path_string(path)?;
        let encoded = unsafe { arrodes_create_video_thumbnail(path.as_ptr(), max_size) };
        if encoded.is_null() {
            return None;
        }
        // AVFoundation hands back an owned, NUL-terminated string.
        let thumbnail = unsafe {
            let thumbnail = std::ffi::CStr::from_ptr(encoded)
                .to_str()
                .ok()
                .map(str::to_owned);
            arrodes_free_image_string(encoded);
            thumbnail
        };
        thumbnail
    }

    pub fn write_poster(path: &Path, seconds: f64, max_size: u32, destination: &Path) -> bool {
        let (Some(path), Some(destination)) = (path_string(path), path_string(destination)) else {
            return false;
        };
        unsafe {
            arrodes_write_video_poster(path.as_ptr(), seconds, max_size, destination.as_ptr())
        }
    }

    unsafe extern "C" {
        fn arrodes_free_image_string(value: *mut c_char);
    }

    /// Takes ownership of a NUL-terminated string produced by the macOS helpers.
    unsafe fn take_json(value: *mut c_char) -> Option<String> {
        if value.is_null() {
            return None;
        }
        unsafe {
            let decoded = std::ffi::CStr::from_ptr(value)
                .to_str()
                .ok()
                .map(str::to_owned);
            arrodes_free_image_string(value);
            decoded
        }
    }
}

#[cfg(target_os = "macos")]
pub use platform::{read, read_capture_metadata, thumbnail, write_poster};

#[cfg(not(target_os = "macos"))]
pub fn read(_path: &Path) -> Option<VideoMetadata> {
    None
}

#[cfg(not(target_os = "macos"))]
pub fn read_capture_metadata(_path: &Path) -> Option<crate::image_metadata::CaptureMetadata> {
    None
}

#[cfg(not(target_os = "macos"))]
pub fn thumbnail(_path: &Path, _max_size: u32) -> Option<String> {
    None
}

#[cfg(not(target_os = "macos"))]
pub fn write_poster(_path: &Path, _seconds: f64, _max_size: u32, _destination: &Path) -> bool {
    false
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::path::Path;

    use super::{read, read_capture_metadata, thumbnail, write_poster};

    fn fixture(name: &str) -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(name)
    }

    #[test]
    fn reads_dimensions_duration_and_writes_a_poster_frame() {
        let clip = fixture("gallery-video.mov");
        let video = read(&clip).expect("the sample clip should be readable");
        assert_eq!((video.width, video.height), (640, 360));
        assert!((video.duration_seconds - 2.0).abs() < 0.2);

        let directory = tempfile::tempdir().unwrap();
        let poster = directory.path().join("poster.jpg");
        assert!(write_poster(&clip, 0.5, 480, &poster));
        let bytes = std::fs::metadata(&poster).unwrap().len();
        assert!(bytes > 1024);

        assert!(thumbnail(&clip, 96).is_some());
    }

    #[test]
    fn reads_device_time_and_gps_from_quicktime_metadata() {
        let clip = fixture("gallery-video-location.mov");
        let capture = read_capture_metadata(&clip).expect("the sample clip records capture data");
        assert_eq!(capture.make.as_deref(), Some("Apple"));
        assert_eq!(capture.model.as_deref(), Some("iPhone 13 Pro Max"));
        assert_eq!(capture.captured_at.as_deref(), Some("2026:12:06 22:09:08"));
        assert_eq!(capture.utc_offset.as_deref(), Some("+08:00"));
        assert!((capture.latitude.unwrap() - 36.7074).abs() < 0.0001);
        assert!((capture.longitude.unwrap() - 117.2344).abs() < 0.0001);
        assert_eq!(capture.location, None);
        assert_eq!(capture.iso, None);
    }

    #[test]
    fn ignores_clips_without_capture_metadata() {
        assert_eq!(read_capture_metadata(&fixture("gallery-video.mov")), None);
    }
}
