// Prevents an extra console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, LogicalPosition, Manager, State, TitleBarStyle, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

// Injected before the page loads. Provides window.electronAPI, the same surface Electron's preload exposes.
const SHIM: &str = include_str!("../shim/electron-shim.js");

mod bridge_python;
mod github;
mod migration;
mod server_process;
mod streamcast;

// Serializes read-modify-write cycles on the JSON store files.
struct StoreLock(Mutex<()>);

// ---- window ----

#[tauri::command]
fn window_action(window: WebviewWindow, action: String) -> Result<(), String> {
    let result = match action.as_str() {
        "close" => window.close(),
        "hide" => window.hide(),
        "minimize" => window.minimize(),
        "toggle-maximize" => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
        _ => return Err(format!("unknown window action: {action}")),
    };
    result.map_err(|e| e.to_string())
}

#[tauri::command]
fn start_dragging(window: WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn os_type() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "unknown"
    }
}

// ---- external processes ----

// Polls the child until it exits. A child still running at the timeout is killed and None is returned.
fn wait_bounded(child: &mut std::process::Child, timeout: std::time::Duration) -> Option<std::process::ExitStatus> {
    const POLL: std::time::Duration = std::time::Duration::from_millis(100);
    let deadline = std::time::Instant::now() + timeout;
    while std::time::Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) => std::thread::sleep(POLL),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    None
}

// ---- Apple Music (replaces Electron's GET_APPLE_MUSIC; the shim parses the output) ----

const MUSIC_SCRIPT: &str = r#"if application "Music" is running then
tell application "Music"
set pState to (player state as string)
if pState is not "stopped" then
set trk to name of current track
set art to artist of current track
set alb to album of current track
set pos to (player position as integer)
set dur to (duration of current track as integer)
return pState & "||" & trk & "||" & art & "||" & alb & "||" & pos & "||" & dur
else
return "STOPPED"
end if
end tell
else
return "NOT_RUNNING"
end if"#;

#[tauri::command]
async fn apple_music() -> String {
    tauri::async_runtime::spawn_blocking(|| {
        use std::io::Read;
        use std::process::{Command, Stdio};
        let Ok(mut child) = Command::new("/usr/bin/osascript")
            .args(["-e", MUSIC_SCRIPT])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        else {
            return String::new();
        };
        // Bound the call to 3s, like Electron, so a hung Music/osascript can't pile up.
        if wait_bounded(&mut child, std::time::Duration::from_secs(3)).is_none() {
            return String::new();
        }
        let mut out = String::new();
        if let Some(mut s) = child.stdout.take() {
            let _ = s.read_to_string(&mut out);
        }
        out.trim().to_string()
    })
    .await
    .unwrap_or_default()
}

// ---- server restart (the top bar's red button) ----

