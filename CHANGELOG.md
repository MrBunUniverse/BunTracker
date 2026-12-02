# Changelog

This project is in early development. Versions below 1.0 can change anything without notice.

Version numbers follow `0.MINOR.PATCH`. A minor version adds features or changes behavior. A patch version only fixes things.

## 0.5.2 (unreleased)

Desktop only, and a slimmer build.

- Removed: the Android server module and its build settings, icons and verify step. Quest and ADB features and owoTrack phone tracker support are unchanged.
- Changed: the 3D skeleton and IMU views load their rendering code only when shown, and Three.js is in its own cached file. The main script is 22% smaller (2.87 MB to 2.24 MB).
- Changed: the server jar ships only macOS native libraries (serial, USB HID, JNA, console), 24.0 MB to 20.7 MB.
- Removed: six unused ESLint packages and duplicate .woff font files (.woff2 kept).
- Added: one Broadcast switch with three modes: Full body, Full body + Sticky note, and Sticky note only. It is in the Broadcast menu, the Quest card and VRChat OSC settings.
- Added: Sticky note only sends no tracker data to VRChat, so VRChat's own sit, stand and lie poses work. Tracker-only controls, resets, recovery notices and battery lines are switched off in that mode.
- Fixed: the sticky note and music were silently dropped when VRChat OSC trackers was switched off. The chatbox now sends on its own, without opening the OSC input port or OSCQuery.

## 0.5.1 (unreleased)

Fixes, drift learning updates, and removal of voice dictation.

- Removed: Groq voice dictation (voice tab, API key, mic picker, dictation hook, and macOS microphone/speech permissions). Chatbox, Apple Music, and BPM are unchanged.
- Fixed: firmware update check now runs natively and works (it was blocked before).
- Fixed: GitHub links now open, and the link allowlist is hardened against backslash and userinfo tricks.
- Fixed: dongle Restart only touches this checkout's bridge and reports success only once the bridge answers and stays up.
- Fixed: telemetry toggle now starts and stops server recording, persists across restarts, shows the real state on its badge, and opens the real telemetry folder from its folder button.
- Fixed: save dialog cancel is handled cleanly.
- Fixed: bridge stats are no longer readable by any website (CORS is limited to app origins).
- Fixed: poison-tolerant window state locks.
- Fixed: Japanese locale now falls back to English cleanly.
- Fixed: firmware page crash when a release lacked a board asset.
- Changed: adaptive drift learning is on by default again (a one-time migration turns it on for existing configs; a later manual opt-out is kept).
- Changed: drift learning validates evidence before applying, compares against torso consensus with the headset as anchor so slow head turns are not learned as drift, rejects rates beyond ±20°/min, avoids adding offset from time offline, and starts unmeasured IMUs at 0.
- Upstream: UDP trackers resume from `TIMED_OUT` on rotation or acceleration (adapted from SlimeVR #1923), while reconnecting trackers still go through the recovery check and sleeping trackers no longer flap.

Known limits: Linux Tauri builds now need OpenSSL dev packages (native HTTPS for the firmware check). Some native features remain disabled in the Tauri shell, including Quest streaming and audio, and the tray; the app reports each one as unavailable. See `docs/fork/CUSTOM.md`.

## 0.5.0 (2026-11-24)

Mr Bun rebrand, art, sounds, licensing, and release auto-start.

- Rebranded the app, server, launcher, locales, and identifiers to Bun Tracker, with retryable data migration from legacy app data.
- Replaced SlimeVR mascot art, icons, and AutoBone mannequin with Mr Bun poses, loaders, app icon, and paw logo.
- Added an original synthesised Bun Tracker sound set.
- Added the in-app license screen, `NOTICE`, font licenses, bundled third-party dependency notices, and JVM runtime notices.
- Release app now auto-starts the tracking server and dongle bridge.
- Dongle serial link defaults to 460800 baud and adds a Restart button to reconnect trackers.
- Drift compensation now includes existing body trackers when enabled, and lying yaw reset works with VRChat OSC head.
- Removed hard-coded home IP defaults and kept tracker card rim light in performance mode.

## 0.4.0 (2026-11-22)

Desktop app moved to Tauri, reorganized repository, and added performance mode.

- The desktop app now runs in a Tauri shell. The Electron host is retired.
- The app now lives in `gui/app`, `gui/shared` and `gui/tauri`, with one pnpm workspace at the repo root.
- `solarxr-protocol/` is now the only protocol source.
- Added the ESP32 USB dongle, its bridge, Wi-Fi flash mode, OTA tracker tools, and live baud switching.
- The Dongle popup's Start button now finds a Python with pyserial the same way the launcher does.
- Added a performance mode toggle to reduce animations, effects, and live updates.
- Reworked the Bun Tracker top-nav shell, responsive tracker cards, 3D skeleton auto-framing, and Quest controls popup.
- Added posture-aware resets, lying yaw reset, drift compensation settings, and User Agreement page (removing upstream reporting).
- Hardened the server WebSocket API boundary and added fork docs with a single `pnpm verify` command.

Known limits: some native features are disabled in the Tauri shell, including Quest streaming and audio, and the tray. The app reports each one as unavailable. See `docs/fork/CUSTOM.md`.

## 0.3.0 (2026-10-04)

Tracker reliability and new tests.

- Added drift compensation, so trackers stay aligned over longer sessions.
- Added a pose stability estimate for each tracker.
- Added recovery states, so a tracker that drops out can rejoin more smoothly.
- Added a UDP connection registry.
- Updated the desktop interface and Quest diagnostics.
- Added server and app tests.
- Moved developer docs into `docs/dev/` and the launch scripts into `scripts/`.
- The protocol submodule now points to `SJ-SolarXR-Protocol`.

Known limits: only tested on macOS, and there are no installers.

## 0.2.0 (2026-09-17)

Redesigned desktop interface.

- New navy, gray and amber theme.
- New top bar, tabs and floating navigation.
- Reworked tracker cards, diagnostics, setup, settings and broadcast controls.
- Routes, tracker behavior and saved settings are unchanged.

## 0.1.1 (2026-09-17)

- Added the Apache 2.0 license file.

## 0.1.0 (2026-09-17)

- Snapshot of the project before the interface redesign.
