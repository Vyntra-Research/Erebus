//! macOS Accessibility: element access, the indexed tree, and element actions.

use std::ffi::c_void;
use std::process::Command;
use std::ptr::{self, NonNull};
use std::sync::Once;
use std::thread;

use objc2_core_foundation::{
    CFArray, CFBoolean, CFNumber, CFRetained, CFString, CFType, CGPoint, CGSize,
};

use crate::mac::ffi::{
    _AXUIElementGetWindow, AX_ERROR_API_DISABLED, AX_SUCCESS, AX_VALUE_AX_ERROR, AX_VALUE_CG_POINT,
    AX_VALUE_CG_SIZE, AXError, AXIsProcessTrusted, AXUIElementCopyActionNames,
    AXUIElementCopyAttributeValue, AXUIElementCopyMultipleAttributeValues,
    AXUIElementCreateApplication, AXUIElementCreateSystemWide, AXUIElementGetTypeID,
    AXUIElementIsAttributeSettable, AXUIElementPerformAction, AXUIElementSetAttributeValue,
    AXUIElementSetMessagingTimeout, AXValueGetType, AXValueGetTypeID, AXValueGetValue, CFGetTypeID,
};
use crate::protocol::ToolError;
use crate::requests::{sanitize, truncate};

const MAX_NODES: usize = 1500;
const MAX_DEPTH: usize = 40;
const DOCUMENT_TEXT_LIMIT: usize = 20_000;
/// Upper bound for one accessibility request, so an unresponsive app cannot stall the runtime.
const MESSAGING_TIMEOUT_SECONDS: f32 = 2.0;

static SETTINGS_ONCE: Once = Once::new();
static TIMEOUT_ONCE: Once = Once::new();

/// Fails with an actionable error until the user grants Accessibility access to Erebus.
///
/// This helper only checks. It must never request access itself
/// (`AXIsProcessTrustedWithOptions` with the prompt option): a request registers this
/// executable with TCC under its own path, and that record can take precedence over the
/// grant the helper otherwise inherits from Erebus, so access stays denied even when Erebus
/// is allowed. The first failure opens the settings pane instead, which registers nothing.
pub fn require_trusted() -> Result<(), ToolError> {
    if unsafe { AXIsProcessTrusted() } != 0 {
        TIMEOUT_ONCE.call_once(|| {
            if let Some(system) = Element::system_wide() {
                unsafe { AXUIElementSetMessagingTimeout(&system.0, MESSAGING_TIMEOUT_SECONDS) };
            }
        });
        return Ok(());
    }
    SETTINGS_ONCE.call_once(|| open_privacy_settings("Privacy_Accessibility"));
    Err(permission_error())
}

/// Opens a System Settings > Privacy & Security pane, for example `Privacy_Accessibility`.
/// Opening a pane does not register anything with TCC.
pub fn open_privacy_settings(anchor: &str) {
    let url = format!("x-apple.systempreferences:com.apple.preference.security?{anchor}");
    if let Ok(mut child) = Command::new("/usr/bin/open").arg(url).spawn() {
        thread::spawn(move || {
            let _ = child.wait();
        });
    }
}

pub fn is_trusted() -> bool {
    unsafe { AXIsProcessTrusted() != 0 }
}

fn permission_error() -> ToolError {
    ToolError::new(
        "accessibility_permission",
        "macOS Accessibility access is required. Turn on Erebus in System Settings > Privacy & Security > Accessibility (named Device Control and Data Access on macOS 27 and later), adding it with + if it is not listed, then retry.",
    )
}

pub fn ax_error(code: AXError, context: &str) -> ToolError {
    if code == AX_ERROR_API_DISABLED {
        return permission_error();
    }
    ToolError::new("ax_error", format!("{context} failed (AXError {code})."))
}

#[derive(Clone)]
pub struct Element(CFRetained<CFType>);

impl Element {
    fn from_created(raw: *mut CFType) -> Option<Self> {
        NonNull::new(raw).map(|raw| Self(unsafe { CFRetained::from_raw(raw) }))
    }

    fn from_value(value: CFRetained<CFType>) -> Option<Self> {
        let is_element = unsafe { CFGetTypeID(&value) == AXUIElementGetTypeID() };
        is_element.then_some(Self(value))
    }

    pub fn application(pid: i32) -> Option<Self> {
        Self::from_created(unsafe { AXUIElementCreateApplication(pid) })
    }

