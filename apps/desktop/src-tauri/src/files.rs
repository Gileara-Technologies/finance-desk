// Saves a PDF under Documents/FinanceDesk/<Subsidiary>/<Unit>/<Invoices|Expenditure>/ and opens it
// in the default PDF viewer, on Windows, macOS and Linux. Exports (CSV) go to .../Exports/ and
// open in the default spreadsheet program.
use std::path::PathBuf;
use tauri_plugin_opener::OpenerExt;

fn safe_name(name: &str) -> Result<String, String> {
    safe_file(name, ".pdf")
}

fn safe_file(name: &str, ext: &str) -> Result<String, String> {
    let ok = !name.is_empty()
        && name.len() <= 80
        && name.ends_with(ext)
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !name.contains("..");
    if ok { Ok(name.to_string()) } else { Err("That file name is not allowed".into()) }
}

fn safe_segment(seg: &str) -> Result<&str, String> {
    let ok = !seg.is_empty()
        && seg.len() <= 60
        && seg.trim() == seg
        && !seg.starts_with('.')
        && !seg.ends_with('.')
        && seg.chars().all(|c| c.is_alphanumeric() || " &-_,'()".contains(c) || c == '.')
        && !seg.contains("..");
    if ok { Ok(seg) } else { Err(format!("The folder name \"{seg}\" is not allowed")) }
}

pub fn target_dir(folder: &[String]) -> Result<PathBuf, String> {
    if folder.is_empty() || folder.len() > 4 {
        return Err("The folder path is not allowed".into());
    }
    // Some Linux setups define no Documents folder; use ~/Documents there.
    let docs = dirs::document_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Documents")))
        .ok_or("Could not find your Documents folder")?;
    let mut dir = docs.join("FinanceDesk");
    for seg in folder {
        dir = dir.join(safe_segment(seg)?);
    }
    Ok(dir)
}

#[tauri::command]
pub fn save_pdf(app: tauri::AppHandle, folder: Vec<String>, name: String, bytes: Vec<u8>) -> Result<String, String> {
    let name = safe_name(&name)?;
    if bytes.len() < 5 || &bytes[..5] != b"%PDF-" {
        return Err("That is not a PDF".into());
    }
    write_and_open(&app, &folder, &name, &bytes)
}

/// A CSV export: text only, at most 20 MB.
#[tauri::command]
pub fn save_export(app: tauri::AppHandle, folder: Vec<String>, name: String, text: String) -> Result<String, String> {
    let name = safe_file(&name, ".csv")?;
    if text.len() > 20 * 1024 * 1024 {
        return Err("That export is too large".into());
    }
    write_and_open(&app, &folder, &name, text.as_bytes())
}

/// A file downloaded from a record's attachments. Only the document and image types the server
/// accepts, so nothing that runs as a program is ever written and opened.
const ATTACHMENT_TYPES: [&str; 11] = [".pdf", ".png", ".jpg", ".jpeg", ".webp", ".docx", ".xlsx", ".csv", ".txt", ".zip", ".gz"];

fn safe_attachment(name: &str) -> Result<String, String> {
    let lower = name.to_ascii_lowercase();
    let ext = ATTACHMENT_TYPES.iter().find(|e| lower.ends_with(*e)).ok_or("That kind of file is not opened by Centra")?;
    safe_file(&format!("{}{}", &name[..name.len() - ext.len()], ext), ext)
}

#[tauri::command]
pub fn save_attachment(app: tauri::AppHandle, folder: Vec<String>, name: String, bytes: Vec<u8>) -> Result<String, String> {
    let name = safe_attachment(&name)?;
    if bytes.is_empty() || bytes.len() > 10 * 1024 * 1024 {
        return Err("That file is empty or too large".into());
    }
    write_and_open(&app, &folder, &name, &bytes)
}

fn write_and_open(app: &tauri::AppHandle, folder: &[String], name: &str, bytes: &[u8]) -> Result<String, String> {
    let dir = target_dir(folder)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let path = dir.join(name);
    let tmp = dir.join(format!("{name}.tmp"));
    std::fs::write(&tmp, bytes).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Could not save {}: {e} (is it open in another program?)", path.display()))?;
    let shown = path.display().to_string();
    let _ = app.opener().open_path(shown.clone(), None::<&str>);
    Ok(shown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_checked() {
        assert!(safe_name("GTC-2026-001.pdf").is_ok());
        assert!(safe_name("EXP-GMK-2026-001.pdf").is_ok());
        assert!(safe_name("..\\evil.pdf").is_err());
        assert!(safe_name("a/b.pdf").is_err());
        assert!(safe_name("x.exe").is_err());
        assert!(safe_file("Invoices-GMK-2026-11-30.csv", ".csv").is_ok());
        assert!(safe_file("x.pdf", ".csv").is_err());
        assert!(safe_file("../x.csv", ".csv").is_err());
        assert!(safe_attachment("Print-Shop-quote.PDF").is_ok());
        assert!(safe_attachment("receipt_2026-11-30.jpeg").is_ok());
        assert!(safe_attachment("setup.exe").is_err());
        assert!(safe_attachment("report.pdf.exe").is_err());
        assert!(safe_attachment("../x.pdf").is_err());
    }

    #[test]
    fn folders_are_checked() {
        let ok = target_dir(&["Gileara".into(), "Gileara Marketing".into(), "Invoices".into()]).unwrap();
        // Path::ends_with compares whole parts, so this holds on Windows, macOS and Linux.
        let tail: std::path::PathBuf = ["FinanceDesk", "Gileara", "Gileara Marketing", "Invoices"].iter().collect();
        assert!(ok.ends_with(tail));
        assert!(target_dir(&["..".into()]).is_err());
        assert!(target_dir(&["a\\b".into()]).is_err());
        assert!(target_dir(&["C:".into()]).is_err());
        assert!(target_dir(&[]).is_err());
        assert!(target_dir(&[" lead".into()]).is_err());
    }
}
