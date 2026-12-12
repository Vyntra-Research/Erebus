pub mod ax;
pub mod capture;
pub mod input;
pub mod overlay;
pub mod windows;

mod ffi;
mod state;

pub use state::ComputerUse;

/// Serves requests on a worker thread and gives the main thread to AppKit, which the
/// activity banner needs. The process exits when the request loop ends.
pub fn run(serve: fn()) {
    std::thread::spawn(move || {
        serve();
        std::process::exit(0);
    });
    overlay::run_main_loop();
    // AppKit could not start (no window server session); keep serving without the banner.
    loop {
        std::thread::park();
    }
}
