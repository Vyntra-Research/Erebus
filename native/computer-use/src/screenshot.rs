//! PNG encoding shared by the desktop backends.

use std::io::Cursor;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat, RgbaImage};

use crate::protocol::ToolError;

const MAX_CAPTURE_DIMENSION: u32 = 1600;

pub struct Captured {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

pub struct EncodedScreenshot {
    pub width: u32,
    pub height: u32,
    pub base64: String,
}

pub fn encode_screenshot(captured: Captured) -> Result<EncodedScreenshot, ToolError> {
    let image =
        RgbaImage::from_raw(captured.width, captured.height, captured.rgba).ok_or_else(|| {
            ToolError::new(
                "capture_failed",
                "Captured frame had an invalid pixel buffer.",
            )
        })?;

    let (width, height) = bounded_size(captured.width, captured.height);
    let image = if width != captured.width || height != captured.height {
        image::imageops::resize(&image, width, height, FilterType::Lanczos3)
    } else {
        image
    };

    let mut bytes = Vec::new();
    DynamicImage::ImageRgba8(image)
        .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
        .map_err(|error| ToolError::new("capture_failed", error.to_string()))?;

    Ok(EncodedScreenshot {
        width,
        height,
        base64: BASE64.encode(bytes),
    })
}

fn bounded_size(width: u32, height: u32) -> (u32, u32) {
    let longest = width.max(height);
    if longest <= MAX_CAPTURE_DIMENSION || longest == 0 {
        return (width.max(1), height.max(1));
    }
    let scale = MAX_CAPTURE_DIMENSION as f64 / longest as f64;
    (
        ((width as f64 * scale).round() as u32).max(1),
        ((height as f64 * scale).round() as u32).max(1),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_the_longest_side() {
        assert_eq!(bounded_size(3200, 1800), (1600, 900));
        assert_eq!(bounded_size(800, 600), (800, 600));
    }

    #[test]
    fn encodes_a_png_at_the_bounded_size() {
        let encoded = encode_screenshot(Captured {
            width: 3200,
            height: 2,
            rgba: vec![255; 3200 * 2 * 4],
        })
        .expect("encodes");
        assert_eq!((encoded.width, encoded.height), (1600, 1));
        assert!(encoded.base64.starts_with("iVBORw0KGgo"));
    }
}