    pub fn system_wide() -> Option<Self> {
        Self::from_created(unsafe { AXUIElementCreateSystemWide() })
    }

    pub fn attribute(&self, name: &str) -> Option<CFRetained<CFType>> {
        let name = CFString::from_str(name);
        let mut value: *mut CFType = ptr::null_mut();
        let error = unsafe { AXUIElementCopyAttributeValue(&self.0, &name, &mut value) };
        if error != AX_SUCCESS {
            return None;
        }
        NonNull::new(value).map(|value| unsafe { CFRetained::from_raw(value) })
    }

    /// Reads several attributes in one accessibility round trip. Missing attributes are `None`.
    pub fn attributes(&self, names: &[&str]) -> Vec<Option<CFRetained<CFType>>> {
        let names_cf: Vec<CFRetained<CFString>> =
            names.iter().map(|name| CFString::from_str(name)).collect();
        let name_refs: Vec<&CFString> = names_cf.iter().map(|name| &**name).collect();
        let array = CFArray::<CFString>::from_objects(&name_refs);
        let mut raw: *mut c_void = ptr::null_mut();
        let error = unsafe {
            AXUIElementCopyMultipleAttributeValues(
                &self.0,
                CFRetained::as_ptr(&array).as_ptr().cast(),
                0,
                &mut raw,
            )
        };
        let Some(raw) = NonNull::new(raw) else {
            return vec![None; names.len()];
        };
        let values: CFRetained<CFArray<CFType>> = unsafe { CFRetained::from_raw(raw.cast()) };
        if error != AX_SUCCESS {
            return vec![None; names.len()];
        }
        (0..names.len())
            .map(|index| values.get(index).filter(|value| !is_ax_error(value)))
            .collect()
    }

    pub fn bool(&self, name: &str) -> Option<bool> {
        self.attribute(name).and_then(|value| as_bool(&value))
    }

    pub fn element(&self, name: &str) -> Option<Element> {
        self.attribute(name).and_then(Element::from_value)
    }

    pub fn elements(&self, name: &str) -> Vec<Element> {
        self.attribute(name)
            .map(|value| as_elements(&value))
            .unwrap_or_default()
    }

    pub fn settable(&self, name: &str) -> bool {
        let name = CFString::from_str(name);
        let mut settable = 0u8;
        let error = unsafe { AXUIElementIsAttributeSettable(&self.0, &name, &mut settable) };
        error == AX_SUCCESS && settable != 0
    }

    pub fn set(&self, name: &str, value: &CFType) -> Result<(), AXError> {
        let name = CFString::from_str(name);
        let error = unsafe { AXUIElementSetAttributeValue(&self.0, &name, value) };
        if error == AX_SUCCESS {
            Ok(())
        } else {
            Err(error)
        }
    }

    pub fn set_bool(&self, name: &str, value: bool) -> Result<(), AXError> {
        self.set(name, CFBoolean::new(value))
    }

    pub fn perform(&self, action: &str) -> Result<(), AXError> {
        let action = CFString::from_str(action);
        let error = unsafe { AXUIElementPerformAction(&self.0, &action) };
        if error == AX_SUCCESS {
            Ok(())
        } else {
            Err(error)
        }
    }

    pub fn action_names(&self) -> Vec<String> {
        let mut raw: *mut c_void = ptr::null_mut();
        let error = unsafe { AXUIElementCopyActionNames(&self.0, &mut raw) };
        let Some(raw) = NonNull::new(raw) else {
            return Vec::new();
        };
        let names: CFRetained<CFArray<CFType>> = unsafe { CFRetained::from_raw(raw.cast()) };
        if error != AX_SUCCESS {
            return Vec::new();
        }
        names.iter().filter_map(|name| as_string(&name)).collect()
    }

    pub fn window_id(&self) -> Option<u32> {
        let mut id = 0u32;
        let error = unsafe { _AXUIElementGetWindow(&self.0, &mut id) };
        (error == AX_SUCCESS && id != 0).then_some(id)
    }

    /// Element frame in global screen points (top-left origin).
    pub fn frame(&self) -> Option<(f64, f64, f64, f64)> {
        let values = self.attributes(&["AXPosition", "AXSize"]);
        let position = values[0].as_deref().and_then(as_point)?;
        let size = values[1].as_deref().and_then(as_size)?;
        Some((position.x, position.y, size.width, size.height))
    }

