//! Native mouse and keyboard input through Quartz events.
//!
//! Points are global screen points with a top-left origin. Key codes are the ANSI positions
//! from Carbon's `Events.h`, so letters follow the physical US layout; `type_text` sends
//! Unicode and works with any layout.

use std::thread;
use std::time::Duration;

use objc2_core_foundation::{CFRetained, CGPoint};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation,
    CGEventType, CGMouseButton, CGScrollEventUnit,
};

use crate::protocol::ToolError;

/// Lines per scroll step. One Windows wheel notch scrolls three lines by default.
const LINES_PER_SCROLL_STEP: i32 = 3;
const TEXT_LIMIT: usize = 20_000;

const KEY_RETURN: u16 = 0x24;
const KEY_TAB: u16 = 0x30;

fn source() -> Option<CFRetained<CGEventSource>> {
    CGEventSource::new(CGEventSourceStateID::HIDSystemState)
}

fn post(event: Option<CFRetained<CGEvent>>) {
    if let Some(event) = event {
        CGEvent::post(CGEventTapLocation::HIDEventTap, Some(&event));
    }
}

fn mouse_event(
    source: Option<&CGEventSource>,
    kind: CGEventType,
    point: CGPoint,
    button: CGMouseButton,
) -> Option<CFRetained<CGEvent>> {
    CGEvent::new_mouse_event(source, kind, point, button)
}

fn move_to(source: Option<&CGEventSource>, point: CGPoint) {
    post(mouse_event(
        source,
        CGEventType::MouseMoved,
        point,
        CGMouseButton::Left,
    ));
}

pub fn click_at(x: f64, y: f64, button: &str, count: u32) {
    let source = source();
    let source = source.as_deref();
    let point = CGPoint::new(x, y);
    move_to(source, point);
    thread::sleep(Duration::from_millis(20));
    let (down, up, mouse_button) = match button {
        "right" => (
            CGEventType::RightMouseDown,
            CGEventType::RightMouseUp,
            CGMouseButton::Right,
        ),
        "middle" => (
            CGEventType::OtherMouseDown,
            CGEventType::OtherMouseUp,
            CGMouseButton::Center,
        ),
        _ => (
            CGEventType::LeftMouseDown,
            CGEventType::LeftMouseUp,
            CGMouseButton::Left,
        ),
    };
    let count = count.max(1);
    for click in 1..=count {
        for (kind, pause) in [(down, 30), (up, 0)] {
            let event = mouse_event(source, kind, point, mouse_button);
            // macOS recognizes double and triple clicks from the click state, not timing.
            CGEvent::set_integer_value_field(
                event.as_deref(),
                CGEventField::MouseEventClickState,
                i64::from(click),
            );
            post(event);
            thread::sleep(Duration::from_millis(pause));
        }
        if click < count {
            thread::sleep(Duration::from_millis(60));
        }
    }
}

pub fn scroll_at(x: f64, y: f64, scroll_x: i32, scroll_y: i32) {
    let source = source();
    let source = source.as_deref();
    let point = CGPoint::new(x, y);
    move_to(source, point);
    thread::sleep(Duration::from_millis(20));
    // Quartz wheel deltas are positive for up and left; the tool contract uses down and right.
    let event = CGEvent::new_scroll_wheel_event2(
        source,
        CGScrollEventUnit::Line,
        2,
        scroll_y.saturating_mul(-LINES_PER_SCROLL_STEP),
        scroll_x.saturating_mul(-LINES_PER_SCROLL_STEP),
        0,
    );
    CGEvent::set_location(event.as_deref(), point);
    post(event);
}

pub fn drag(from_x: f64, from_y: f64, to_x: f64, to_y: f64) {
    let source = source();
    let source = source.as_deref();
    let from = CGPoint::new(from_x, from_y);
    move_to(source, from);
    thread::sleep(Duration::from_millis(30));
    post(mouse_event(
        source,
        CGEventType::LeftMouseDown,
        from,
        CGMouseButton::Left,
    ));
    thread::sleep(Duration::from_millis(40));
    let steps = 16;
    for step in 1..=steps {
        let progress = step as f64 / steps as f64;
        let point = CGPoint::new(
            from_x + (to_x - from_x) * progress,
            from_y + (to_y - from_y) * progress,
        );
        post(mouse_event(
            source,
            CGEventType::LeftMouseDragged,
            point,
            CGMouseButton::Left,
        ));
        thread::sleep(Duration::from_millis(12));
    }
    thread::sleep(Duration::from_millis(40));
    post(mouse_event(
        source,
        CGEventType::LeftMouseUp,
        CGPoint::new(to_x, to_y),
        CGMouseButton::Left,
    ));
}

