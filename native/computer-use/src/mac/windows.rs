//! Window discovery, activation, and app launching on macOS.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;

use objc2_app_kit::{
    NSApplicationActivationOptions, NSApplicationActivationPolicy, NSRunningApplication,
    NSWorkspace,
};
use objc2_core_foundation::{
    CFArray, CFBoolean, CFDictionary, CFNumber, CFRetained, CFString, CFType, CGRect,
};
use objc2_core_graphics::{
    CGRectMakeWithDictionaryRepresentation, CGWindowListCopyWindowInfo, CGWindowListOption,
    kCGNullWindowID, kCGWindowBounds, kCGWindowLayer, kCGWindowName, kCGWindowNumber,
    kCGWindowOwnerPID,
};

use crate::mac::ax::{self, Element};
use crate::protocol::ToolError;

/// Smaller layer-0 windows are helper surfaces (tooltips, drag images), not targets.
const MIN_WINDOW_SIDE: f64 = 40.0;

#[derive(Clone, Debug)]
pub struct WindowInfo {
    pub id: u64,
    pub pid: i32,
    pub app: String,
    pub display_name: String,
    pub title: String,
    pub is_foreground: bool,
}

struct AppInfo {
    app: String,
    display_name: String,
    hidden: bool,
}

struct CgWindow {
    id: u32,
    pid: i32,
    layer: i64,
    title: Option<String>,
    bounds: CGRect,
}

fn regular_apps() -> HashMap<i32, AppInfo> {
    let own_pid = std::process::id() as i32;
    let workspace = NSWorkspace::sharedWorkspace();
    let mut apps = HashMap::new();
    for app in workspace.runningApplications().iter() {
        if app.activationPolicy() != NSApplicationActivationPolicy::Regular {
            continue;
        }
        let pid = app.processIdentifier();
        if pid <= 0 || pid == own_pid {
            continue;
        }
        let bundle = app.bundleIdentifier().map(|value| value.to_string());
        let executable = app
            .executableURL()
            .and_then(|url| url.path())
            .map(|value| value.to_string());
        let app_id = bundle
            .or(executable)
            .unwrap_or_else(|| format!("pid:{pid}"));
        let display_name = app
            .localizedName()
            .map(|value| value.to_string())
            .unwrap_or_else(|| app_id.clone());
        apps.insert(
            pid,
            AppInfo {
                app: app_id,
                display_name,
                hidden: app.isHidden(),
            },
        );
    }
    apps
}

fn cg_windows(option: CGWindowListOption, relative_to: u32) -> Vec<CgWindow> {
    let Some(list) = CGWindowListCopyWindowInfo(option, relative_to) else {
        return Vec::new();
    };
    let list: CFRetained<CFArray<CFDictionary<CFString, CFType>>> =
        unsafe { CFRetained::cast_unchecked(list) };
    let (number_key, pid_key, layer_key, name_key, bounds_key) = unsafe {
        (
            kCGWindowNumber,
            kCGWindowOwnerPID,
            kCGWindowLayer,
            kCGWindowName,
            kCGWindowBounds,
        )
    };
    list.iter()
        .filter_map(|entry| {
            let number = |key: &CFString| {
                entry
                    .get(key)
                    .and_then(|value| value.downcast_ref::<CFNumber>().and_then(|n| n.as_i64()))
            };
            let id = number(number_key)? as u32;
            let pid = number(pid_key)? as i32;
            let layer = number(layer_key).unwrap_or(0);
            let title = entry.get(name_key).and_then(|value| ax::as_string(&value));
            let bounds_value = entry.get(bounds_key)?;
            let bounds_dict = bounds_value.downcast_ref::<CFDictionary>()?;
            let mut bounds = CGRect::default();
            if !unsafe { CGRectMakeWithDictionaryRepresentation(Some(bounds_dict), &mut bounds) } {
                return None;
            }
            Some(CgWindow {
                id,
                pid,
                layer,
                title,
                bounds,
            })
        })
        .collect()
}

fn cg_window(id: u64) -> Option<CgWindow> {
    let id = u32::try_from(id).ok()?;
    cg_windows(CGWindowListOption::OptionIncludingWindow, id)
        .into_iter()
        .find(|window| window.id == id)
}

