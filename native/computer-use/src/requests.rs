//! Request parameters and coordinate helpers shared by the desktop backends.

use serde::Deserialize;

use crate::protocol::ToolError;

pub fn parse<T>(params: serde_json::Value) -> Result<T, ToolError>
where
    T: for<'de> Deserialize<'de>,
{
    serde_json::from_value(params).map_err(|error| ToolError::invalid(error.to_string()))
}

fn default_true() -> bool {
    true
}

/// Maps a screenshot pixel back to the screen coordinates the input APIs use.
#[derive(Clone, Copy, Debug)]
pub struct CaptureMapping {
    pub origin_x: f64,
    pub origin_y: f64,
    pub scale_x: f64,
    pub scale_y: f64,
}

impl CaptureMapping {
    pub fn map(&self, x: f64, y: f64) -> (f64, f64) {
        (
            self.origin_x + x * self.scale_x,
            self.origin_y + y * self.scale_y,
        )
    }
}

pub fn normalized_button(button: Option<&str>) -> String {
    match button.unwrap_or("left").to_ascii_lowercase().as_str() {
        "right" | "r" => "right".to_string(),
        "middle" | "m" => "middle".to_string(),
        _ => "left".to_string(),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchParams {
    pub app: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowParams {
    pub window_id: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GetWindowStateParams {
    pub window_id: u64,
    #[serde(default = "default_true")]
    pub include_screenshot: bool,
    #[serde(default)]
    pub include_text: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClickParams {
    pub window_id: u64,
    pub element_index: Option<u32>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub mouse_button: Option<String>,
    pub click_count: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeTextParams {
    pub window_id: u64,
    pub text: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PressKeyParams {
    pub window_id: u64,
    pub key: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrollParams {
    pub window_id: u64,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub scroll_x: i32,
    pub scroll_y: i32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetValueParams {
    pub window_id: u64,
    pub element_index: u32,
    pub value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DragParams {
    pub window_id: u64,
    pub from_x: f64,
    pub from_y: f64,
    pub to_x: f64,
    pub to_y: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecondaryActionParams {
    pub window_id: u64,
    pub element_index: u32,
    pub action: String,
}

pub fn sanitize(value: &str) -> String {
    value.replace(['\r', '\n', '\t'], " ").replace('"', "'")
}

pub fn truncate(value: &str, limit: usize) -> String {
    if value.chars().count() <= limit {
        return value.to_string();
    }
    let mut truncated: String = value.chars().take(limit).collect();
    truncated.push('…');
    truncated
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_screenshot_pixels_to_screen_coordinates() {
        let mapping = CaptureMapping {
            origin_x: 100.0,
            origin_y: 50.0,
            scale_x: 0.5,
            scale_y: 0.5,
        };
        assert_eq!(mapping.map(200.0, 100.0), (200.0, 100.0));
    }

    #[test]
    fn normalizes_mouse_buttons() {
        assert_eq!(normalized_button(None), "left");
        assert_eq!(normalized_button(Some("R")), "right");
        assert_eq!(normalized_button(Some("middle")), "middle");
        assert_eq!(normalized_button(Some("other")), "left");
    }

    #[test]
    fn screenshot_defaults_on_and_text_off() {
        let params: GetWindowStateParams =
            parse(serde_json::json!({ "windowId": 7 })).expect("valid params");
        assert!(params.include_screenshot);
        assert!(!params.include_text);
    }

    #[test]
    fn truncates_long_values_on_char_boundaries() {
        assert_eq!(truncate("ação", 2), "aç…");
        assert_eq!(truncate("ok", 5), "ok");
    }
}