pub fn type_text(text: &str) {
    let source = source();
    let source = source.as_deref();
    let normalized = text.replace("\r\n", "\n").replace('\r', "");
    for (index, character) in normalized.chars().take(TEXT_LIMIT).enumerate() {
        match character {
            '\n' | '\t' => {
                let code = if character == '\n' {
                    KEY_RETURN
                } else {
                    KEY_TAB
                };
                key_event(source, code, true, CGEventFlags::empty());
                thread::sleep(Duration::from_millis(18));
                key_event(source, code, false, CGEventFlags::empty());
                thread::sleep(Duration::from_millis(40));
            }
            _ => {
                let mut units = [0u16; 2];
                let units = character.encode_utf16(&mut units);
                for down in [true, false] {
                    let event = CGEvent::new_keyboard_event(source, 0, down);
                    CGEvent::set_flags(event.as_deref(), CGEventFlags::empty());
                    unsafe {
                        CGEvent::keyboard_set_unicode_string(
                            event.as_deref(),
                            units.len() as _,
                            units.as_ptr(),
                        );
                    }
                    post(event);
                }
                if index % 32 == 31 {
                    thread::sleep(Duration::from_millis(2));
                }
            }
        }
    }
}

fn key_event(source: Option<&CGEventSource>, code: u16, down: bool, flags: CGEventFlags) {
    let event = CGEvent::new_keyboard_event(source, code, down);
    CGEvent::set_flags(event.as_deref(), flags);
    post(event);
}

pub fn press_chord(chord: &str) -> Result<(), ToolError> {
    let tokens: Vec<&str> = chord
        .split('+')
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .collect();
    let Some((key, modifiers)) = tokens.split_last() else {
        return Err(ToolError::invalid("A key chord is required."));
    };

    let mut modifier_keys = Vec::new();
    for modifier in modifiers {
        modifier_keys.push(modifier_key(modifier)?);
    }
    let (code, needs_shift) = key_code(key)?;
    if needs_shift
        && !modifier_keys
            .iter()
            .any(|(_, flag)| *flag == CGEventFlags::MaskShift)
    {
        modifier_keys.push((KEY_SHIFT, CGEventFlags::MaskShift));
    }

    let source = source();
    let source = source.as_deref();
    let mut flags = CGEventFlags::empty();
    for (modifier, flag) in &modifier_keys {
        flags |= *flag;
        key_event(source, *modifier, true, flags);
        thread::sleep(Duration::from_millis(10));
    }
    key_event(source, code, true, flags);
    thread::sleep(Duration::from_millis(25));
    key_event(source, code, false, flags);
    for (modifier, flag) in modifier_keys.iter().rev() {
        thread::sleep(Duration::from_millis(10));
        flags.remove(*flag);
        key_event(source, *modifier, false, flags);
    }
    Ok(())
}

const KEY_SHIFT: u16 = 0x38;

fn modifier_key(name: &str) -> Result<(u16, CGEventFlags), ToolError> {
    let key = match normalize(name).as_str() {
        "control" | "ctrl" | "control_l" | "ctrl_l" | "leftcontrol" | "leftctrl" => {
            (0x3B, CGEventFlags::MaskControl)
        }
        "control_r" | "ctrl_r" | "rightcontrol" | "rightctrl" => (0x3E, CGEventFlags::MaskControl),
        "shift" | "shift_l" | "leftshift" => (KEY_SHIFT, CGEventFlags::MaskShift),
        "shift_r" | "rightshift" => (0x3C, CGEventFlags::MaskShift),
        "alt" | "option" | "opt" | "menu" | "alt_l" | "leftalt" | "option_l" => {
            (0x3A, CGEventFlags::MaskAlternate)
        }
        "alt_r" | "rightalt" | "option_r" => (0x3D, CGEventFlags::MaskAlternate),
        "win" | "super" | "meta" | "command" | "cmd" | "super_l" | "meta_l" | "command_l"
        | "cmd_l" => (0x37, CGEventFlags::MaskCommand),
        "super_r" | "meta_r" | "command_r" | "cmd_r" => (0x36, CGEventFlags::MaskCommand),
        "fn" | "function" => (0x3F, CGEventFlags::MaskSecondaryFn),
        other => {
            return Err(ToolError::invalid(format!(
                "Unknown modifier '{other}' in the key chord."
            )));
        }
    };
    Ok(key)
}