    pub fn center(&self) -> Result<(f64, f64), ToolError> {
        let (x, y, width, height) = self.frame().ok_or_else(|| {
            ToolError::new(
                "unsupported_action",
                "The element has no screen position. Use screenshot coordinates instead.",
            )
        })?;
        Ok((x + width / 2.0, y + height / 2.0))
    }
}

fn is_ax_error(value: &CFType) -> bool {
    unsafe {
        CFGetTypeID(value) == AXValueGetTypeID() && AXValueGetType(value) == AX_VALUE_AX_ERROR
    }
}

pub fn as_string(value: &CFType) -> Option<String> {
    value
        .downcast_ref::<CFString>()
        .map(|value| value.to_string())
}

pub fn as_bool(value: &CFType) -> Option<bool> {
    if let Some(value) = value.downcast_ref::<CFBoolean>() {
        return Some(value.as_bool());
    }
    value
        .downcast_ref::<CFNumber>()
        .and_then(|value| value.as_i64())
        .map(|value| value != 0)
}

fn as_number_text(value: &CFType) -> Option<String> {
    let number = value.downcast_ref::<CFNumber>()?;
    let value = number.as_f64()?;
    if value.fract() == 0.0 && value.abs() < 1e15 {
        Some(format!("{}", value as i64))
    } else {
        // Slider and scroll bar positions: three decimals are enough to act on.
        let text = format!("{value:.3}");
        Some(text.trim_end_matches('0').trim_end_matches('.').to_string())
    }
}

fn as_ax_value<T: Default>(value: &CFType, kind: u32) -> Option<T> {
    unsafe {
        if CFGetTypeID(value) != AXValueGetTypeID() || AXValueGetType(value) != kind {
            return None;
        }
        let mut out = T::default();
        (AXValueGetValue(value, kind, (&mut out as *mut T).cast()) != 0).then_some(out)
    }
}

fn as_point(value: &CFType) -> Option<CGPoint> {
    as_ax_value(value, AX_VALUE_CG_POINT)
}

fn as_size(value: &CFType) -> Option<CGSize> {
    as_ax_value(value, AX_VALUE_CG_SIZE)
}

fn as_elements(value: &CFType) -> Vec<Element> {
    let Some(array) = value.downcast_ref::<CFArray>() else {
        return Vec::new();
    };
    let array: &CFArray<CFType> = unsafe { array.cast_unchecked() };
    array.iter().filter_map(Element::from_value).collect()
}

pub struct TreeResult {
    pub text: String,
    pub elements: Vec<Element>,
    pub focused_element: Option<String>,
    pub document_text: Option<String>,
}

const DESCRIBE_ATTRIBUTES: [&str; 11] = [
    "AXRole",
    "AXSubrole",
    "AXRoleDescription",
    "AXTitle",
    "AXDescription",
    "AXValue",
    "AXEnabled",
    "AXFocused",
    "AXPosition",
    "AXSize",
    "AXChildren",
];

struct Described {
    line: String,
    text_value: Option<String>,
    children: Vec<Element>,
}

pub fn capture_tree(root: &Element) -> TreeResult {
    let mut elements = Vec::new();
    let mut text = String::new();
    let mut document_text = None;
    walk(root, 0, &mut elements, &mut text, &mut document_text);
    let focused_element = Element::system_wide()
        .and_then(|system| system.element("AXFocusedUIElement"))
        .map(|element| describe(&element).line);
    TreeResult {
        text,
        elements,
        focused_element,
        document_text,
    }
}

fn walk(
    element: &Element,
    depth: usize,
    elements: &mut Vec<Element>,
    text: &mut String,
    document_text: &mut Option<String>,
) {
    if elements.len() >= MAX_NODES {
        return;
    }
    let index = elements.len();
    elements.push(element.clone());
    let described = describe(element);
    text.push_str(&"  ".repeat(depth));
    text.push('[');
    text.push_str(&index.to_string());
    text.push_str("] ");
    text.push_str(&described.line);
    text.push('\n');

    if document_text.is_none()
        && let Some(value) = described.text_value
        && !value.is_empty()
    {
        *document_text = Some(value.chars().take(DOCUMENT_TEXT_LIMIT).collect());
    }

    if depth >= MAX_DEPTH {
        return;
    }
    for child in described.children {
        walk(&child, depth + 1, elements, text, document_text);
        if elements.len() >= MAX_NODES {
            break;
        }
    }
}

