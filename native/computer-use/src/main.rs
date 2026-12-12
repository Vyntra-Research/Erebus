mod protocol;

#[cfg(any(windows, target_os = "macos"))]
mod requests;
#[cfg(any(windows, target_os = "macos"))]
mod screenshot;

#[cfg(windows)]
mod win;

#[cfg(target_os = "macos")]
mod mac;

#[cfg(not(any(windows, target_os = "macos")))]
mod unsupported;

use std::io::{self, BufRead, Write};

use protocol::{Request, error_response, ok_response};

#[cfg(windows)]
use win::ComputerUse;

#[cfg(target_os = "macos")]
use mac::ComputerUse;

#[cfg(not(any(windows, target_os = "macos")))]
use unsupported::ComputerUse;

fn main() {
    #[cfg(windows)]
    {
        win::init_process();
        serve();
    }

    #[cfg(target_os = "macos")]
    mac::run(serve);

    #[cfg(not(any(windows, target_os = "macos")))]
    serve();
}

fn serve() {
    let mut dispatcher = ComputerUse::new();
    let stdin = io::stdin();
    let mut stdout = io::stdout();

    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let request: Request = match serde_json::from_str(&line) {
            Ok(request) => request,
            Err(error) => {
                let response = error_response(
                    0,
                    &protocol::ToolError::new("invalid_request", error.to_string()),
                );
                let _ = writeln!(stdout, "{response}");
                let _ = stdout.flush();
                continue;
            }
        };
        let response = match dispatcher.dispatch(&request.method, request.params) {
            Ok(result) => ok_response(request.id, result),
            Err(error) => error_response(request.id, &error),
        };
        let _ = writeln!(stdout, "{response}");
        let _ = stdout.flush();
    }
}
