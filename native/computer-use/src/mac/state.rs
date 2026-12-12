use std::collections::{BTreeMap, HashMap};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use crate::mac::ax::{self, Element};
use crate::mac::{capture, input, overlay, windows};
use crate::protocol::ToolError;
use crate::requests::{
    CaptureMapping, ClickParams, DragParams, GetWindowStateParams, LaunchParams, PressKeyParams,
    ScrollParams, SecondaryActionParams, SetValueParams, TypeTextParams, WindowParams,
    normalized_button, parse,
};
use crate::screenshot::encode_screenshot;

/// Wheel steps for one `scroll …` secondary action, roughly a page.
const PAGE_SCROLL_STEPS: i32 = 5;

pub struct ComputerUse {
    snapshots: HashMap<u64, Vec<Element>>,
    captures: HashMap<u64, CaptureMapping>,
}

impl ComputerUse {
    pub fn new() -> Self {
        Self {
            snapshots: HashMap::new(),
            captures: HashMap::new(),
        }
    }

    pub fn dispatch(&mut self, method: &str, params: Value) -> Result<Value, ToolError> {
        overlay::activity();
        match method {
            "list_apps" => self.list_apps(),
            "list_windows" => self.list_windows(),
            "launch_app" => self.launch_app(parse(params)?),
            "get_window_state" => self.get_window_state(parse(params)?),
            "activate_window" => self.activate_window(parse(params)?),
            "click" => self.click(parse(params)?),
            "type_text" => self.type_text(parse(params)?),
            "press_key" => self.press_key(parse(params)?),
            "scroll" => self.scroll(parse(params)?),
            "set_value" => self.set_value(parse(params)?),
            "drag" => self.drag(parse(params)?),
            "secondary_action" => self.secondary_action(parse(params)?),
            other => Err(ToolError::new(
                "unknown_method",
                format!("Unknown computer-use method '{other}'."),
            )),
        }
    }

    fn list_apps(&mut self) -> Result<Value, ToolError> {
        let mut apps: BTreeMap<String, (String, Vec<Value>)> = BTreeMap::new();
        for window in windows::list_windows()? {
            apps.entry(window.app.clone())
                .or_insert_with(|| (window.display_name.clone(), Vec::new()))
                .1
                .push(window_json(&window));
        }
        let apps: Vec<Value> = apps
            .into_iter()
            .map(|(id, (display_name, windows))| {
                json!({
                    "id": id,
                    "displayName": display_name,
                    "isRunning": true,
                    "windows": windows,
                })
            })
            .collect();
        Ok(json!({ "apps": apps }))
    }

    fn list_windows(&mut self) -> Result<Value, ToolError> {
        let windows: Vec<Value> = windows::list_windows()?.iter().map(window_json).collect();
        Ok(json!({ "windows": windows }))
    }

    fn launch_app(&mut self, params: LaunchParams) -> Result<Value, ToolError> {
        windows::launch_app(&params.app)?;
        Ok(json!({ "launched": true, "app": params.app }))
    }

    fn get_window_state(&mut self, params: GetWindowStateParams) -> Result<Value, ToolError> {
        let info = windows::window_info(params.window_id)?;

        let screenshot = if params.include_screenshot {
            thread::sleep(Duration::from_millis(120));
            let captured = capture::capture_window(params.window_id)?;
            let encoded = encode_screenshot(captured)?;
            let (origin_x, origin_y, width, height) = windows::window_rect(params.window_id)?;
            let scale_x = width / encoded.width as f64;
            let scale_y = height / encoded.height as f64;
            self.captures.insert(
                params.window_id,
                CaptureMapping {
                    origin_x,
                    origin_y,
                    scale_x,
                    scale_y,
                },
            );
            Some(json!({
                "mimeType": "image/png",
                "data": encoded.base64,
                "width": encoded.width,
                "height": encoded.height,
                "scaleX": scale_x,
                "scaleY": scale_y,
            }))
        } else {
            self.captures.remove(&params.window_id);
            None
        };

        let accessibility = if params.include_text {
            windows::enable_app_accessibility(info.pid);
            let root = windows::ax_window(params.window_id)?;
            let tree = ax::capture_tree(&root);
            self.snapshots.insert(params.window_id, tree.elements);
            Some(json!({
                "tree": tree.text,
                "focusedElement": tree.focused_element,
                "documentText": tree.document_text,
            }))
        } else {
            self.snapshots.remove(&params.window_id);
            None
        };

        Ok(json!({
            "window": window_json(&info),
            "screenshot": screenshot,
            "accessibility": accessibility,
        }))
    }

