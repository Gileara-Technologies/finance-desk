use tauri::Manager;

mod files;
mod session;
mod tray;
mod updates;
mod window_state;

// The unit-test binary of this library needs the Windows manifest (Common Controls v6) that tauri_build
// compiles into resource.lib. See build.rs for why this is here and not a link argument on every target.
#[cfg(all(test, target_os = "windows", target_env = "msvc"))]
#[link(name = "resource", kind = "static", modifiers = "+whole-archive")]
unsafe extern "C" {}

#[tauri::command]
fn window_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::WebviewWindow) -> Result<bool, String> {
    let maximized = window.is_maximized().map_err(|e| e.to_string())?;
    if maximized {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn window_is_maximized(window: tauri::WebviewWindow) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_close(window: tauri::WebviewWindow) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_start_dragging(window: tauri::WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                {
                    let _ = win.set_title_bar_style(tauri::TitleBarStyle::Overlay);
                }
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = win.set_decorations(false);
                }
                window_state::restore(&win);
                window_state::attach(&win);
            }
            let _ = tray::setup(app.handle());
            updates::cli_check(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            session::session_get,
            session::session_set,
            session::session_clear,
            files::save_pdf,
            files::save_export,
            files::save_attachment,
            updates::check_update,
            updates::install_update,
            window_platform,
            window_minimize,
            window_toggle_maximize,
            window_is_maximized,
            window_close,
            window_start_dragging,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Finance Desk");
}
