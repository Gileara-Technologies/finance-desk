// Saves an invoice PDF to Documents\FinanceDesk\<Company>\ and opens it.
use std::path::PathBuf;
use tauri_plugin_opener::OpenerExt;

const COMPANIES: [&str; 3] = ["Gileara", "Fortitier", "Salvation"];

fn safe_name(name: &str) -> Result<String, String> {
    let ok = !name.is_empty()
        && name.len() <= 80
        && name.ends_with(".pdf")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !name.contains("..");
    if ok { Ok(name.to_string()) } else { Err("That file name is not allowed".into()) }
}

pub fn company_dir(company: &str) -> Result<PathBuf, String> {
    if !COMPANIES.contains(&company) {
        return Err("Unknown company".into());
    }
    let docs = dirs::document_dir().ok_or("Could not find your Documents folder")?;
    Ok(docs.join("FinanceDesk").join(company))
}

#[tauri::command]
pub fn save_pdf(app: tauri::AppHandle, company: String, name: String, bytes: Vec<u8>) -> Result<String, String> {
    let name = safe_name(&name)?;
    if bytes.len() < 5 || &bytes[..5] != b"%PDF-" {
        return Err("That is not a PDF".into());
    }
    let dir = company_dir(&company)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let path = dir.join(&name);
    let tmp = dir.join(format!("{name}.tmp"));
    std::fs::write(&tmp, &bytes).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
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
        assert!(safe_name("GIL-2026-001.pdf").is_ok());
        assert!(safe_name("draft-1a2b3c4d.pdf").is_ok());
        assert!(safe_name("..\\evil.pdf").is_err());
        assert!(safe_name("a/b.pdf").is_err());
        assert!(safe_name("x.exe").is_err());
    }

    #[test]
    fn company_must_be_known() {
        assert!(company_dir("Gileara").unwrap().ends_with("FinanceDesk\\Gileara"));
        assert!(company_dir("..").is_err());
    }
}