    fn activate_window(&mut self, params: WindowParams) -> Result<Value, ToolError> {
        windows::activate_window(params.window_id)?;
        let info = windows::window_info(params.window_id)?;
        Ok(json!({ "window": window_json(&info) }))
    }

    fn click(&mut self, params: ClickParams) -> Result<Value, ToolError> {
        let button = normalized_button(params.mouse_button.as_deref());
        let count = params.click_count.unwrap_or(1).clamp(1, 3);
        windows::activate_window(params.window_id)?;

        let (x, y) = if let Some(index) = params.element_index {
            self.element(params.window_id, index)?.center()?
        } else if let (Some(x), Some(y)) = (params.x, params.y) {
            self.capture_mapping(params.window_id)?.map(x, y)
        } else {
            return Err(ToolError::invalid(
                "Provide elementIndex or both x and y from the latest screenshot.",
            ));
        };
        input::click_at(x, y, &button, count);
        Ok(json!({ "completed": true }))
    }

    fn type_text(&mut self, params: TypeTextParams) -> Result<Value, ToolError> {
        windows::activate_window(params.window_id)?;
        input::type_text(&params.text);
        Ok(json!({ "completed": true, "characters": params.text.chars().count() }))
    }

    fn press_key(&mut self, params: PressKeyParams) -> Result<Value, ToolError> {
        windows::activate_window(params.window_id)?;
        input::press_chord(&params.key)?;
        Ok(json!({ "completed": true }))
    }

    fn scroll(&mut self, params: ScrollParams) -> Result<Value, ToolError> {
        windows::activate_window(params.window_id)?;
        let (x, y) = match (params.x, params.y) {
            (Some(x), Some(y)) => self.capture_mapping(params.window_id)?.map(x, y),
            _ => {
                let (origin_x, origin_y, width, height) = windows::window_rect(params.window_id)?;
                (origin_x + width / 2.0, origin_y + height / 2.0)
            }
        };
        input::scroll_at(x, y, params.scroll_x, params.scroll_y);
        Ok(json!({ "completed": true }))
    }

    fn set_value(&mut self, params: SetValueParams) -> Result<Value, ToolError> {
        windows::activate_window(params.window_id)?;
        let element = self.element(params.window_id, params.element_index)?;
        ax::set_value(&element, &params.value)?;
        Ok(json!({ "completed": true }))
    }

    fn drag(&mut self, params: DragParams) -> Result<Value, ToolError> {
        windows::activate_window(params.window_id)?;
        let mapping = *self.capture_mapping(params.window_id)?;
        let (from_x, from_y) = mapping.map(params.from_x, params.from_y);
        let (to_x, to_y) = mapping.map(params.to_x, params.to_y);
        input::drag(from_x, from_y, to_x, to_y);
        Ok(json!({ "completed": true }))
    }

    fn secondary_action(&mut self, params: SecondaryActionParams) -> Result<Value, ToolError> {
        windows::activate_window(params.window_id)?;
        let element = self.element(params.window_id, params.element_index)?;
        let normalized = params.action.trim().to_ascii_lowercase().replace('_', " ");
        let scroll = match normalized.as_str() {
            "scroll up" => Some((0, -PAGE_SCROLL_STEPS)),
            "scroll down" => Some((0, PAGE_SCROLL_STEPS)),
            "scroll left" => Some((-PAGE_SCROLL_STEPS, 0)),
            "scroll right" => Some((PAGE_SCROLL_STEPS, 0)),
            _ => None,
        };
        if let Some((scroll_x, scroll_y)) = scroll {
            let (x, y) = element.center()?;
            input::scroll_at(x, y, scroll_x, scroll_y);
        } else {
            ax::secondary_action(&element, &params.action)?;
        }
        Ok(json!({ "completed": true, "action": params.action }))
    }

    fn element(&self, window_id: u64, index: u32) -> Result<Element, ToolError> {
        let snapshot = self.snapshots.get(&window_id).ok_or_else(|| {
            ToolError::new(
                "no_snapshot",
                "Call computer_get_window_state with includeText=true before using elementIndex.",
            )
        })?;
        snapshot.get(index as usize).cloned().ok_or_else(|| {
            ToolError::new(
                "invalid_element_index",
                format!("Element index {index} is not part of the latest observation."),
            )
        })
    }

    fn capture_mapping(&self, window_id: u64) -> Result<&CaptureMapping, ToolError> {
        self.captures.get(&window_id).ok_or_else(|| {
            ToolError::new(
                "no_screenshot",
                "Take a screenshot with computer_get_window_state before using coordinates.",
            )
        })
    }
}

fn window_json(window: &windows::WindowInfo) -> Value {
    json!({
        "id": window.id,
        "app": window.app,
        "displayName": window.display_name,
        "title": window.title,
        "isForeground": window.is_foreground,
    })
}