/// Returns the virtual key code and whether Shift is needed to produce the named key.
fn key_code(name: &str) -> Result<(u16, bool), ToolError> {
    if name.chars().count() == 1 {
        let character = name.chars().next().unwrap_or(' ');
        if let Some(code) = letter_code(character.to_ascii_lowercase()) {
            return Ok((code, character.is_ascii_uppercase()));
        }
        return character_code(character)
            .ok_or_else(|| ToolError::invalid(format!("Unsupported key '{character}'.")));
    }

    let normalized = normalize(name);
    let named = match normalized.as_str() {
        "space" => Some(0x31),
        "return" | "enter" => Some(KEY_RETURN),
        "tab" => Some(KEY_TAB),
        "escape" | "esc" => Some(0x35),
        "backspace" | "back_space" => Some(0x33),
        "delete" | "del" => Some(0x75),
        "insert" | "ins" | "help" => Some(0x72),
        "home" => Some(0x73),
        "end" => Some(0x77),
        "pageup" | "page_up" | "prior" => Some(0x74),
        "pagedown" | "page_down" | "next" => Some(0x79),
        "up" | "arrowup" | "arrow_up" => Some(0x7E),
        "down" | "arrowdown" | "arrow_down" => Some(0x7D),
        "left" | "arrowleft" | "arrow_left" => Some(0x7B),
        "right" | "arrowright" | "arrow_right" => Some(0x7C),
        "capslock" | "caps_lock" => Some(0x39),
        "period" | "dot" => Some(0x2F),
        "comma" => Some(0x2B),
        "slash" => Some(0x2C),
        "backslash" => Some(0x2A),
        "semicolon" => Some(0x29),
        "apostrophe" | "quote" => Some(0x27),
        "bracketleft" | "leftbracket" | "left_bracket" => Some(0x21),
        "bracketright" | "rightbracket" | "right_bracket" => Some(0x1E),
        "minus" => Some(0x1B),
        "equal" => Some(0x18),
        "grave" | "backtick" => Some(0x32),
        "numpad_enter" | "kp_enter" => Some(0x4C),
        "numpad_add" | "kp_add" => Some(0x45),
        "numpad_subtract" | "kp_subtract" => Some(0x4E),
        "numpad_multiply" | "kp_multiply" => Some(0x43),
        "numpad_divide" | "kp_divide" => Some(0x4B),
        "numpad_decimal" | "kp_decimal" => Some(0x41),
        "numpad_equal" | "kp_equal" => Some(0x51),
        "clear" | "kp_clear" => Some(0x47),
        _ => None,
    };
    if let Some(code) = named {
        return Ok((code, false));
    }

    if let Some(rest) = normalized.strip_prefix('f')
        && let Ok(number) = rest.parse::<u16>()
        && (1..=20).contains(&number)
    {
        const FUNCTION_KEYS: [u16; 20] = [
            0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F, 0x69, 0x6B,
            0x71, 0x6A, 0x40, 0x4F, 0x50, 0x5A,
        ];
        return Ok((FUNCTION_KEYS[number as usize - 1], false));
    }

    for prefix in ["numpad_", "kp_", "num"] {
        if let Some(rest) = normalized.strip_prefix(prefix)
            && let Ok(number) = rest.parse::<usize>()
            && number <= 9
        {
            const KEYPAD_DIGITS: [u16; 10] =
                [0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5B, 0x5C];
            return Ok((KEYPAD_DIGITS[number], false));
        }
    }

    let shifted = match normalized.as_str() {
        "plus" => Some('='),
        "underscore" => Some('-'),
        "colon" => Some(';'),
        "quotedbl" => Some('\''),
        "question" => Some('/'),
        "bar" => Some('\\'),
        "less" => Some(','),
        "greater" => Some('.'),
        "tilde" => Some('`'),
        "exclam" => Some('1'),
        "at" => Some('2'),
        "numbersign" => Some('3'),
        "dollar" => Some('4'),
        "percent" => Some('5'),
        "asciicircum" => Some('6'),
        "ampersand" => Some('7'),
        "asterisk" => Some('8'),
        "parenleft" => Some('9'),
        "parenright" => Some('0'),
        "braceleft" => Some('['),
        "braceright" => Some(']'),
        _ => None,
    };
    if let Some(base) = shifted.and_then(character_code) {
        return Ok((base.0, true));
    }

    if matches!(
        normalized.as_str(),
        "print"
            | "printscreen"
            | "print_screen"
            | "pause"
            | "scrolllock"
            | "scroll_lock"
            | "numlock"
            | "num_lock"
            | "apps"
            | "contextmenu"
            | "context_menu"
    ) || normalized.strip_prefix('f').is_some_and(|rest| {
        rest.parse::<u16>()
            .is_ok_and(|number| (21..=24).contains(&number))
    }) {
        return Err(ToolError::invalid(format!(
            "Key '{name}' has no macOS equivalent."
        )));
    }

    Err(ToolError::invalid(format!("Unknown key '{name}'.")))
}

