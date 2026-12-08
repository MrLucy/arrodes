use std::path::Path;

use base64::{Engine, engine::general_purpose::STANDARD};
use resvg::{
    tiny_skia::{Pixmap, Transform},
    usvg::{ImageHrefResolver, Options, Tree},
};
use serde::{Deserialize, Serialize};

const SAMPLE_SIZE: u32 = 256;

pub type RgbHistogram = [[u32; 256]; 3];

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureMetadata {
    pub make: Option<String>,
    pub model: Option<String>,
    pub lens: Option<String>,
    pub captured_at: Option<String>,
    pub utc_offset: Option<String>,
    pub location: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub aperture: Option<f64>,
    pub exposure_seconds: Option<f64>,
    pub iso: Option<u32>,
    pub focal_length_mm: Option<f64>,
}

pub struct ImageMetadata {
    pub width: u32,
    pub height: u32,
    pub histogram: Option<RgbHistogram>,
    pub capture: Option<CaptureMetadata>,
    #[cfg(target_os = "macos")]
    pub extension: &'static str,
}

pub fn has_image_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "avif"
                    | "bmp"
                    | "gif"
                    | "heic"
                    | "heif"
                    | "ico"
                    | "jpeg"
                    | "jpg"
                    | "png"
                    | "svg"
                    | "tif"
                    | "tiff"
                    | "webp"
            )
        })
}

/// Container formats iOS and macOS use for camera clips and screen recordings.
pub fn has_video_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "mov" | "mp4" | "m4v"
            )
        })
}

pub fn has_media_extension(path: &Path) -> bool {
    has_image_extension(path) || has_video_extension(path)
}

pub fn read(path: &Path) -> Option<ImageMetadata> {
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("svg"))
    {
        read_svg(path).or_else(|| read_raster(path))
    } else {
        read_raster(path)
    }
}

fn count_colors(pixels: &[u8], premultiplied: bool) -> RgbHistogram {
    let mut histogram = [[0; 256]; 3];
    let (pixels, _) = pixels.as_chunks::<4>();
    for pixel in pixels {
        let alpha = u32::from(pixel[3]);
        if alpha == 0 {
            continue;
        }
        for channel in 0..3 {
            let value = u32::from(pixel[channel]);
            let value = if premultiplied {
                (value * 255 + alpha / 2) / alpha
            } else {
                value
            };
            histogram[channel][value.min(255) as usize] += 1;
        }
    }
    histogram
}

fn read_svg(path: &Path) -> Option<ImageMetadata> {
    let (width, height, sample) = render_svg(path, SAMPLE_SIZE)?;
    Some(ImageMetadata {
        width,
        height,
        histogram: Some(count_colors(sample.data(), true)),
        capture: None,
        #[cfg(target_os = "macos")]
        extension: "svg",
    })
}

fn render_svg(path: &Path, max_size: u32) -> Option<(u32, u32, Pixmap)> {
    use std::{io::Read, sync::OnceLock};

    const MAX_SVG_BYTES: u64 = 16 * 1024 * 1024;
    static FONTS: OnceLock<std::sync::Arc<resvg::usvg::fontdb::Database>> = OnceLock::new();

    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(MAX_SVG_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_SVG_BYTES {
        return None;
    }
    let fontdb = FONTS
        .get_or_init(|| {
            let mut fonts = resvg::usvg::fontdb::Database::new();
            fonts.load_system_fonts();
            std::sync::Arc::new(fonts)
        })
        .clone();
    let options = Options {
        fontdb,
        image_href_resolver: ImageHrefResolver {
            // SVG images can embed data. External file paths are unavailable.
            resolve_string: Box::new(|_, _| None),
            ..ImageHrefResolver::default()
        },
        ..Options::default()
    };
    let tree = Tree::from_data(&bytes, &options).ok()?;
    let size = tree.size();
    let scale = (max_size as f32 / size.width().max(size.height())).min(1.0);
    let width = size.width().ceil() as u32;
    let height = size.height().ceil() as u32;
    let mut sample = Pixmap::new(
        (size.width() * scale).ceil() as u32,
        (size.height() * scale).ceil() as u32,
    )?;
    resvg::render(
        &tree,
        Transform::from_scale(scale, scale),
        &mut sample.as_mut(),
    );
    Some((width, height, sample))
}

pub fn analysis_thumbnail(path: &Path) -> Option<String> {
    thumbnail(path, 896)
}

pub fn thumbnail(path: &Path, max_size: u32) -> Option<String> {
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("svg"))
        && let Some((_, _, sample)) = render_svg(path, max_size)
    {
        return Some(STANDARD.encode(sample.encode_png().ok()?));
    }
    raster_thumbnail(path, max_size)
}