fn describe(element: &Element) -> Described {
    let values = element.attributes(&DESCRIBE_ATTRIBUTES);
    let string_at = |index: usize| values[index].as_deref().and_then(as_string);
    let role = string_at(0).unwrap_or_default();
    let subrole = string_at(1).unwrap_or_default();
    let kind = string_at(2)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| role.trim_start_matches("AX").to_string())
        .to_lowercase();
    let name = string_at(3)
        .filter(|value| !value.is_empty())
        .or_else(|| string_at(4))
        .unwrap_or_default();
    let mut line = format!("{kind} \"{}\"", truncate(&sanitize(&name), 160));

    let is_text = matches!(role.as_str(), "AXTextArea" | "AXTextField");
    let is_secure = subrole == "AXSecureTextField";
    let value = if is_secure {
        None
    } else {
        values[5]
            .as_deref()
            .and_then(|value| as_string(value).or_else(|| as_number_text(value)))
    };
    if let Some(value) = value.as_deref()
        && !value.is_empty()
    {
        let label = if is_text { "valueNormalized" } else { "value" };
        line.push_str(&format!(" {label}=\"{}\"", truncate(&sanitize(value), 160)));
    }

    if values[6].as_deref().and_then(as_bool) == Some(false) {
        line.push_str(" disabled");
    }
    if values[7].as_deref().and_then(as_bool) == Some(true) {
        line.push_str(" focused");
    }
    if let (Some(position), Some(size)) = (
        values[8].as_deref().and_then(as_point),
        values[9].as_deref().and_then(as_size),
    ) {
        line.push_str(&format!(
            " bounds=({},{},{},{})",
            position.x.round() as i64,
            position.y.round() as i64,
            size.width.round() as i64,
            size.height.round() as i64
        ));
    }

    let children = values[10].as_deref().map(as_elements).unwrap_or_default();
    Described {
        line,
        text_value: if is_text { value } else { None },
        children,
    }
}

pub fn set_value(element: &Element, value: &str) -> Result<(), ToolError> {
    if !element.settable("AXValue") {
        return Err(ToolError::new(
            "unsupported_action",
            "The element has no settable value. Click it and type instead.",
        ));
    }
    let value = CFString::from_str(value);
    element
        .set("AXValue", &value)
        .map_err(|code| ax_error(code, "Setting the value"))
}

/// Accessibility actions for `computer_secondary_action`. Scrolling is handled by the caller
/// with a wheel event, because most macOS scroll areas expose no page actions.
pub fn secondary_action(element: &Element, action: &str) -> Result<(), ToolError> {
    let normalized = action.trim().to_ascii_lowercase();
    let result = match normalized.as_str() {
        "invoke" | "press" | "click" | "default" | "toggle" => element.perform("AXPress"),
        "expand" => {
            if element.settable("AXExpanded") {
                element.set_bool("AXExpanded", true)
            } else if element
                .action_names()
                .iter()
                .any(|name| name == "AXShowMenu")
            {
                element.perform("AXShowMenu")
            } else {
                element.perform("AXPress")
            }
        }
        "collapse" => {
            if element.settable("AXExpanded") {
                element.set_bool("AXExpanded", false)
            } else {
                element.perform("AXCancel")
            }
        }
        "select" => {
            if element.settable("AXSelected") {
                element.set_bool("AXSelected", true)
            } else {
                element.perform("AXPick")
            }
        }
        "focus" => element.set_bool("AXFocused", true),
        "show menu" | "show_menu" | "menu" => element.perform("AXShowMenu"),
        "raise" => element.perform("AXRaise"),
        "increment" => element.perform("AXIncrement"),
        "decrement" => element.perform("AXDecrement"),
        "confirm" => element.perform("AXConfirm"),
        "cancel" => element.perform("AXCancel"),
        _ => {
            let available = element.action_names();
            let wanted = action.trim();
            match available.iter().find(|name| {
                name.eq_ignore_ascii_case(wanted)
                    || name
                        .strip_prefix("AX")
                        .is_some_and(|name| name.eq_ignore_ascii_case(wanted))
            }) {
                Some(name) => element.perform(name),
                None => {
                    return Err(ToolError::new(
                        "unsupported_action",
                        format!(
                            "Unsupported secondary action '{wanted}'. Use invoke, toggle, expand, collapse, select, focus, show menu, increment, decrement, or scroll up/down/left/right. This element also offers: {}.",
                            if available.is_empty() {
                                "no accessibility actions".to_string()
                            } else {
                                available.join(", ")
                            }
                        ),
                    ));
                }
            }
        }
    };
    result.map_err(|code| ax_error(code, &format!("The '{}' action", action.trim())))
}
