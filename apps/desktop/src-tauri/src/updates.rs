// Automatic updates from GitHub Releases. The app asks the release feed (latest.json)
// for a newer version; the download is accepted only if it carries a valid signature
// from the Finance Desk update key whose public half is built into tauri.conf.json.
use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    current: String,
    available: Option<String>,
    notes: Option<String>,
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let update = updater(&app)?.check().await.map_err(|e| format!("Could not check for updates: {e}"))?;
    Ok(UpdateInfo {
        current,
        available: update.as_ref().map(|u| u.version.clone()),
        notes: update.and_then(|u| u.body),
    })
}

/// Download, verify and run the new installer. On Windows the installer closes the app.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = updater(&app)?
        .check()
        .await
        .map_err(|e| format!("Could not check for updates: {e}"))?
        .ok_or("Finance Desk is already up to date")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| format!("The update could not be installed: {e}"))?;
    app.restart();
}

fn updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, String> {
    app.updater_builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

/// `finance-desk.exe --check-update` prints what the feed offers and exits (support and testing).
pub fn cli_check(app: &AppHandle) -> bool {
    if !std::env::args().any(|a| a == "--check-update") {
        return false;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = check_update(handle.clone()).await;
        match result {
            Ok(info) => println!(
                "current {} available {}",
                info.current,
                info.available.unwrap_or_else(|| "none".into())
            ),
            Err(e) => println!("error {e}"),
        }
        handle.exit(0);
    });
    true
}