#[tauri::command]
async fn restart_server(app: AppHandle) -> Result<(), String> {
    let log = app.path().app_log_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = server_process::main_checkout()?;
        server_process::start_server(&root, &log, true).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- ESP32 dongle bridge (the Dongle popup's Start button) ----

const RELATIVE_BRIDGE: &str = "tools/esp32-dongle/bridge.py";
const BRIDGE_PGREP_NEEDLE: &str = "esp32-dongle/bridge.py";
const BRIDGE_STATS_PORT: u16 = 6970;

enum BridgeStart {
    Started(String),
    AlreadyRunning,
    NotPluggedIn,
}

fn contains_arg_token(command: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    let mut start = 0;
    while let Some(offset) = command[start..].find(needle) {
        let idx = start + offset;
        let end = idx + needle.len();
        let before_ok = idx == 0 || command[..idx].ends_with(char::is_whitespace);
        let after_ok = end == command.len() || command[end..].starts_with(char::is_whitespace);
        if before_ok && after_ok {
            return true;
        }
        start = idx + 1;
    }
    false
}

fn same_directory(cwd: &str, root: &Path) -> bool {
    if cwd.is_empty() {
        return false;
    }
    Path::new(cwd) == root
        || Path::new(cwd)
            .canonicalize()
            .ok()
            .zip(root.canonicalize().ok())
            .is_some_and(|(cwd, root)| cwd == root)
}

fn matches_bridge_command(command: &str, cwd: &str, root: &Path) -> bool {
    let bridge = root.join(RELATIVE_BRIDGE);
    if contains_arg_token(command, &bridge.to_string_lossy()) {
        return true;
    }
    if let Ok(canon_root) = root.canonicalize() {
        let canon_bridge = canon_root.join(RELATIVE_BRIDGE);
        if canon_bridge != bridge && contains_arg_token(command, &canon_bridge.to_string_lossy()) {
            return true;
        }
    }
    if same_directory(cwd, root) {
        let dot_relative = format!("./{RELATIVE_BRIDGE}");
        return contains_arg_token(command, RELATIVE_BRIDGE)
            || contains_arg_token(command, &dot_relative);
    }
    false
}

fn process_cwd(pid: u32) -> Option<String> {
    let out = std::process::Command::new("/usr/sbin/lsof")
        .args(["-a", "-p", &pid.to_string(), "-d", "cwd", "-Fn"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8(out.stdout).ok()?;
    text.lines()
        .find_map(|line| line.strip_prefix('n'))
        .map(String::from)
}

fn bridge_pids(root: &Path) -> Result<Vec<u32>, String> {
    use std::process::Command;

    let candidates = Command::new("/usr/bin/pgrep")
        .args(["-f", BRIDGE_PGREP_NEEDLE])
        .output()
        .map_err(|e| e.to_string())?;
    if candidates.status.code() == Some(1) {
        return Ok(Vec::new());
    }
    if !candidates.status.success() {
        return Err("Could not enumerate dongle bridge processes.".into());
    }
    let self_pid = std::process::id();
    let stdout = String::from_utf8(candidates.stdout).map_err(|e| e.to_string())?;
    let mut matched = Vec::new();
    for line in stdout.lines() {
        let Ok(pid) = line.trim().parse::<u32>() else {
            continue;
        };
        if pid == self_pid {
            continue;
        }
        let Ok(ps) = Command::new("/bin/ps")
            .args(["-ww", "-p", &pid.to_string(), "-o", "command="])
            .output()
        else {
            continue;
        };
        if !ps.status.success() {
            continue;
        }
        let Ok(cmd) = String::from_utf8(ps.stdout) else {
            continue;
        };
        let cwd = process_cwd(pid).unwrap_or_default();
        if matches_bridge_command(&cmd, &cwd, root) {
            matched.push(pid);
        }
    }
    Ok(matched)
}

fn probe_bridge_stats(addr: std::net::SocketAddr, timeout: std::time::Duration) -> bool {
    use std::io::{Read, Write};
    use std::net::TcpStream;

    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    if stream
        .write_all(b"GET / HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut buf = [0u8; 64];
    let Ok(n) = stream.read(&mut buf) else {
        return false;
    };
    let head = String::from_utf8_lossy(&buf[..n]);
    let status_line = head.lines().next().unwrap_or("");
    status_line.starts_with("HTTP/") && status_line.contains(" 200")
}

fn wait_for_bridge_ready_with<FExit, FProbe, FSleep>(
    addr: std::net::SocketAddr,
    timeout: std::time::Duration,
    poll: std::time::Duration,
    mut check_exited: FExit,
    mut probe: FProbe,
    mut sleep: FSleep,
) -> Result<(), String>
where
    FExit: FnMut() -> Option<String>,
    FProbe: FnMut() -> bool,
    FSleep: FnMut(std::time::Duration),
{
    let deadline = std::time::Instant::now() + timeout;
    while std::time::Instant::now() < deadline {
        if let Some(status) = check_exited() {
            return Err(format!(
                "Dongle bridge exited before becoming ready ({status}). Check bridge.log."
            ));
        }
        if probe() {
            // Confirm the newly spawned child is still alive after one more poll interval,
            // so a pre-existing listener on the stats port can't mask a child that died on bind.
            if let Some(status) = check_exited() {
                return Err(format!(
                    "Dongle bridge exited before becoming ready ({status}). Check bridge.log."
                ));
            }
            sleep(poll);
            if let Some(status) = check_exited() {
                return Err(format!(
                    "Dongle bridge exited before becoming ready ({status}). Check bridge.log."
                ));
            }
            return Ok(());
        }
        sleep(poll);
    }
    Err(format!(
        "Dongle bridge did not respond on http://{addr} within {}s. Check bridge.log.",
        timeout.as_secs()
    ))
}

fn wait_for_bridge_ready(
    child: &mut std::process::Child,
    addr: std::net::SocketAddr,
    timeout: std::time::Duration,
) -> Result<(), String> {
    use std::time::Duration;

    const POLL: Duration = Duration::from_millis(100);
    const PROBE_TIMEOUT: Duration = Duration::from_millis(250);
    wait_for_bridge_ready_with(
        addr,
        timeout,
        POLL,
        || child.try_wait().ok().flatten().map(|s| s.to_string()),
        || probe_bridge_stats(addr, PROBE_TIMEOUT),
        std::thread::sleep,
    )
}

fn spawn_dongle_bridge(log: &Path) -> Result<BridgeStart, String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let root = server_process::main_checkout()?;
    let bridge = root.join(RELATIVE_BRIDGE);
    if !bridge.is_file() {
        return Err(format!("No bridge at {}", bridge.display()));
    }
    if !bridge_pids(&root)?.is_empty() {
        return Ok(BridgeStart::AlreadyRunning);
    }
    // The ESP32's USB serial chip shows up as cu.usbserial* (CH340, Apple driver), cu.wchusbserial* (WCH driver) or cu.usbmodem*.
    let mut ports: Vec<String> = fs::read_dir("/dev")
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.starts_with("cu.usbserial") || n.starts_with("cu.usbmodem") || n.starts_with("cu.wchusbserial"))
        .map(|n| format!("/dev/{n}"))
        .collect();
    ports.sort();
    let Some(port) = ports.into_iter().next() else {
        return Ok(BridgeStart::NotPluggedIn);
    };
    let python = bridge_python::find()?;

    fs::create_dir_all(log).map_err(|e| e.to_string())?;
    let out = fs::File::create(log.join("bridge.log")).map_err(|e| e.to_string())?;
    let err = out.try_clone().map_err(|e| e.to_string())?;
    let mut child = Command::new(python)
        .arg("-u")
        .arg(&bridge)
        .args(["--port", &port])
        .current_dir(&root)
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err)
        // Own process group, so quitting the app leaves the bridge running.
        .process_group(0)
        .spawn()
        .map_err(|e| format!("Couldn't start the bridge: {e}"))?;

    let stats_addr: std::net::SocketAddr = ([127, 0, 0, 1], BRIDGE_STATS_PORT).into();
    let ready = wait_for_bridge_ready(&mut child, stats_addr, std::time::Duration::from_secs(5));
    // Reap the child if it exits while this app is still running, so it doesn't sit as a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    ready?;
    Ok(BridgeStart::Started(port))
}

fn pid_alive(pid: u32) -> bool {
    let Ok(out) = std::process::Command::new("/bin/ps")
        .args(["-p", &pid.to_string(), "-o", "stat="])
        .output()
    else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    let stat = String::from_utf8_lossy(&out.stdout);
    let stat = stat.trim();
    !stat.is_empty() && !stat.starts_with('Z')
}

/// Sends SIGTERM to `pids`, waits up to `timeout` for them to exit, then falls back to SIGKILL.
fn stop_pids(pids: &[u32], timeout: std::time::Duration) -> Result<(), String> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    if pids.is_empty() {
        return Ok(());
    }
    for &pid in pids {
        let _ = Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    const POLL: Duration = Duration::from_millis(50);
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if pids.iter().all(|&pid| !pid_alive(pid)) {
            return Ok(());
        }
        std::thread::sleep(POLL);
    }
    for &pid in pids {
        if pid_alive(pid) {
            let _ = Command::new("/bin/kill")
                .args(["-KILL", &pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    let kill_deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < kill_deadline {
        if pids.iter().all(|&pid| !pid_alive(pid)) {
            return Ok(());
        }
        std::thread::sleep(POLL);
    }
    let stuck: Vec<String> = pids
        .iter()
        .filter(|&&pid| pid_alive(pid))
        .map(|pid| pid.to_string())
        .collect();
    if stuck.is_empty() {
        Ok(())
    } else {
        Err(format!("Bridge process {} did not exit.", stuck.join(", ")))
    }
}

fn restart_dongle_bridge_impl(log: &Path) -> Result<BridgeStart, String> {
    let root = server_process::main_checkout()?;
    let pids = bridge_pids(&root)?;
    stop_pids(&pids, std::time::Duration::from_secs(3))?;
    spawn_dongle_bridge(log)
}

/// Starts tools/esp32-dongle/bridge.py on the plugged-in dongle and returns its serial port.
#[tauri::command]
async fn start_dongle_bridge(app: AppHandle) -> Result<String, String> {
    let log = app.path().app_log_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || match spawn_dongle_bridge(&log)? {
        BridgeStart::Started(port) => Ok(port),
        BridgeStart::AlreadyRunning => Err("The bridge is already running.".into()),
        BridgeStart::NotPluggedIn => Err("Dongle not plugged in.".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stops any running tools/esp32-dongle/bridge.py processes, waits for exit, and starts the bridge again.
#[tauri::command]
async fn restart_dongle_bridge(app: AppHandle) -> Result<String, String> {
    let log = app.path().app_log_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || match restart_dongle_bridge_impl(&log)? {
        BridgeStart::Started(port) => Ok(port),
        BridgeStart::AlreadyRunning => Err("The bridge is already running.".into()),
        BridgeStart::NotPluggedIn => Err("Dongle not plugged in.".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(not(debug_assertions))]
fn start_release_services(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let log = match app.path().app_log_dir() {
            Ok(dir) => dir,
            Err(e) => {
                eprintln!("Couldn't resolve log dir: {e}");
                return;
            }
        };
        let server_result = server_process::main_checkout()
            .and_then(|root| server_process::start_server(&root, &log, false));
        if let Err(err) = server_result {
            let _ = fs::create_dir_all(&log)
                .and_then(|_| fs::write(log.join("server.log"), format!("{err}\n")));
            app.dialog()
                .message(&err)
                .title("Bun Tracker")
                .kind(tauri_plugin_dialog::MessageDialogKind::Error)
                .show(|_| {});
        }
        if let Err(err) = spawn_dongle_bridge(&log) {
            eprintln!("Dongle bridge startup skipped: {err}");
        }
    });
}

// ---- storage (replaces Electron's settings and cache stores) ----

fn store_path(app: &AppHandle, kind: &str) -> Result<PathBuf, String> {
    if kind != "settings" && kind != "cache" {
        return Err(format!("unknown store: {kind}"));
    }
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{kind}.json")))
}

fn read_store(path: &Path) -> Map<String, Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_store(path: &Path, map: &Map<String, Value>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // Write to a temp file and rename, so a crash mid-write can't corrupt the store.
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
fn storage_get(
    app: AppHandle,
    lock: State<'_, StoreLock>,
    kind: String,
    key: String,
) -> Result<Option<Value>, String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = store_path(&app, &kind)?;
    Ok(read_store(&path).get(&key).cloned())
}

#[tauri::command]
fn storage_set(
    app: AppHandle,
    lock: State<'_, StoreLock>,
    kind: String,
    key: String,
    value: Value,
) -> Result<(), String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = store_path(&app, &kind)?;
    let mut map = read_store(&path);
    map.insert(key, value);
    write_store(&path, &map)
}

#[tauri::command]
fn storage_delete(
    app: AppHandle,
    lock: State<'_, StoreLock>,
    kind: String,
    key: String,
) -> Result<bool, String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = store_path(&app, &kind)?;
    let mut map = read_store(&path);
    let removed = map.remove(&key).is_some();
    write_store(&path, &map)?;
    Ok(removed)
}

// ---- folders, files, and URLs ----

fn folder_for(app: &AppHandle, kind: &str) -> Result<PathBuf, String> {
    match kind {
        "config" => app.path().app_config_dir().map_err(|e| e.to_string()),
        "logs" => app.path().app_log_dir().map_err(|e| e.to_string()),
        "exe" => {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            exe.parent()
                .map(Path::to_path_buf)
                .ok_or_else(|| "executable has no parent folder".to_string())
        }
        _ => Err(format!("unknown folder: {kind}")),
    }
}

#[tauri::command]
fn get_folder(app: AppHandle, kind: String) -> Result<String, String> {
    folder_for(&app, &kind).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_folder(app: AppHandle, kind: String) -> Result<(), String> {
    if kind != "config" && kind != "logs" {
        return Err(format!("folder not allowed: {kind}"));
    }
    let dir = folder_for(&app, &kind)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

fn resolve_allowed_open_path(requested: &Path, allowed_roots: &[PathBuf]) -> Result<PathBuf, String> {
    if requested.as_os_str().is_empty()
        || requested
            .components()
            .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(format!("path not allowed: {}", requested.display()));
    }
    let canon_requested =
        fs::canonicalize(requested).map_err(|_| format!("path not allowed: {}", requested.display()))?;
    let allowed = allowed_roots.iter().any(|root| {
        fs::canonicalize(root)
            .ok()
            .is_some_and(|canon_root| canon_requested.starts_with(&canon_root))
    });
    if !allowed {
        return Err(format!("path not allowed: {}", requested.display()));
    }
    Ok(canon_requested)
}

// Only paths inside the config, logs, app data, or server telemetry directories.
#[tauri::command]
fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    let mut allowed_roots = vec![folder_for(&app, "config")?, folder_for(&app, "logs")?];
    if let Ok(data_dir) = app.path().app_data_dir() {
        allowed_roots.push(data_dir);
    }
    if let Ok(root) = server_process::main_checkout() {
        allowed_roots.push(root.join("logs").join("telemetry"));
    }
    let resolved = resolve_allowed_open_path(Path::new(&path), &allowed_roots)?;
    app.opener()
        .open_path(resolved.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

// Explicit allowlist of URLs the GUI is allowed to open in the system browser/handler.
fn is_allowed_url(raw: &str) -> bool {
    if github::has_forbidden_url_chars(raw) {
        return false;
    }
    if raw.starts_with("steam://")
        || raw == "ms-settings:network"
        || raw == "https://discord.com/users/390812634481688576"
    {
        return true;
    }
    let Ok(parsed) = url::Url::parse(raw) else {
        return false;
    };
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    host == "slimevr.dev"
        || host
            .strip_suffix(".slimevr.dev")
            .is_some_and(|sub| !sub.is_empty() && !sub.ends_with('.'))
        || host == "github.com"
}

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !is_allowed_url(&url) {
        return Err(format!("URL not allowed: {url}"));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn i18n_override(app: AppHandle) -> Result<Option<String>, String> {
    let file = folder_for(&app, "config")?.join("override.ftl");
    if !file.exists() {
        return Ok(None);
    }
    fs::read_to_string(file).map(Some).map_err(|e| e.to_string())
}

// ---- native dialogs (Electron's dialog.showOpenDialog / showSaveDialog) ----

fn filters_from(options: &Value) -> Vec<(String, Vec<String>)> {
    options["filters"]
        .as_array()
        .map(|filters| {
            filters
                .iter()
                .map(|f| {
                    let name = f["name"].as_str().unwrap_or("Files").to_string();
                    let exts = f["extensions"]
                        .as_array()
                        .map(|list| list.iter().filter_map(|e| e.as_str().map(String::from)).collect())
                        .unwrap_or_default();
                    (name, exts)
                })
                .collect()
        })
        .unwrap_or_default()
}

#[tauri::command]
async fn open_dialog(app: AppHandle, options: Value) -> Result<Value, String> {
    let properties: Vec<&str> = options["properties"]
        .as_array()
        .map(|list| list.iter().filter_map(|p| p.as_str()).collect())
        .unwrap_or_default();
    let want_folder = properties.contains(&"openDirectory");
    let want_many = properties.contains(&"multiSelections");

    let mut dialog = app.dialog().file();
    for (name, exts) in filters_from(&options) {
        let exts: Vec<&str> = exts.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(name, &exts);
    }
    if let Some(default) = options["defaultPath"].as_str() {
        dialog = dialog.set_directory(default);
    }

    let to_path = |p: tauri_plugin_dialog::FilePath| p.into_path().ok().map(|pb| pb.to_string_lossy().into_owned());

    if want_folder {
        let picked = dialog.blocking_pick_folder().and_then(to_path);
        return Ok(match picked {
            Some(path) => json!({ "canceled": false, "filePaths": [path] }),
            None => json!({ "canceled": true, "filePaths": [] }),
        });
    }
    if want_many {
        let picked: Vec<String> = dialog
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(to_path)
            .collect();
        return Ok(json!({ "canceled": picked.is_empty(), "filePaths": picked }));
    }
    let picked = dialog.blocking_pick_file().and_then(to_path);
    Ok(match picked {
        Some(path) => json!({ "canceled": false, "filePaths": [path] }),
        None => json!({ "canceled": true, "filePaths": [] }),
    })
}

#[tauri::command]
async fn save_dialog(app: AppHandle, options: Value) -> Result<Value, String> {
    let mut dialog = app.dialog().file();
    for (name, exts) in filters_from(&options) {
        let exts: Vec<&str> = exts.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(name, &exts);
    }
    if let Some(default) = options["defaultPath"].as_str() {
        let default = PathBuf::from(default);
        if let Some(parent) = default.parent() {
            dialog = dialog.set_directory(parent);
        }
        if let Some(name) = default.file_name() {
            dialog = dialog.set_file_name(name.to_string_lossy());
        }
    }
    let picked = dialog
        .blocking_save_file()
        .and_then(|p| p.into_path().ok())
        .map(|pb| pb.to_string_lossy().into_owned());
    Ok(match picked {
        Some(path) => json!({ "canceled": false, "filePath": path }),
        None => json!({ "canceled": true, "filePath": null }),
    })
}

// ---- zoom ----

// Chromium's zoom steps, the same ones Electron uses. ZOOM_DEFAULT is 100%.
const ZOOM_STEPS: [f64; 12] = [0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 3.0];
const ZOOM_DEFAULT: usize = 5;

struct ZoomIndex(Mutex<usize>);

fn saved_zoom(app: &AppHandle) -> usize {
    store_path(app, "cache")
        .map(|path| read_store(&path))
        .ok()
        .and_then(|map| map.get("uiZoom").and_then(Value::as_u64))
        .map_or(ZOOM_DEFAULT, |index| (index as usize).min(ZOOM_STEPS.len() - 1))
}

fn save_zoom(app: &AppHandle, index: usize) -> Result<(), String> {
    let lock = app.state::<StoreLock>();
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = store_path(app, "cache")?;
    let mut map = read_store(&path);
    map.insert("uiZoom".into(), json!(index));
    write_store(&path, &map)
}

// The native traffic lights ignore the zoom, so the page gets it as --ui-zoom to keep its title-bar inset fixed on screen.
fn publish_zoom(window: &WebviewWindow, index: usize) {
    let _ = window.eval(&format!(
        "document.documentElement.style.setProperty('--ui-zoom', '{}')",
        ZOOM_STEPS[index]
    ));
}

fn apply_zoom(app: &AppHandle, index: usize) -> tauri::Result<()> {
    *app.state::<ZoomIndex>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = index;
    if let Some(window) = app.get_webview_window("main") {
        window.set_zoom(ZOOM_STEPS[index])?;
        publish_zoom(&window, index);
    }
    // Saving is best effort. The zoom still applies for this run if the write fails.
    let _ = save_zoom(app, index);
    Ok(())
}

// ---- window size and spot ----

#[derive(Clone, Copy)]
struct SavedWindow {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

// The latest size and spot, kept while the app runs. Saved when the window closes or the app quits.
struct WindowGeometry(Mutex<Option<SavedWindow>>);

fn saved_window(app: &AppHandle) -> Option<SavedWindow> {
    let path = store_path(app, "cache").ok()?;
    let map = read_store(&path);
    let saved = map.get("uiWindow")?;
    Some(SavedWindow {
        x: saved.get("x")?.as_f64()?,
        y: saved.get("y")?.as_f64()?,
        width: saved.get("width")?.as_f64()?,
        height: saved.get("height")?.as_f64()?,
    })
}

fn save_window(app: &AppHandle, g: SavedWindow) -> Result<(), String> {
    let lock = app.state::<StoreLock>();
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = store_path(app, "cache")?;
    let mut map = read_store(&path);
    map.insert(
        "uiWindow".into(),
        json!({ "x": g.x, "y": g.y, "width": g.width, "height": g.height }),
    );
    write_store(&path, &map)
}

// Size and spot in logical pixels, so they still fit after a change of display scale.
// None while the window is minimised or full screen, since those positions aren't a spot to return to.
fn current_geometry(window: &WebviewWindow) -> Option<SavedWindow> {
    if window.is_minimized().ok()? || window.is_fullscreen().ok()? {
        return None;
    }
    let scale = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    Some(SavedWindow {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    })
}

// True when the window's top-left corner and part of its width sit on a screen. A monitor may have been unplugged.
fn on_a_screen(window: &WebviewWindow, g: SavedWindow) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return false;
    };
    monitors.iter().any(|m| {
        let scale = m.scale_factor();
        let at = m.position().to_logical::<f64>(scale);
        let size = m.size().to_logical::<f64>(scale);
        g.x + 100.0 > at.x
            && g.x < at.x + size.width
            && g.y + 40.0 > at.y
            && g.y < at.y + size.height
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(StoreLock(Mutex::new(())))
        .setup(|app| {
            migration::migrate_legacy_dirs(app.handle());
            let index = saved_zoom(app.handle());
            app.manage(ZoomIndex(Mutex::new(index)));

            // Mac: a transparent title bar with the native traffic lights, drawn over the top strip that AppShell
            // reserves. macOS also rounds the corners. Windows and Linux: no frame, like the Electron window. The React
            // TopBar draws its own minimize, maximize, and close buttons there, when window.electronAPI exists.
            // Start where the window was last closed or quit, at the same size.
            let saved = saved_window(app.handle());
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Bun Tracker")
                .inner_size(1280.0, 800.0)
                // 640 px is half of a 1280 px display, so macOS split view fits. Below that the top bar clips.
                .min_inner_size(640.0, 480.0)
                .decorations(cfg!(target_os = "macos"))
                .initialization_script(SHIM)
                // A reload (Cmd+R or Vite) starts a fresh page, so it needs the zoom again.
                .on_page_load(|window, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        let index = *window
                            .state::<ZoomIndex>()
                            .0
                            .lock()
                            .unwrap_or_else(|e| e.into_inner());
                        publish_zoom(&window, index);
                    }
                });
            if let Some(g) = saved {
                builder = builder.inner_size(g.width, g.height).position(g.x, g.y);
            }
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(TitleBarStyle::Overlay)
                .hidden_title(true)
                // Centres the lights in the 46 px nav row, which doubles as the title bar.
                .traffic_light_position(LogicalPosition::new(20.0, 24.0));
            let window = builder.build()?;
            window.set_zoom(ZOOM_STEPS[index])?;
            if saved.is_some_and(|g| !on_a_screen(&window, g)) {
                window.center()?;
            }

            // Track the size and spot as the user moves or resizes, and save them when the window closes.
            app.manage(WindowGeometry(Mutex::new(current_geometry(&window))));
            let tracked = window.clone();
            let geometry_handle = app.handle().clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                    if let Some(g) = current_geometry(&tracked) {
                        *geometry_handle
                            .state::<WindowGeometry>()
                            .0
                            .lock()
                            .unwrap_or_else(|e| e.into_inner()) = Some(g);
                    }
                }
                tauri::WindowEvent::CloseRequested { .. } => {
                    if let Some(g) = *geometry_handle
                        .state::<WindowGeometry>()
                        .0
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                    {
                        let _ = save_window(&geometry_handle, g);
                    }
                }
                _ => {}
            });

            // View menu with the zoom keys, like Electron's default menu. Edit is kept so copy and paste still work.
            let handle = app.handle();
            let zoom_in = MenuItem::with_id(handle, "zoom-in", "Zoom In", true, Some("CmdOrCtrl+="))?;
            let zoom_out = MenuItem::with_id(handle, "zoom-out", "Zoom Out", true, Some("CmdOrCtrl+-"))?;
            let zoom_reset = MenuItem::with_id(handle, "zoom-reset", "Actual Size", true, Some("CmdOrCtrl+0"))?;
            let menu = Menu::with_items(
                handle,
                &[
                    &Submenu::with_items(
                        handle,
                        "Bun Tracker",
                        true,
                        &[
                            &PredefinedMenuItem::hide(handle, None)?,
                            &PredefinedMenuItem::hide_others(handle, None)?,
                            &PredefinedMenuItem::separator(handle)?,
                            &PredefinedMenuItem::quit(handle, None)?,
                        ],
                    )?,
                    &Submenu::with_items(
                        handle,
                        "Edit",
                        true,
                        &[
                            &PredefinedMenuItem::undo(handle, None)?,
                            &PredefinedMenuItem::redo(handle, None)?,
                            &PredefinedMenuItem::separator(handle)?,
                            &PredefinedMenuItem::cut(handle, None)?,
                            &PredefinedMenuItem::copy(handle, None)?,
                            &PredefinedMenuItem::paste(handle, None)?,
                            &PredefinedMenuItem::select_all(handle, None)?,
                        ],
                    )?,
                    &Submenu::with_items(handle, "View", true, &[&zoom_in, &zoom_out, &zoom_reset])?,
                    &Submenu::with_items(
                        handle,
                        "Window",
                        true,
                        &[
                            &PredefinedMenuItem::minimize(handle, None)?,
                            &PredefinedMenuItem::close_window(handle, None)?,
                        ],
                    )?,
                ],
            )?;
            handle.set_menu(menu)?;

            #[cfg(not(debug_assertions))]
            start_release_services(handle.clone());

            Ok(())
        })
        .on_menu_event(|app, event| {
            let index = *app
                .state::<ZoomIndex>()
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let next = match event.id().as_ref() {
                "zoom-in" => (index + 1).min(ZOOM_STEPS.len() - 1),
                "zoom-out" => index.saturating_sub(1),
                "zoom-reset" => ZOOM_DEFAULT,
                _ => return,
            };
            if next != index {
                let _ = apply_zoom(app, next);
            }
        })
        .invoke_handler(tauri::generate_handler![
            window_action,
            start_dragging,
            os_type,
            storage_get,
            storage_set,
            storage_delete,
            get_folder,
            open_folder,
            open_path,
            open_url,
            github::gh_get,
            i18n_override,
            open_dialog,
            save_dialog,
            apple_music,
            restart_server,
            start_dongle_bridge,
            restart_dongle_bridge,
            streamcast::streamcast_status,
            streamcast::streamcast_command,
            streamcast::streamcast_open,
            streamcast::streamcast_locate,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Bun Tracker")
        .run(|app, event| {
            // Quitting (Cmd+Q) saves the last size and spot too, not only closing the window.
            if let tauri::RunEvent::Exit = event {
                if let Some(g) = *app
                    .state::<WindowGeometry>()
                    .0
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                {
                    let _ = save_window(app, g);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};
    use std::time::Duration;

    #[test]
    fn matches_only_this_checkouts_bridge_command() {
        let root = Path::new("/Projects/SlimeVR Server");
        assert!(matches_bridge_command(
            "/opt/homebrew/bin/python3 -u /Projects/SlimeVR Server/tools/esp32-dongle/bridge.py --port /dev/cu.usbserial-110",
            "/elsewhere",
            root,
        ));
        assert!(matches_bridge_command(
            "python3 tools/esp32-dongle/bridge.py --port /dev/cu.usbserial-110",
            "/Projects/SlimeVR Server",
            root,
        ));
        assert!(matches_bridge_command(
            "python3 ./tools/esp32-dongle/bridge.py",
            "/Projects/SlimeVR Server",
            root,
        ));
        // Another checkout's bridge must never match.
        assert!(!matches_bridge_command(
            "/opt/homebrew/bin/python3 -u /Projects/Other Checkout/tools/esp32-dongle/bridge.py --port /dev/cu.usbserial-110",
            "/Projects/SlimeVR Server",
            root,
        ));
        assert!(!matches_bridge_command(
            "python3 tools/esp32-dongle/bridge.py",
            "/Projects/Other Checkout",
            root,
        ));
        // Suffix/prefix tricks and unrelated scripts must not match.
        assert!(!matches_bridge_command(
            "python3 /Projects/SlimeVR Server/tools/esp32-dongle/bridge.py.bak",
            "/Projects/SlimeVR Server",
            root,
        ));
        assert!(!matches_bridge_command(
            "python3 -u other.py",
            "/Projects/SlimeVR Server",
            root,
        ));
        assert!(!matches_bridge_command(
            "python3 bridge.py",
            "/Projects/SlimeVR Server",
            root,
        ));
    }

    #[test]
    fn is_allowed_url_enforces_explicit_allowlist() {
        // Allowed URLs used in the GUI
        assert!(is_allowed_url("https://docs.slimevr.dev"));
        assert!(is_allowed_url("https://docs.slimevr.dev/tools/vrchat-config.html"));
        assert!(is_allowed_url("https://slimevr.dev"));
        assert!(is_allowed_url("https://DOCS.SLIMEVR.DEV/tools/vrchat-config.html"));
        assert!(is_allowed_url("https://github.com/SlimeVR/SlimeVR-Tracker-ESP/releases"));
        assert!(is_allowed_url("https://github.com"));
        assert!(is_allowed_url("https://discord.com/users/390812634481688576"));
        assert!(is_allowed_url("steam://run/250820"));
        assert!(is_allowed_url("ms-settings:network"));

        // Disallowed URLs and spoofing/bypass attempts
        assert!(!is_allowed_url("http://github.com/SlimeVR/SlimeVR-Tracker-ESP"));
        assert!(!is_allowed_url("http://docs.slimevr.dev"));
        assert!(!is_allowed_url("https://evilgithub.com/foo"));
        assert!(!is_allowed_url("https://sub.github.com/foo"));
        assert!(!is_allowed_url("https://evilslimevr.dev/foo"));
        assert!(!is_allowed_url("https://.slimevr.dev/foo"));
        assert!(!is_allowed_url("https://foo..slimevr.dev/foo"));
        // Backslash and \@ bypasses
        assert!(!is_allowed_url(r"https://evil.com\.slimevr.dev/"));
        assert!(!is_allowed_url(r"https://evil.com\@slimevr.dev/"));
        assert!(!is_allowed_url(r"https://evil.com\@github.com/"));
        assert!(!is_allowed_url(r"https://EVIL.COM\.SLIMEVR.DEV/"));
        // Encoded host separators
        assert!(!is_allowed_url("https://evil.com%2f.slimevr.dev/"));
        assert!(!is_allowed_url("https://evil.com%5c.slimevr.dev/"));
        // Uppercase disallowed host
        assert!(!is_allowed_url("HTTPS://EVIL.COM/foo"));
        // Trailing dot
        assert!(!is_allowed_url("https://slimevr.dev./"));
        assert!(!is_allowed_url("https://docs.slimevr.dev./foo"));
        assert!(!is_allowed_url("https://github.com./SlimeVR"));
        // Explicit non-default ports
        assert!(!is_allowed_url("https://slimevr.dev:8443/"));
        assert!(!is_allowed_url("https://docs.slimevr.dev:8080/"));
        assert!(!is_allowed_url("https://github.com:8443/SlimeVR"));
        // Userinfo
        assert!(!is_allowed_url("https://evil.com@github.com/foo"));
        assert!(!is_allowed_url("https://evil.com@slimevr.dev/foo"));
        assert!(!is_allowed_url("https://user:pass@github.com/foo"));
        assert!(!is_allowed_url("https://:pass@docs.slimevr.dev/foo"));
        // Whitespace and control characters
        assert!(!is_allowed_url("https://slimevr.dev/ foo"));
        assert!(!is_allowed_url("https://slimevr.dev/\n"));
        assert!(!is_allowed_url("steam://run/250820\r\n"));
        // Other schemes and hosts
        assert!(!is_allowed_url("https://console.groq.com/keys"));
        assert!(!is_allowed_url("https://discord.com/users/000000"));
        assert!(!is_allowed_url("javascript:alert(1)"));
        assert!(!is_allowed_url("file:///etc/passwd"));
    }

    #[test]
    fn wait_for_bridge_ready_rejects_child_that_exits_after_probe() {
        let addr: std::net::SocketAddr = ([127, 0, 0, 1], 6970).into();

        // Case 1: another process holds port 6970 so probe returns 200 immediately,
        // while our new child exits during the confirmation poll interval.
        let mut checks = 0;
        let err = wait_for_bridge_ready_with(
            addr,
            Duration::from_secs(1),
            Duration::from_millis(1),
            || {
                checks += 1;
                if checks >= 3 {
                    Some("exit status: 1".into())
                } else {
                    None
                }
            },
            || true,
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("exited before becoming ready"), "{err}");

        // Case 2: probe succeeds and child exited immediately after probe.
        let mut checks = 0;
        let err = wait_for_bridge_ready_with(
            addr,
            Duration::from_secs(1),
            Duration::from_millis(1),
            || {
                checks += 1;
                if checks == 2 {
                    Some("exit status: 1".into())
                } else {
                    None
                }
            },
            || true,
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("exited before becoming ready"), "{err}");

        // Case 3: probe becomes ready on second attempt and child stays alive through confirmation poll.
        let mut probes = 0;
        let mut sleeps = 0;
        let ok = wait_for_bridge_ready_with(
            addr,
            Duration::from_secs(1),
            Duration::from_millis(1),
            || None,
            || {
                probes += 1;
                probes >= 2
            },
            |_| sleeps += 1,
        );
        assert!(ok.is_ok());
        assert_eq!(probes, 2);
        assert_eq!(sleeps, 2);
    }

    #[test]
    fn resolve_allowed_open_path_allows_telemetry_and_blocks_escapes() {
        use std::os::unix::fs::symlink;

        let base = std::env::temp_dir().join(format!("slimevr-open-path-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let telemetry_dir = base.join("checkout/logs/telemetry");
        let app_data_dir = base.join("app-data");
        let outside_dir = base.join("outside");
        fs::create_dir_all(&telemetry_dir).unwrap();
        fs::create_dir_all(&app_data_dir).unwrap();
        fs::create_dir_all(&outside_dir).unwrap();

        let csv = telemetry_dir.join("telemetry_1.csv");
        fs::write(&csv, "ts,val\n").unwrap();
        let data_file = app_data_dir.join("notes.txt");
        fs::write(&data_file, "ok\n").unwrap();
        let outside_file = outside_dir.join("secret.txt");
        fs::write(&outside_file, "nope\n").unwrap();
        let escape_link = telemetry_dir.join("escape-link");
        symlink(&outside_dir, &escape_link).unwrap();

        let allowed_roots = vec![telemetry_dir.clone(), app_data_dir.clone()];

        // Allowed: telemetry dir itself, file inside it, and app data dir.
        assert_eq!(
            resolve_allowed_open_path(&telemetry_dir, &allowed_roots).unwrap(),
            fs::canonicalize(&telemetry_dir).unwrap()
        );
        assert_eq!(
            resolve_allowed_open_path(&csv, &allowed_roots).unwrap(),
            fs::canonicalize(&csv).unwrap()
        );
        assert_eq!(
            resolve_allowed_open_path(&data_file, &allowed_roots).unwrap(),
            fs::canonicalize(&data_file).unwrap()
        );

        // Rejected: parent dir traversal, symlink outside, sibling/parent dirs, arbitrary dirs.
        assert!(resolve_allowed_open_path(&telemetry_dir.join(".."), &allowed_roots).is_err());
        assert!(resolve_allowed_open_path(&telemetry_dir.join("../telemetry"), &allowed_roots).is_err());
        assert!(resolve_allowed_open_path(&escape_link, &allowed_roots).is_err());
        assert!(resolve_allowed_open_path(&escape_link.join("secret.txt"), &allowed_roots).is_err());
        assert!(resolve_allowed_open_path(&base.join("checkout/logs"), &allowed_roots).is_err());
        assert!(resolve_allowed_open_path(&outside_file, &allowed_roots).is_err());

        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn stop_pids_terminates_and_falls_back_to_kill() {
        use std::io::{BufRead, BufReader};

        assert!(stop_pids(&[], Duration::from_millis(100)).is_ok());

        // Normal SIGTERM exit.
        let mut child = Command::new("/bin/sleep")
            .arg("30")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let pid = child.id();
        assert!(pid_alive(pid));
        assert!(stop_pids(&[pid], Duration::from_secs(2)).is_ok());
        assert!(!pid_alive(pid));
        let _ = child.wait();

        // Process ignoring SIGTERM must be cleaned up by SIGKILL fallback.
        // Synchronize via stdout instead of a fixed sleep so `trap '' TERM` is guaranteed active.
        let mut stubborn = Command::new("/bin/sh")
            .args(["-c", "trap '' TERM; echo ready; exec /bin/sleep 30"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stubborn_pid = stubborn.id();
        let stdout = stubborn.stdout.take().unwrap();
        let mut line = String::new();
        BufReader::new(stdout).read_line(&mut line).unwrap();
        assert_eq!(line.trim(), "ready");
        assert!(pid_alive(stubborn_pid));
        assert!(stop_pids(&[stubborn_pid], Duration::from_millis(200)).is_ok());
        assert!(!pid_alive(stubborn_pid));
        let _ = stubborn.wait();
    }
}
