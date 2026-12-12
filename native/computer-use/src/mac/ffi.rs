//! Accessibility (HIServices) declarations that the objc2 crates do not bind.

use std::ffi::c_void;

use objc2_core_foundation::{CFString, CFType};

pub type AXError = i32;
pub const AX_SUCCESS: AXError = 0;
pub const AX_ERROR_API_DISABLED: AXError = -25211;

pub const AX_VALUE_CG_POINT: u32 = 1;
pub const AX_VALUE_CG_SIZE: u32 = 2;
pub const AX_VALUE_AX_ERROR: u32 = 5;

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    pub static kAXTrustedCheckOptionPrompt: &'static CFString;

    pub fn AXIsProcessTrusted() -> u8;
    /// `options` is a CFDictionary or null.
    pub fn AXIsProcessTrustedWithOptions(options: *const c_void) -> u8;
    pub fn AXUIElementCreateApplication(pid: i32) -> *mut CFType;
    pub fn AXUIElementCreateSystemWide() -> *mut CFType;
    pub fn AXUIElementGetTypeID() -> usize;
    pub fn AXUIElementCopyAttributeValue(
        element: &CFType,
        attribute: &CFString,
        value: *mut *mut CFType,
    ) -> AXError;
    /// `attributes` is a CFArray of CFStrings; `values` receives a CFArray.
    pub fn AXUIElementCopyMultipleAttributeValues(
        element: &CFType,
        attributes: *const c_void,
        options: u32,
        values: *mut *mut c_void,
    ) -> AXError;
    pub fn AXUIElementSetAttributeValue(
        element: &CFType,
        attribute: &CFString,
        value: &CFType,
    ) -> AXError;
    pub fn AXUIElementIsAttributeSettable(
        element: &CFType,
        attribute: &CFString,
        settable: *mut u8,
    ) -> AXError;
    pub fn AXUIElementPerformAction(element: &CFType, action: &CFString) -> AXError;
    /// `names` receives a CFArray of CFStrings.
    pub fn AXUIElementCopyActionNames(element: &CFType, names: *mut *mut c_void) -> AXError;
    pub fn AXUIElementSetMessagingTimeout(element: &CFType, timeout_seconds: f32) -> AXError;
    pub fn AXValueGetTypeID() -> usize;
    pub fn AXValueGetType(value: &CFType) -> u32;
    pub fn AXValueGetValue(value: &CFType, value_type: u32, value_ptr: *mut c_void) -> u8;
    /// Private but long-standing HIServices call that window managers use to map an
    /// accessibility window to its CGWindowID.
    pub fn _AXUIElementGetWindow(element: &CFType, window_id: *mut u32) -> AXError;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    pub fn CFGetTypeID(cf: &CFType) -> usize;
}