struct AxWindow {
    title: String,
    minimized: bool,
}

fn ax_windows(pid: i32) -> HashMap<u32, AxWindow> {
    let Some(app) = Element::application(pid) else {
        return HashMap::new();
    };
    app.elements("AXWindows")
        .into_iter()
        .filter_map(|window| {
            let id = window.window_id()?;
            let values = window.attributes(&["AXTitle", "AXMinimized"]);
            Some((
                id,
                AxWindow {
                    title: values[0]
                        .as_deref()
                        .and_then(ax::as_string)
                        .unwrap_or_default(),
                    minimized: values[1].as_deref().and_then(ax::as_bool) == Some(true),
                },
            ))
        })
        .collect()
}

/// On-screen app windows front to back, then minimized windows and windows of hidden apps.
/// Titles come from the window server when Screen Recording is granted, otherwise from
/// Accessibility.
pub fn list_windows() -> Result<Vec<WindowInfo>, ToolError> {
    let apps = regular_apps();
    let frontmost_pid = NSWorkspace::sharedWorkspace()
        .frontmostApplication()
        .map(|app| app.processIdentifier());
    let on_screen: Vec<CgWindow> = cg_windows(
        CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements,
        kCGNullWindowID,
    )
    .into_iter()
    .filter(|window| {
        window.layer == 0
            && apps.contains_key(&window.pid)
            && window.bounds.size.width >= MIN_WINDOW_SIDE
            && window.bounds.size.height >= MIN_WINDOW_SIDE
    })
    .collect();

    let accessible = ax::is_trusted();
    let mut ax_by_pid: HashMap<i32, HashMap<u32, AxWindow>> = HashMap::new();
    if accessible {
        for pid in apps.keys() {
            ax_by_pid.insert(*pid, ax_windows(*pid));
        }
    }

    // The focused window of the frontmost app. Without Accessibility, fall back to that app's
    // frontmost on-screen window.
    let focused_id = frontmost_pid
        .filter(|_| accessible)
        .and_then(Element::application)
        .and_then(|app| app.element("AXFocusedWindow"))
        .and_then(|window| window.window_id());

    let mut windows = Vec::new();
    let mut seen = HashSet::new();
    let mut foreground_assigned = false;
    for window in on_screen {
        let Some(app) = apps.get(&window.pid) else {
            continue;
        };
        let ax_app_windows = ax_by_pid.get(&window.pid);
        // Popups such as autocorrect bubbles are layer-0 windows too. When the app exposes its
        // windows through Accessibility, only those are targets.
        if let Some(ax_app_windows) = ax_app_windows
            && !ax_app_windows.is_empty()
            && !ax_app_windows.contains_key(&window.id)
        {
            continue;
        }
        let ax_title = ax_app_windows
            .and_then(|windows| windows.get(&window.id))
            .map(|window| window.title.clone());
        let title = window
            .title
            .filter(|title| !title.is_empty())
            .or(ax_title)
            .unwrap_or_default();
        let is_foreground = match focused_id {
            Some(focused_id) => window.id == focused_id,
            None => !foreground_assigned && Some(window.pid) == frontmost_pid,
        };
        foreground_assigned |= is_foreground;
        seen.insert(window.id);
        windows.push(WindowInfo {
            id: window.id as u64,
            pid: window.pid,
            app: app.app.clone(),
            display_name: app.display_name.clone(),
            title,
            is_foreground,
        });
    }

    let mut pids: Vec<&i32> = ax_by_pid.keys().collect();
    pids.sort();
    for pid in pids {
        let app = &apps[pid];
        let mut ids: Vec<(&u32, &AxWindow)> = ax_by_pid[pid].iter().collect();
        ids.sort_by_key(|(id, _)| **id);
        for (id, window) in ids {
            if seen.contains(id) || !(window.minimized || app.hidden) {
                continue;
            }
            seen.insert(*id);
            windows.push(WindowInfo {
                id: *id as u64,
                pid: *pid,
                app: app.app.clone(),
                display_name: app.display_name.clone(),
                title: window.title.clone(),
                is_foreground: false,
            });
        }
    }
    Ok(windows)
}

