//! "Erebus is using your computer" banner while Computer Use acts.
//!
//! AppKit needs the main thread, so `run_main_loop` owns it and the request loop runs on a
//! worker thread. Requests only touch an atomic timestamp; a main-thread timer shows the
//! banner while requests arrive and hides it after a quiet period.

use std::ptr::NonNull;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSColor, NSFont, NSScreen,
    NSStatusWindowLevel, NSTextField, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString, NSTimer};

const OVERLAY_WIDTH: f64 = 440.0;
const OVERLAY_HEIGHT: f64 = 64.0;
const OVERLAY_MARGIN: f64 = 56.0;
const IDLE_HIDE_MS: u64 = 4_000;

static LAST_ACTIVITY_MS: AtomicU64 = AtomicU64::new(0);
static VISIBLE: AtomicBool = AtomicBool::new(false);
static EPOCH: OnceLock<Instant> = OnceLock::new();

fn now_ms() -> u64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_millis() as u64
}

pub fn activity() {
    LAST_ACTIVITY_MS.store(now_ms().max(1), Ordering::Relaxed);
}

/// Runs the AppKit event loop for the banner. Never returns when AppKit starts.
pub fn run_main_loop() {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    // An accessory app has no Dock icon or menu bar and never takes focus on its own.
    app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
    let window = make_window(mtm);
    let tick = RcBlock::new(move |_timer: NonNull<NSTimer>| update_visibility(&window, mtm));
    unsafe {
        NSTimer::scheduledTimerWithTimeInterval_repeats_block(0.2, true, &tick);
    }
    app.run();
}

fn srgb(red: u8, green: u8, blue: u8, alpha: f64) -> Retained<NSColor> {
    NSColor::colorWithSRGBRed_green_blue_alpha(
        f64::from(red) / 255.0,
        f64::from(green) / 255.0,
        f64::from(blue) / 255.0,
        alpha,
    )
}

fn label(
    text: &str,
    frame: NSRect,
    font: &NSFont,
    color: &NSColor,
    mtm: MainThreadMarker,
) -> Retained<NSTextField> {
    let label = NSTextField::labelWithString(&NSString::from_str(text), mtm);
    label.setFrame(frame);
    label.setFont(Some(font));
    label.setTextColor(Some(color));
    label
}

fn make_window(mtm: MainThreadMarker) -> Retained<NSWindow> {
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm),
            NSRect::new(
                NSPoint::new(0.0, 0.0),
                NSSize::new(OVERLAY_WIDTH, OVERLAY_HEIGHT),
            ),
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setLevel(NSStatusWindowLevel);
    window.setOpaque(false);
    window.setHasShadow(true);
    window.setIgnoresMouseEvents(true);
    window.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    window.setBackgroundColor(Some(&srgb(0x0F, 0x17, 0x2A, 0.92)));

    let accent = srgb(0x33, 0x9C, 0xFF, 1.0);
    if let Some(content) = window.contentView() {
        let bar = NSTextField::labelWithString(&NSString::from_str(""), mtm);
        bar.setFrame(NSRect::new(
            NSPoint::new(0.0, 0.0),
            NSSize::new(5.0, OVERLAY_HEIGHT),
        ));
        bar.setDrawsBackground(true);
        bar.setBackgroundColor(Some(&accent));
        content.addSubview(&bar);
        content.addSubview(&label(
            "Erebus is using your computer",
            NSRect::new(
                NSPoint::new(22.0, 32.0),
                NSSize::new(OVERLAY_WIDTH - 32.0, 20.0),
            ),
            &NSFont::boldSystemFontOfSize(13.0),
            &srgb(0xF8, 0xFA, 0xFC, 1.0),
            mtm,
        ));
        content.addSubview(&label(
            "Computer Use",
            NSRect::new(
                NSPoint::new(22.0, 12.0),
                NSSize::new(OVERLAY_WIDTH - 32.0, 16.0),
            ),
            &NSFont::systemFontOfSize(11.0),
            &accent,
            mtm,
        ));
    }
    window
}

fn update_visibility(window: &NSWindow, mtm: MainThreadMarker) {
    let last = LAST_ACTIVITY_MS.load(Ordering::Relaxed);
    let active = last > 0 && now_ms().saturating_sub(last) < IDLE_HIDE_MS;
    if active == VISIBLE.load(Ordering::Relaxed) {
        return;
    }
    VISIBLE.store(active, Ordering::Relaxed);
    if !active {
        window.orderOut(None);
        return;
    }
    if let Some(screen) = NSScreen::mainScreen(mtm) {
        let frame = screen.visibleFrame();
        window.setFrameOrigin(NSPoint::new(
            frame.origin.x + (frame.size.width - OVERLAY_WIDTH) / 2.0,
            frame.origin.y + OVERLAY_MARGIN,
        ));
    }
    window.orderFrontRegardless();
}
