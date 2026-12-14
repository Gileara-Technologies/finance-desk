use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

fn focus_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn open_route(app: &AppHandle, path: &str) {
    focus_main(app);
    let _ = app.emit("centra:navigate", path);
}

/// Registers the native OS system tray icon with quick-launch module shortcuts.
pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show Centra", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let home = MenuItem::with_id(app, "nav:/", "Centra Home", true, None::<&str>)?;
    let finance = MenuItem::with_id(app, "nav:/finance", "Finance", true, None::<&str>)?;
    let hr = MenuItem::with_id(app, "nav:/hr", "HR", true, None::<&str>)?;
    let procurement = MenuItem::with_id(app, "nav:/procurement", "Procurement", true, None::<&str>)?;
    let inventory = MenuItem::with_id(app, "nav:/inventory", "Inventory", true, None::<&str>)?;
    let projects = MenuItem::with_id(app, "nav:/projects", "Projects", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Centra", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show,
            &sep1,
            &home,
            &finance,
            &hr,
            &procurement,
            &inventory,
            &projects,
            &sep2,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("centra-tray")
        .menu(&menu)
        .tooltip("Centra")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id == "show" {
                focus_main(app);
            } else if id == "quit" {
                app.exit(0);
            } else if let Some(path) = id.strip_prefix("nav:") {
                open_route(app, path);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
