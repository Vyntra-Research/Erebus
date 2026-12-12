//! Single-window screenshots through ScreenCaptureKit (macOS 14 and newer).

use std::sync::Once;
use std::sync::mpsc;
use std::time::Duration;

use block2::RcBlock;
use objc2::AnyThread;
use objc2::runtime::AnyClass;
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGColorSpace, CGContext, CGImage, CGImageAlphaInfo,
    CGImageByteOrderInfo, CGPreflightScreenCaptureAccess,
};
use objc2_foundation::NSError;
use objc2_screen_capture_kit::{
    SCContentFilter, SCScreenshotManager, SCShareableContent, SCStreamConfiguration,
};

use crate::protocol::ToolError;
use crate::screenshot::Captured;

const CAPTURE_TIMEOUT: Duration = Duration::from_secs(5);

static SETTINGS_ONCE: Once = Once::new();

/// Only checks access. Requesting it here (`CGRequestScreenCaptureAccess`) would register
/// this helper with TCC as a separate app instead of letting it inherit the grant from
/// Erebus; see `ax::require_trusted`.
fn require_screen_recording() -> Result<(), ToolError> {
    if CGPreflightScreenCaptureAccess() {
        return Ok(());
    }
    SETTINGS_ONCE.call_once(|| crate::mac::ax::open_privacy_settings("Privacy_ScreenCapture"));
    Err(ToolError::new(
        "screen_recording_permission",
        "macOS Screen Recording access is required for screenshots. Turn on Erebus in System Settings > Privacy & Security > Screen & System Audio Recording, adding it with + if it is not listed, then restart Erebus.",
    ))
}

enum CaptureError {
    NotFound,
    Failed(String),
}

pub fn capture_window(window_id: u64) -> Result<Captured, ToolError> {
    // ScreenCaptureKit's single-window screenshot API arrived in macOS 14. Do
    // not call into a missing class on older hosts; listing and input still work.
    if AnyClass::get(c"SCScreenshotManager").is_none() {
        return Err(ToolError::new(
            "screen_capture_unavailable",
            "Window screenshots require macOS 14 or newer. Listing windows and sending input still work.",
        ));
    }
    require_screen_recording()?;
    let window_id = u32::try_from(window_id).map_err(|_| not_found())?;
    let (sender, receiver) = mpsc::channel::<Result<Captured, CaptureError>>();

    // ScreenCaptureKit objects stay inside its completion handlers; only pixels cross threads.
    let content_handler = RcBlock::new(
        move |content: *mut SCShareableContent, error: *mut NSError| {
            let Some(content) = (unsafe { content.as_ref() }) else {
                let _ = sender.send(Err(CaptureError::Failed(error_text(error))));
                return;
            };
            let windows = unsafe { content.windows() };
            let Some(window) = windows
                .iter()
                .find(|window| unsafe { window.windowID() } == window_id)
            else {
                let _ = sender.send(Err(CaptureError::NotFound));
                return;
            };
            let filter = unsafe {
                SCContentFilter::initWithDesktopIndependentWindow(SCContentFilter::alloc(), &window)
            };
            let info = unsafe { SCShareableContent::infoForFilter(&filter) };
            let scale = f64::from(unsafe { info.pointPixelScale() }).max(1.0);
            let rect = unsafe { info.contentRect() };
            let configuration = unsafe { SCStreamConfiguration::new() };
            unsafe {
                configuration.setWidth((rect.size.width * scale).round().max(1.0) as usize);
                configuration.setHeight((rect.size.height * scale).round().max(1.0) as usize);
                configuration.setShowsCursor(false);
                configuration.setIgnoreShadowsSingleWindow(true);
            }
            let image_sender = sender.clone();
            let image_handler = RcBlock::new(move |image: *mut CGImage, error: *mut NSError| {
                let result = match unsafe { image.as_ref() } {
                    Some(image) => rgba_pixels(image).map_err(CaptureError::Failed),
                    None => Err(CaptureError::Failed(error_text(error))),
                };
                let _ = image_sender.send(result);
            });
            unsafe {
                SCScreenshotManager::captureImageWithFilter_configuration_completionHandler(
                    &filter,
                    &configuration,
                    Some(&image_handler),
                );
            }
        },
    );
    unsafe {
        SCShareableContent::getShareableContentExcludingDesktopWindows_onScreenWindowsOnly_completionHandler(
            true,
            false,
            &content_handler,
        );
    }

    match receiver.recv_timeout(CAPTURE_TIMEOUT) {
        Ok(Ok(captured)) => Ok(captured),
        Ok(Err(CaptureError::NotFound)) => Err(not_found()),
        Ok(Err(CaptureError::Failed(message))) => Err(ToolError::new("capture_failed", message)),
        Err(_) => Err(ToolError::new(
            "capture_timeout",
            "ScreenCaptureKit did not produce an image in time. The window may be minimized or on another Space.",
        )),
    }
}

fn not_found() -> ToolError {
    ToolError::new(
        "window_not_found",
        "The window is closed, hidden, or no longer targetable.",
    )
}

fn error_text(error: *mut NSError) -> String {
    unsafe { error.as_ref() }
        .map(|error| error.localizedDescription().to_string())
        .unwrap_or_else(|| "ScreenCaptureKit returned no image.".to_string())
}

/// Draws the image into an RGBA buffer so the pixel layout does not depend on the source.
fn rgba_pixels(image: &CGImage) -> Result<Captured, String> {
    let width = CGImage::width(Some(image));
    let height = CGImage::height(Some(image));
    if width == 0 || height == 0 {
        return Err("The captured image is empty.".to_string());
    }
    let bytes_per_row = width * 4;
    let mut rgba = vec![0u8; bytes_per_row * height];
    let color_space = CGColorSpace::new_device_rgb();
    let bitmap_info = CGImageAlphaInfo::PremultipliedLast.0 | CGImageByteOrderInfo::Order32Big.0;
    let context = unsafe {
        CGBitmapContextCreate(
            rgba.as_mut_ptr().cast(),
            width,
            height,
            8,
            bytes_per_row,
            color_space.as_deref(),
            bitmap_info,
        )
    }
    .ok_or_else(|| "Could not create a bitmap context.".to_string())?;
    CGContext::draw_image(
        Some(&context),
        CGRect::new(
            CGPoint::new(0.0, 0.0),
            CGSize::new(width as f64, height as f64),
        ),
        Some(image),
    );
    drop(context);
    Ok(Captured {
        width: width as u32,
        height: height as u32,
        rgba,
    })
}
