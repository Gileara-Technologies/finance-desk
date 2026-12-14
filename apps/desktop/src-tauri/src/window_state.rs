use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

const MIN_WIDTH: u32 = 960;
const MIN_HEIGHT: u32 = 640;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedWindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

fn state_path() -> Option<PathBuf> {
    let base = dirs::config_dir()?;
    Some(base.join("Centra").join("window-state.json"))
}

fn load_state() -> Option<SavedWindowState> {
    let path = state_path()?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<SavedWindowState>(&raw).ok()
}

fn save_state(state: &SavedWindowState) {
    let Some(path) = state_path() else { return };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, json);
    }
}

/// Checks whether a saved top-left corner intersects at least one currently attached monitor
/// so unplugging an external display never leaves Centra stranded off-screen.
fn is_visible_on_monitors(win: &WebviewWindow, x: i32, y: i32, width: u32, height: u32) -> bool {
    let Ok(monitors) = win.available_monitors() else {
        return false;
    };
    if monitors.is_empty() {
        return false;
    }
    let w = width as i32;
    let h = height as i32;
    monitors.iter().any(|m| {
        let pos = m.position();
        let size = m.size();
        let mx1 = pos.x;
        let my1 = pos.y;
        let mx2 = pos.x + size.width as i32;
        let my2 = pos.y + size.height as i32;
        // Require at least 120x60px of the window to overlap an active monitor.
        let overlap_x = (x + w).min(mx2) - x.max(mx1);
        let overlap_y = (y + h).min(my2) - y.max(my1);
        overlap_x >= 120 && overlap_y >= 60
    })
}

/// Restores saved window bounds/maximized state on startup (defaults to maximized on first launch).
pub fn restore(win: &WebviewWindow) {
    let Some(saved) = load_state() else {
        let _ = win.maximize();
        return;
    };

    let width = saved.width.max(MIN_WIDTH);
    let height = saved.height.max(MIN_HEIGHT);
    let _ = win.set_size(PhysicalSize::new(width, height));

    if is_visible_on_monitors(win, saved.x, saved.y, width, height) {
        let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
    } else {
        let _ = win.center();
    }

    if saved.maximized {
        let _ = win.maximize();
    }
}

fn capture_and_save(win: &WebviewWindow) {
    if win.is_minimized().unwrap_or(false) {
        return;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    if maximized {
        // Keep the last known non-maximized bounds while recording maximized = true.
        let mut prev = load_state().unwrap_or(SavedWindowState {
            x: 100,
            y: 100,
            width: 1280,
            height: 860,
            maximized: true,
        });
        prev.maximized = true;
        save_state(&prev);
        return;
    }

    let Ok(pos) = win.outer_position() else { return };
    let Ok(size) = win.inner_size() else { return };
    if size.width < MIN_WIDTH || size.height < MIN_HEIGHT {
        return;
    }
    save_state(&SavedWindowState {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized: false,
    });
}

/// Attaches move/resize/close listeners so window state is persisted cleanly across restarts.
pub fn attach(win: &WebviewWindow) {
    let handle = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::CloseRequested { .. } => {
            capture_and_save(&handle);
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_state_round_trips() {
        let s = SavedWindowState {
            x: 120,
            y: 80,
            width: 1440,
            height: 900,
            maximized: false,
        };
        let json = serde_json::to_string(&s).unwrap();
        let parsed: SavedWindowState = serde_json::from_str(&json).unwrap();
        assert_eq!(s, parsed);
    }
}
