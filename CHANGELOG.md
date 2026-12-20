# Changelog

All notable changes to Macro Recorder are documented here using
[Keep a Changelog](https://keepachangelog.com/).

## [1.1.0] - 2026-12-20

### Added

- Each macro now has a **Playback → Hotkey source** setting. Choose physical input, synthetic input from external automation tools and AI agents, or both. New and existing macros accept both by default.
- The bind map now supports 60% and 75% keyboard layouts.

### Fixed

- External key presses now trigger global, pass-through and window-scoped macro shortcuts. Macro Recorder filters its own playback to prevent recursive triggers.
- Switching macros preserves unsaved editor drafts.
- The uninstaller preserves user files.

## [1.0.0] - 2026-11-05

First public release.

### Added

- Keyboard, mouse and gamepad recording, an editable timeline and concurrent native playback.
- Global shortcuts, pixel triggers, condition waits, background-window input and an emergency stop.
- Virtual Xbox 360 and DualShock 4 playback through ViGEmBus, with optional HidHide support.
- Import from AutoHotkey, AutoIt, TinyTask, Razer Synapse, Jitbit and AMC; export to AutoHotkey v2 and `.mrmacro`.
- Library folders and backups, timing diagnostics and run history.
- English and Russian interfaces, light and dark themes, overlays and a bind map.
- Portable build and installer, with checksums.

[1.1.0]: https://github.com/smilekritik/MacroRecorder/releases/tag/v1.1.0
[1.0.0]: https://github.com/smilekritik/MacroRecorder/releases/tag/v1.0.0