fn not_found() -> ToolError {
    ToolError::new(
        "window_not_found",
        "The window is closed, hidden, or no longer targetable.",
    )
}

pub fn window_info(id: u64) -> Result<WindowInfo, ToolError> {
    list_windows()?
        .into_iter()
        .find(|window| window.id == id)
        .ok_or_else(not_found)
}

/// Window frame in global screen points (top-left origin), the space CGEvent uses.
pub fn window_rect(id: u64) -> Result<(f64, f64, f64, f64), ToolError> {
    let window = cg_window(id).ok_or_else(not_found)?;
    let bounds = window.bounds;
    Ok((
        bounds.origin.x,
        bounds.origin.y,
        bounds.size.width,
        bounds.size.height,
    ))
}

pub fn owner_pid(id: u64) -> Result<i32, ToolError> {
    cg_window(id).map(|window| window.pid).ok_or_else(not_found)
}

/// The accessibility element for a window id.
pub fn ax_window(id: u64) -> Result<Element, ToolError> {
    ax::require_trusted()?;
    let pid = owner_pid(id)?;
    let app = Element::application(pid).ok_or_else(not_found)?;
    app.elements("AXWindows")
        .into_iter()
        .find(|window| window.window_id().map(u64::from) == Some(id))
        .ok_or_else(not_found)
}

/// Chromium and Electron apps build their accessibility tree only after a client asks.
pub fn enable_app_accessibility(pid: i32) {
    if let Some(app) = Element::application(pid) {
        let _ = app.set("AXManualAccessibility", CFBoolean::new(true));
    }
}

pub fn activate_window(id: u64) -> Result<(), ToolError> {
    ax::require_trusted()?;
    let pid = owner_pid(id)?;
    if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
        if app.isHidden() {
            app.unhide();
        }
        #[allow(deprecated)]
        app.activateWithOptions(NSApplicationActivationOptions::ActivateIgnoringOtherApps);
    }
    if let Ok(window) = ax_window(id) {
        if window.bool("AXMinimized") == Some(true) {
            let _ = window.set_bool("AXMinimized", false);
        }
        let _ = window.perform("AXRaise");
        let _ = window.set_bool("AXMain", true);
    }
    if let Some(app) = Element::application(pid) {
        let _ = app.set_bool("AXFrontmost", true);
    }
    thread::sleep(Duration::from_millis(150));
    Ok(())
}

/// Accepts an app name (`TextEdit`), a bundle id (`com.apple.TextEdit`), a `.app` path, or an
/// executable path.
pub fn launch_app(app: &str) -> Result<(), ToolError> {
    let trimmed = app.trim();
    if trimmed.is_empty() {
        return Err(ToolError::invalid(
            "An app name, bundle id, or path is required.",
        ));
    }
    let is_bundle = Path::new(trimmed)
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("app"));
    if trimmed.contains('/') && !is_bundle {
        Command::new(trimmed)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| ToolError::new("launch_failed", error.to_string()))?;
        return Ok(());
    }
    if !is_bundle && looks_like_bundle_id(trimmed) && open(&["-b", trimmed]).is_ok() {
        return Ok(());
    }
    open(&["-a", trimmed])
}

fn looks_like_bundle_id(value: &str) -> bool {
    !value.contains(char::is_whitespace)
        && value.split('.').filter(|part| !part.is_empty()).count() >= 3
}

fn open(args: &[&str]) -> Result<(), ToolError> {
    let output = Command::new("/usr/bin/open")
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| ToolError::new("launch_failed", error.to_string()))?;
    if output.status.success() {
        return Ok(());
    }
    let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(ToolError::new(
        "launch_failed",
        if message.is_empty() {
            format!("open {} failed.", args.join(" "))
        } else {
            message
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::looks_like_bundle_id;

    #[test]
    fn recognizes_bundle_ids() {
        assert!(looks_like_bundle_id("com.apple.TextEdit"));
        assert!(!looks_like_bundle_id("TextEdit"));
        assert!(!looks_like_bundle_id("Visual Studio Code"));
        assert!(!looks_like_bundle_id("Foo.app"));
    }
}
