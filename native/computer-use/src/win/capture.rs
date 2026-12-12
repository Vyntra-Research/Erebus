use std::ffi::c_void;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use windows_capture::capture::{Context, GraphicsCaptureApiHandler};
use windows_capture::frame::Frame;
use windows_capture::graphics_capture_api::InternalCaptureControl;
use windows_capture::settings::{
    ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings,
    GraphicsCaptureItemType, MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
};
use windows_capture::window::Window;

use crate::protocol::ToolError;
use crate::screenshot::Captured;

const CAPTURE_TIMEOUT: Duration = Duration::from_secs(4);

struct OneShot {
    sender: mpsc::Sender<Result<Captured, String>>,
}

impl GraphicsCaptureApiHandler for OneShot {
    type Flags = mpsc::Sender<Result<Captured, String>>;
    type Error = Box<dyn std::error::Error + Send + Sync>;

    fn new(context: Context<Self::Flags>) -> Result<Self, Self::Error> {
        Ok(Self {
            sender: context.flags,
        })
    }

    fn on_frame_arrived(
        &mut self,
        frame: &mut Frame,
        control: InternalCaptureControl,
    ) -> Result<(), Self::Error> {
        let mut scratch = Vec::new();
        let captured = (|| -> Result<Captured, String> {
            let frame_buffer = frame.buffer().map_err(|error| error.to_string())?;
            let width = frame_buffer.width();
            let height = frame_buffer.height();
            let format = frame_buffer.color_format();
            let raw = frame_buffer.as_nopadding_buffer(&mut scratch);
            let mut rgba = raw.to_vec();
            if matches!(format, ColorFormat::Bgra8) {
                for pixel in rgba.chunks_exact_mut(4) {
                    pixel.swap(0, 2);
                }
            }
            Ok(Captured {
                width,
                height,
                rgba,
            })
        })();
        let _ = self.sender.send(captured);
        control.stop();
        Ok(())
    }
}

pub fn capture_window(window_id: u64) -> Result<Captured, ToolError> {
    let (sender, receiver) = mpsc::channel();
    let error_sender = sender.clone();
    let hwnd = window_id as usize;

    thread::spawn(move || {
        let window = Window::from_raw_hwnd(hwnd as *mut c_void);
        let settings = Settings::new(
            window,
            CursorCaptureSettings::WithoutCursor,
            DrawBorderSettings::WithoutBorder,
            SecondaryWindowSettings::Exclude,
            MinimumUpdateIntervalSettings::Default,
            DirtyRegionSettings::Default,
            ColorFormat::Rgba8,
            sender,
        );
        if let Err(error) = OneShot::start(settings) {
            let _ = error_sender.send(Err(format!("{error}")));
        }
    });

    match receiver.recv_timeout(CAPTURE_TIMEOUT) {
        Ok(Ok(captured)) => Ok(captured),
        Ok(Err(message)) => Err(ToolError::new("capture_failed", message)),
        Err(_) => Err(ToolError::new(
            "capture_timeout",
            "Windows Graphics Capture did not produce a frame in time. The window may be minimized or protected.",
        )),
    }
}

#[allow(dead_code)]
fn _assert_item_type(_: GraphicsCaptureItemType) {}
