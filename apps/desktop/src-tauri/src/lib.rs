mod files;
mod session;
mod updates;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Finance Desk");
}
