//! Comprehensive native hotkey and bind manager.
//!
//! Handles:
//! - Standard Win32 `RegisterHotKey` / `UnregisterHotKey` shortcuts.
//! - Hook-driven keyboard binds with pass-through and target window scope policy.
//! - Mouse button and wheel scroll hotkeys.
//! - Conflict rejection for duplicate gestures.
//! - Playback suppression for both keyboard hooks and `WM_HOTKEY`.
//! - Autorepeat suppression and exact swallowed key-up tracking.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS,
};

use crate::error::{NativeError, NativeResult};
use crate::hotkeys::binding::{HotkeyBinding, MouseButton, WheelDirection};
use crate::hotkeys::decision::decide_keyboard_down;
use crate::hotkeys::probe::probe_availability;

/// Callback action invoked when a hotkey triggers.
pub type HotkeyAction = Arc<dyn Fn(InputSource) + Send + Sync + 'static>;

/// Condition predicate evaluating whether a scoped hotkey should fire.
pub type ScopePredicate = Arc<dyn Fn() -> bool + Send + Sync + 'static>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum InputSource {
    Physical,
    External,
    Playback,
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub enum HotkeySource {
    Both,
    #[default]
    Physical,
    Synthetic,
}

impl HotkeySource {
    fn accepts(self, source: InputSource) -> bool {
        match source {
            InputSource::Playback => false,
            InputSource::Physical => self != Self::Synthetic,
            InputSource::External => self != Self::Physical,
        }
    }
}

/// Policy configuration for a keyboard or mouse bind.
#[derive(Clone, Default)]
pub struct HotkeyPolicy {
    /// External commands may activate macros, but not application controls.
    pub filter: HotkeySource,
    /// If `true`, the initial key press passes through to the foreground application.
    /// Subsequent OS auto-repeats are swallowed.
    pub pass_through: bool,
    /// Optional scope predicate. If present and returns `false`, the hotkey passes through
    /// without firing.
    pub should_fire: Option<ScopePredicate>,
}

impl HotkeyPolicy {
    pub fn new(pass_through: bool, should_fire: Option<ScopePredicate>) -> Self {
        Self {
            filter: HotkeySource::Physical,
            pass_through,
            should_fire,
        }
    }
}

/// Registration record for a standard Win32 `RegisterHotKey` shortcut.
struct StandardHotkeyRegistration {
    binding: HotkeyBinding,
    action: HotkeyAction,
    filter: HotkeySource,
}

/// Registration record for a mouse button or wheel scroll hotkey.
struct MouseHotkeyRegistration {
    filter: HotkeySource,
    binding: HotkeyBinding,
    action: HotkeyAction,
    should_fire: Option<ScopePredicate>,
}

/// Registration record for a hook-driven keyboard bind (pass-through / scoped).
struct KeyboardBindRegistration {
    binding: HotkeyBinding,
    action: HotkeyAction,
    filter: HotkeySource,
    pass_through: bool,
    should_fire: Option<ScopePredicate>,
}

/// Manager coordinating global hotkeys, mouse binds, hook-driven binds, and injected-event suppression.
pub struct HotkeyManager {
    next_id: AtomicU32,
    standard_hotkeys: Mutex<HashMap<u32, StandardHotkeyRegistration>>,
    mouse_hotkeys: Mutex<HashMap<u32, MouseHotkeyRegistration>>,
    keyboard_binds: Mutex<HashMap<u32, KeyboardBindRegistration>>,
    // Set of IDs currently pressed down (to suppress auto-repeats).
    keyboard_down: Mutex<HashSet<(u32, InputSource)>>,
    // Set of IDs whose press was eaten (so release is eaten too).
    eaten_down: Mutex<HashSet<(u32, InputSource)>>,
    // WM_HOTKEY omits the source. Keep it across key-up until dispatch or a new press.
    injected_down: Mutex<HashMap<u32, InputSource>>,
}

