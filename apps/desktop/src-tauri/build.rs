fn main() {
    tauri_build::build();
    // Tauri's Windows manifest (Common Controls v6, required by tray-icon's comctl32 DefSubclassProc)
    // is linked for `bins` by tauri_build; also link it for `tests` so `cargo test` runs on Windows.
    #[cfg(target_os = "windows")]
    if let Ok(out_dir) = std::env::var("OUT_DIR") {
        for name in ["resource.lib", "libresource.a"] {
            let res = std::path::PathBuf::from(&out_dir).join(name);
            if res.exists() {
                println!("cargo:rustc-link-arg={}", res.display());
            }
        }
    }
}
