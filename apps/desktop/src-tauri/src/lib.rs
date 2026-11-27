mod auth;
mod files;
mod session;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            auth::google_sign_in,
            session::session_get,
            session::session_set,
            session::session_clear,
            files::save_pdf,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Finance Desk");
}