impl HotkeyManager {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU32::new(100),
            standard_hotkeys: Mutex::new(HashMap::new()),
            mouse_hotkeys: Mutex::new(HashMap::new()),
            keyboard_binds: Mutex::new(HashMap::new()),
            keyboard_down: Mutex::new(HashSet::new()),
            eaten_down: Mutex::new(HashSet::new()),
            injected_down: Mutex::new(HashMap::new()),
        }
    }

    /// Allocates a unique hotkey ID.
    pub fn next_id(&self) -> u32 {
        self.next_id.fetch_add(1, Ordering::SeqCst)
    }

    /// Registers a hotkey binding using a manager-assigned identifier.
    pub fn register_hotkey(
        &self,
        hwnd: HWND,
        binding: HotkeyBinding,
        action: HotkeyAction,
        policy: Option<HotkeyPolicy>,
    ) -> NativeResult<u32> {
        self.register_hotkey_with_id(hwnd, binding, action, policy, None)
    }

    /// Registers a hotkey binding, preserving a caller-provided identifier when supplied.
    /// This keeps N-API callbacks and unregister calls in the same identifier namespace as
    /// the TypeScript application while retaining manager-assigned IDs for native callers.
    pub fn register_hotkey_with_id(
        &self,
        hwnd: HWND,
        binding: HotkeyBinding,
        action: HotkeyAction,
        policy: Option<HotkeyPolicy>,
        requested_id: Option<u32>,
    ) -> NativeResult<u32> {
        if binding.is_empty() {
            return Err(NativeError::invalid_argument("Cannot register an empty hotkey binding"));
        }

        let id = requested_id.unwrap_or_else(|| self.next_id());
        if self.standard_hotkeys.lock().unwrap().contains_key(&id)
            || self.mouse_hotkeys.lock().unwrap().contains_key(&id)
            || self.keyboard_binds.lock().unwrap().contains_key(&id)
        {
            return Err(NativeError::hotkey_conflict(format!(
                "Hotkey identifier {id} is already registered."
            )));
        }

        let filter = policy.as_ref().map(|p| p.filter).unwrap_or_default();

        // 1. Mouse or wheel binding
        if binding.is_mouse() {
            let mut mouse_guard = self.mouse_hotkeys.lock().unwrap();
            for existing in mouse_guard.values() {
                if existing.binding.same_gesture(&binding) {
                    return Err(NativeError::hotkey_conflict(format!(
                        "Shortcut {binding} is already in use."
                    )));
                }
            }

            mouse_guard.insert(
                id,
                MouseHotkeyRegistration {
                    filter,
                    binding,
                    action,
                    should_fire: policy.and_then(|p| p.should_fire),
                },
            );
            return Ok(id);
        }

        // 2. Hook-driven keyboard binding (Pass-through or Scoped to target window)
        // Standard Win32 RegisterHotKey swallows the key down globally; pass-through / scope
        // cannot be implemented via RegisterHotKey, so we drive them via WH_KEYBOARD_LL.
        let policy_ref = policy.as_ref();
        let is_hook_driven = policy_ref.map_or(false, |p| p.pass_through || p.should_fire.is_some());

        if is_hook_driven {
            let mut kbd_guard = self.keyboard_binds.lock().unwrap();
            for existing in kbd_guard.values() {
                if existing.binding.same_gesture(&binding) {
                    return Err(NativeError::hotkey_conflict(format!(
                        "Shortcut {binding} is already in use."
                    )));
                }
            }

            let pass_through = policy_ref.map_or(false, |p| p.pass_through);
            let should_fire = policy.and_then(|p| p.should_fire);

            kbd_guard.insert(
                id,
                KeyboardBindRegistration {
                    binding,
                    action,
                    filter,
                    pass_through,
                    should_fire,
                },
            );
            return Ok(id);
        }

        // 3. Standard global RegisterHotKey
        {
            let mut std_guard = self.standard_hotkeys.lock().unwrap();
            for existing in std_guard.values() {
                if existing.binding.same_gesture(&binding) {
                    return Err(NativeError::hotkey_conflict(format!(
                        "Shortcut {binding} is already in use."
                    )));
                }
            }

            let mod_flags = HOT_KEY_MODIFIERS(binding.modifier_flags());
            let reg_res = unsafe { RegisterHotKey(hwnd, id as i32, mod_flags, binding.virtual_key) };

            if let Err(e) = reg_res {
                return Err(NativeError::hotkey_conflict(format!(
                    "Could not register {binding} (Win32 error: {e})"
                )));
            }

            std_guard.insert(id, StandardHotkeyRegistration { binding, action, filter });
        }

        Ok(id)
    }

    /// Unregisters a previously registered hotkey ID across all registries.
    pub fn unregister_hotkey(&self, hwnd: HWND, id: u32) {
        // Remove from mouse hotkeys
        let removed_mouse = {
            let mut guard = self.mouse_hotkeys.lock().unwrap();
            guard.remove(&id).is_some()
        };

        // Remove from hook-driven keyboard binds
        let removed_kbd_bind = {
            let mut guard = self.keyboard_binds.lock().unwrap();
            let mut down_guard = self.keyboard_down.lock().unwrap();
            let mut eaten_guard = self.eaten_down.lock().unwrap();
            down_guard.retain(|&(bind, _)| bind != id);
            eaten_guard.retain(|&(bind, _)| bind != id);
            guard.remove(&id).is_some()
        };

        // Remove from standard RegisterHotKey
        let removed_standard = {
            let mut guard = self.standard_hotkeys.lock().unwrap();
            guard.remove(&id).is_some()
        };

        if removed_standard && !removed_mouse && !removed_kbd_bind {
            unsafe {
                let _ = UnregisterHotKey(hwnd, id as i32);
            }
        }
    }

    /// Probes availability for a list of candidate bindings.
    pub fn probe_availability(&self, hwnd: HWND, bindings: &[HotkeyBinding]) -> Vec<bool> {
        let owned = self.all_registered_bindings();
        probe_availability(hwnd, bindings, &owned)
    }

    /// Collects all currently registered gestures across all registries.
    pub fn all_registered_bindings(&self) -> Vec<HotkeyBinding> {
        let mut list = Vec::new();
        {
            let guard = self.standard_hotkeys.lock().unwrap();
            list.extend(guard.values().map(|r| r.binding.clone()));
        }
        {
            let guard = self.mouse_hotkeys.lock().unwrap();
            list.extend(guard.values().map(|r| r.binding.clone()));
        }
        {
            let guard = self.keyboard_binds.lock().unwrap();
            list.extend(guard.values().map(|r| r.binding.clone()));
        }
        list
    }

    /// Handles a `WM_HOTKEY` message received by the window procedure.
    pub fn handle_wm_hotkey(&self, id: u32) -> Option<(HotkeyAction, InputSource)> {
        let guard = self.standard_hotkeys.lock().unwrap();
        let registration = guard.get(&id)?;
        let source = self.injected_down.lock().unwrap()
            .remove(&registration.binding.virtual_key)
            .unwrap_or(InputSource::Physical);
        registration.filter.accepts(source)
            .then(|| (Arc::clone(&registration.action), source))
    }

    /// Evaluates a keyboard hook event against hook-driven binds.
    ///
    /// Returns `true` if the event should be eaten (swallowed) and NOT forwarded to the OS.
    pub fn handle_keyboard_hook(&self, virtual_key: u32, is_down: bool, source: InputSource) -> bool {
        if is_down {
            let mut injected = self.injected_down.lock().unwrap();
            if source == InputSource::Physical {
                // A previous playback press may not have generated WM_HOTKEY (e.g. modifiers).
                injected.remove(&virtual_key);
            } else {
                injected.insert(virtual_key, source);
            }
        }
        if source == InputSource::Playback {
            return false;
        }

        let match_info = {
            let guard = self.keyboard_binds.lock().unwrap();
            guard.iter().find_map(|(&id, r)| {
                if r.binding.virtual_key == virtual_key
                    && r.filter.accepts(source)
                    && r.binding.modifiers_match()
                {
                    Some((
                        id,
                        Arc::clone(&r.action),
                        r.pass_through,
                        r.should_fire.as_ref().map(Arc::clone),
                    ))
                } else {
                    None
                }
            })
        };

        let (id, action, pass_through, should_fire) = match match_info {
            Some(m) => m,
            None => return false,
        };

        if !is_down {
            let mut down_guard = self.keyboard_down.lock().unwrap();
            let mut eaten_guard = self.eaten_down.lock().unwrap();
            down_guard.remove(&(id, source));
            // Key release is eaten exactly when the original key press was eaten!
            return eaten_guard.remove(&(id, source));
        }

        let fire = should_fire.map_or(true, |f| f());
        let first_press = {
            let mut down_guard = self.keyboard_down.lock().unwrap();
            down_guard.insert((id, source))
        };

        let decision = decide_keyboard_down(first_press, fire, pass_through);

        if decision.run_action {
            action(source);
        }

        if first_press {
            let mut eaten_guard = self.eaten_down.lock().unwrap();
            if decision.eat {
                eaten_guard.insert((id, source));
            } else {
                eaten_guard.remove(&(id, source));
            }
        }

        decision.eat
    }

    /// Evaluates a mouse button event against registered mouse hotkeys.
    /// Returns the action to execute if a matching hotkey is triggered.
    pub fn handle_mouse_button(&self, button: MouseButton, source: InputSource) -> Option<HotkeyAction> {
        let guard = self.mouse_hotkeys.lock().unwrap();
        for r in guard.values() {
            if r.filter.accepts(source)
                && r.binding.mouse_button == button
                && r.binding.wheel == WheelDirection::None
                && r.binding.modifiers_match()
            {
                if let Some(ref scope) = r.should_fire {
                    if !scope() {
                        continue;
                    }
                }
                return Some(Arc::clone(&r.action));
            }
        }
        None
    }

    /// Evaluates a wheel scroll event against registered wheel hotkeys.
    /// Returns the action to execute if a matching hotkey is triggered.
    pub fn handle_mouse_wheel(&self, direction: WheelDirection, source: InputSource) -> Option<HotkeyAction> {
        let guard = self.mouse_hotkeys.lock().unwrap();
        for r in guard.values() {
            if r.filter.accepts(source) && r.binding.wheel == direction && r.binding.modifiers_match() {
                if let Some(ref scope) = r.should_fire {
                    if !scope() {
                        continue;
                    }
                }
                return Some(Arc::clone(&r.action));
            }
        }
        None
    }

    /// Cleans up all hotkey registrations upon shutdown.
    pub fn shutdown(&self, hwnd: HWND) {
        {
            let mut std_guard = self.standard_hotkeys.lock().unwrap();
            for &id in std_guard.keys() {
                unsafe {
                    let _ = UnregisterHotKey(hwnd, id as i32);
                }
            }
            std_guard.clear();
        }
        {
            let mut mouse_guard = self.mouse_hotkeys.lock().unwrap();
            mouse_guard.clear();
        }
        {
            let mut kbd_guard = self.keyboard_binds.lock().unwrap();
            kbd_guard.clear();
        }
        {
            let mut down_guard = self.keyboard_down.lock().unwrap();
            down_guard.clear();
        }
        {
            let mut eaten_guard = self.eaten_down.lock().unwrap();
            eaten_guard.clear();
        }
        {
            let mut inj_guard = self.injected_down.lock().unwrap();
            inj_guard.clear();
        }
    }
}