fn letter_code(letter: char) -> Option<u16> {
    let code = match letter {
        'a' => 0x00,
        's' => 0x01,
        'd' => 0x02,
        'f' => 0x03,
        'h' => 0x04,
        'g' => 0x05,
        'z' => 0x06,
        'x' => 0x07,
        'c' => 0x08,
        'v' => 0x09,
        'b' => 0x0B,
        'q' => 0x0C,
        'w' => 0x0D,
        'e' => 0x0E,
        'r' => 0x0F,
        'y' => 0x10,
        't' => 0x11,
        'o' => 0x1F,
        'u' => 0x20,
        'i' => 0x22,
        'p' => 0x23,
        'l' => 0x25,
        'j' => 0x26,
        'k' => 0x28,
        'n' => 0x2D,
        'm' => 0x2E,
        _ => return None,
    };
    Some(code)
}

/// Digits and US punctuation, with the Shift state that produces the character.
fn character_code(character: char) -> Option<(u16, bool)> {
    let code = match character {
        '1' => (0x12, false),
        '2' => (0x13, false),
        '3' => (0x14, false),
        '4' => (0x15, false),
        '5' => (0x17, false),
        '6' => (0x16, false),
        '7' => (0x1A, false),
        '8' => (0x1C, false),
        '9' => (0x19, false),
        '0' => (0x1D, false),
        ' ' => (0x31, false),
        '=' => (0x18, false),
        '+' => (0x18, true),
        '-' => (0x1B, false),
        '_' => (0x1B, true),
        ',' => (0x2B, false),
        '<' => (0x2B, true),
        '.' => (0x2F, false),
        '>' => (0x2F, true),
        '/' => (0x2C, false),
        '?' => (0x2C, true),
        '\\' => (0x2A, false),
        '|' => (0x2A, true),
        ';' => (0x29, false),
        ':' => (0x29, true),
        '\'' => (0x27, false),
        '"' => (0x27, true),
        '[' => (0x21, false),
        '{' => (0x21, true),
        ']' => (0x1E, false),
        '}' => (0x1E, true),
        '`' => (0x32, false),
        '~' => (0x32, true),
        '!' => (0x12, true),
        '@' => (0x13, true),
        '#' => (0x14, true),
        '$' => (0x15, true),
        '%' => (0x17, true),
        '^' => (0x16, true),
        '&' => (0x1A, true),
        '*' => (0x1C, true),
        '(' => (0x19, true),
        ')' => (0x1D, true),
        _ => return None,
    };
    Some(code)
}

fn normalize(name: &str) -> String {
    name.trim().to_ascii_lowercase().replace([' ', '-'], "_")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_letters_digits_and_shifted_symbols() {
        assert_eq!(key_code("a").unwrap(), (0x00, false));
        assert_eq!(key_code("A").unwrap(), (0x00, true));
        assert_eq!(key_code("5").unwrap(), (0x17, false));
        assert_eq!(key_code("?").unwrap(), (0x2C, true));
        assert_eq!(key_code("plus").unwrap(), (0x18, true));
    }

    #[test]
    fn maps_named_function_and_keypad_keys() {
        assert_eq!(key_code("Return").unwrap(), (0x24, false));
        assert_eq!(key_code("F5").unwrap(), (0x60, false));
        assert_eq!(key_code("F12").unwrap(), (0x6F, false));
        assert_eq!(key_code("KP_0").unwrap(), (0x52, false));
        assert_eq!(key_code("Page_Down").unwrap(), (0x79, false));
    }

    #[test]
    fn rejects_keys_without_a_mac_equivalent() {
        let error = key_code("Print").unwrap_err();
        assert!(error.message.contains("no macOS equivalent"));
        assert!(key_code("F24").is_err());
        assert!(key_code("Hyper").is_err());
    }

    #[test]
    fn maps_x11_modifiers_to_mac_modifiers() {
        assert_eq!(
            modifier_key("Control_L").unwrap().1,
            CGEventFlags::MaskControl
        );
        assert_eq!(
            modifier_key("Super_L").unwrap().1,
            CGEventFlags::MaskCommand
        );
        assert_eq!(
            modifier_key("Alt_R").unwrap(),
            (0x3D, CGEventFlags::MaskAlternate)
        );
        assert!(modifier_key("Hyper_L").is_err());
    }
}