#[cfg(target_os = "macos")]
pub fn raster_thumbnail(path: &Path, max_size: u32) -> Option<String> {
    use std::ffi::{CString, c_char};
    use std::os::unix::ffi::OsStrExt;

    unsafe extern "C" {
        fn arrodes_create_image_thumbnail(path: *const c_char, max_size: u32) -> *mut c_char;
    }

    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    // ImageIO returns an owned string containing the encoded PNG.
    unsafe { take_image_string(arrodes_create_image_thumbnail(path.as_ptr(), max_size)) }
}

#[cfg(target_os = "macos")]
unsafe fn take_image_string(value: *mut std::ffi::c_char) -> Option<String> {
    unsafe extern "C" {
        fn arrodes_free_image_string(value: *mut std::ffi::c_char);
    }

    if value.is_null() {
        return None;
    }
    // Callers pass null or a NUL-terminated string owned by this call.
    unsafe {
        let decoded = std::ffi::CStr::from_ptr(value)
            .to_str()
            .ok()
            .map(str::to_owned);
        arrodes_free_image_string(value);
        decoded
    }
}

#[cfg(target_os = "macos")]
pub fn read_capture_metadata(path: &Path) -> Option<CaptureMetadata> {
    use std::ffi::{CString, c_char};
    use std::os::unix::ffi::OsStrExt;

    unsafe extern "C" {
        fn arrodes_read_capture_metadata(path: *const c_char) -> *mut c_char;
    }

    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    let json = unsafe { take_image_string(arrodes_read_capture_metadata(path.as_ptr())) }?;
    serde_json::from_str(&json).ok()
}

#[cfg(not(target_os = "macos"))]
pub fn read_capture_metadata(_path: &Path) -> Option<CaptureMetadata> {
    None
}

#[cfg(not(target_os = "macos"))]
fn raster_thumbnail(path: &Path, max_size: u32) -> Option<String> {
    use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
    use std::io::Cursor;

    let mut decoder = ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    let orientation = decoder.orientation().ok()?;
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    image.apply_orientation(orientation);
    let thumbnail = DynamicImage::ImageRgba8(image.thumbnail(max_size, max_size).into_rgba8());
    let mut png = Cursor::new(Vec::new());
    thumbnail.write_to(&mut png, ImageFormat::Png).ok()?;
    Some(STANDARD.encode(png.into_inner()))
}

#[cfg(target_os = "macos")]
fn read_raster(path: &Path) -> Option<ImageMetadata> {
    use std::ffi::{CStr, CString, c_char};
    use std::os::unix::ffi::OsStrExt;

    unsafe extern "C" {
        fn arrodes_read_image_metadata(
            path: *const c_char,
            sample_size: u32,
            width: *mut u32,
            height: *mut u32,
            histogram: *mut RgbHistogram,
            capture: *mut *mut c_char,
        ) -> *const c_char;
    }

    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    let (mut width, mut height) = (0, 0);
    let mut histogram = [[0; 256]; 3];
    let mut capture = std::ptr::null_mut();
    // The format pointer is a static C string and the output buffers are owned here.
    let format = unsafe {
        let format = arrodes_read_image_metadata(
            path.as_ptr(),
            SAMPLE_SIZE,
            &mut width,
            &mut height,
            &mut histogram,
            &mut capture,
        );
        if format.is_null() {
            return None;
        }
        CStr::from_ptr(format).to_str().ok()?
    };
    Some(ImageMetadata {
        width,
        height,
        histogram: Some(histogram),
        capture: unsafe { take_image_string(capture) }
            .and_then(|json| serde_json::from_str(&json).ok()),
        extension: format,
    })
}

#[cfg(not(target_os = "macos"))]
fn read_raster(path: &Path) -> Option<ImageMetadata> {
    use image::ImageReader;

    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("avif"))
    {
        // Keep AVIF files visible where the platform has a web decoder only.
        let size = imagesize::size(path).ok()?;
        return Some(ImageMetadata {
            width: u32::try_from(size.width).ok()?,
            height: u32::try_from(size.height).ok()?,
            histogram: None,
            capture: None,
        });
    }

    let reader = ImageReader::open(path).ok()?.with_guessed_format().ok()?;
    let image = reader.decode().ok()?;
    if image.width() == 0 || image.height() == 0 {
        return None;
    }
    let sample = image.thumbnail(SAMPLE_SIZE, SAMPLE_SIZE).into_rgba8();
    Some(ImageMetadata {
        width: image.width(),
        height: image.height(),
        histogram: Some(count_colors(sample.as_raw(), false)),
        capture: None,
    })
}