impl Default for HotkeyManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    /// LEGACY-TEST-026 / NATIVE-INPUT-026: InputCaptureService_RegistersMouseHotkeysAndRejectsConflicts
    #[test]
    fn test_registers_mouse_hotkeys_and_rejects_conflicts() {
        let manager = HotkeyManager::new();
        let hwnd = HWND::default();

        let binding1 = HotkeyBinding::mouse(MouseButton::X2, true, false, false, false);
        let action1: HotkeyAction = Arc::new(|_| {});
        let id1 = manager
            .register_hotkey(hwnd, binding1, action1, None)
            .expect("register mouse hotkey 1");
        assert!(id1 > 0);

        // Attempt duplicate registration
        let binding2 = HotkeyBinding::mouse(MouseButton::X2, true, false, false, false);
        let action2: HotkeyAction = Arc::new(|_| {});
        let err = manager
            .register_hotkey(hwnd, binding2, action2, None)
            .expect_err("should reject conflicting mouse hotkey");
        assert_eq!(err.code, crate::error::IpcErrorCode::HotkeyConflict);

        manager.unregister_hotkey(hwnd, id1);
    }

    #[test]
    fn playback_never_matches_a_source_filter() {
        for filter in [HotkeySource::Both, HotkeySource::Physical, HotkeySource::Synthetic] {
            assert!(!filter.accepts(InputSource::Playback));
        }
    }

    #[test]
    fn synthetic_only_hook_leaves_physical_input_untouched() {
        let manager = HotkeyManager::new();
        let policy = HotkeyPolicy {
            filter: HotkeySource::Synthetic,
            pass_through: false,
            should_fire: Some(Arc::new(|| true)),
        };
        manager.register_hotkey(
            HWND::default(),
            HotkeyBinding::keyboard(0x58, false, false, false, false),
            Arc::new(|source| assert_eq!(source, InputSource::External)),
            Some(policy.clone()),
        ).unwrap();
        assert!(!manager.handle_keyboard_hook(0x58, true, InputSource::Physical));
        assert!(manager.handle_keyboard_hook(0x58, true, InputSource::External));
        assert!(!manager.handle_keyboard_hook(0x58, false, InputSource::Physical));
        assert!(manager.handle_keyboard_hook(0x58, false, InputSource::External));

        manager.register_hotkey(
            HWND::default(),
            HotkeyBinding::mouse(MouseButton::X1, false, false, false, false),
            Arc::new(|_| {}),
            Some(policy),
        ).unwrap();
        assert!(manager.handle_mouse_button(MouseButton::X1, InputSource::Physical).is_none());
        assert!(manager.handle_mouse_button(MouseButton::X1, InputSource::External).is_some());
        assert!(manager.handle_mouse_button(MouseButton::X1, InputSource::Playback).is_none());
    }

    #[test]
    fn standard_hotkeys_allow_external_macros_but_never_playback() {
        let manager = HotkeyManager::new();
        let vk = 0x58;
        // Simulate the registration without reserving X on the user's desktop.
        manager.standard_hotkeys.lock().unwrap().insert(1, StandardHotkeyRegistration {
            binding: HotkeyBinding::keyboard(vk, false, false, false, false),
            action: Arc::new(|_| {}),
            filter: HotkeySource::Both,
        });
        let press = |source| {
            assert!(!manager.handle_keyboard_hook(vk, true, source));
            assert!(!manager.handle_keyboard_hook(vk, false, source));
        };
        press(InputSource::Playback);
        assert!(manager.handle_wm_hotkey(1).is_none());
        for source in [InputSource::External, InputSource::Physical] {
            press(InputSource::Playback); // No WM_HOTKEY for this press.
            press(source);
            assert!(manager.handle_wm_hotkey(1).is_some());
        }
        let set_filter = |filter| {
            manager.standard_hotkeys.lock().unwrap().get_mut(&1).unwrap().filter = filter;
        };
        set_filter(HotkeySource::Synthetic);
        press(InputSource::Physical);
        assert!(manager.handle_wm_hotkey(1).is_none());
        press(InputSource::External);
        assert!(manager.handle_wm_hotkey(1).is_some());
        set_filter(HotkeySource::Physical);
        press(InputSource::External);
        assert!(manager.handle_wm_hotkey(1).is_none());
        press(InputSource::Physical);
        assert!(manager.handle_wm_hotkey(1).is_some());
    }

    #[test]
    fn external_hook_press_respects_scope_repeats_and_playback_release() {
        let manager = HotkeyManager::new();
        let count = Arc::new(AtomicU32::new(0));
        let calls = Arc::clone(&count);
        let active = Arc::new(AtomicBool::new(false));
        let scope = Arc::clone(&active);
        manager.register_hotkey(
            HWND::default(),
            HotkeyBinding::keyboard(0x58, false, false, false, false),
            Arc::new(move |_| { calls.fetch_add(1, Ordering::SeqCst); }),
            Some(HotkeyPolicy {
                filter: HotkeySource::Both,
                pass_through: true,
                should_fire: Some(Arc::new(move || scope.load(Ordering::SeqCst))),
            }),
        ).unwrap();
        let external = |down| manager.handle_keyboard_hook(0x58, down, InputSource::External);
        assert!(!external(true));
        assert!(!external(false));
        assert_eq!(count.load(Ordering::SeqCst), 0);
        active.store(true, Ordering::SeqCst);
        assert!(!external(true));
        assert!(!manager.handle_keyboard_hook(0x58, true, InputSource::Playback));
        assert!(!manager.handle_keyboard_hook(0x58, false, InputSource::Playback));
        assert!(external(true)); // Still held, swallow the repeat.
        assert!(!external(false));
        assert_eq!(count.load(Ordering::SeqCst), 1);
        assert!(!external(true));
        assert!(!external(false));
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn test_hook_driven_keyboard_bind_lifecycle() {
        let manager = HotkeyManager::new();
        let hwnd = HWND::default();
        let triggered = Arc::new(AtomicBool::new(false));
        let triggered_clone = Arc::clone(&triggered);

        let binding = HotkeyBinding::keyboard(0x5A, false, false, false, false); // 'Z'
        let action: HotkeyAction = Arc::new(move |_| {
            triggered_clone.store(true, Ordering::SeqCst);
        });

        // Pass-through = false (eats press and release), scoped predicate enables hook-driven bind
        let policy = HotkeyPolicy::new(false, Some(Arc::new(|| true)));
        let id = manager
            .register_hotkey(hwnd, binding, action, Some(policy))
            .expect("register kbd bind");

        // Simulate initial press
        let eat_press = manager.handle_keyboard_hook(0x5A, true, InputSource::Physical);
        assert!(eat_press);
        assert!(triggered.load(Ordering::SeqCst));

        // Simulate auto-repeat
        let eat_repeat = manager.handle_keyboard_hook(0x5A, true, InputSource::Physical);
        assert!(eat_repeat);

        // Simulate release: must be eaten because press was eaten
        let eat_release = manager.handle_keyboard_hook(0x5A, false, InputSource::Physical);
        assert!(eat_release);

        // Subsequent release: not eaten
        let eat_release2 = manager.handle_keyboard_hook(0x5A, false, InputSource::Physical);
        assert!(!eat_release2);

        manager.unregister_hotkey(hwnd, id);
    }
}
