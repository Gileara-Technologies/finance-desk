fn main() {
    tauri_build::build();
    // Tauri's Windows manifest (Common Controls v6, which tray-icon's comctl32 DefSubclassProc needs) is
    // linked into the app's binaries by tauri_build. The library's own unit-test binary needs it too.
    //
    // On MSVC that is done from lib.rs (`#[link]` under cfg(test)) so the resource is linked once: passing
    // it to every target here as well put it into the binaries twice, and the newer MSVC linker rejects
    // that with CVT1100 (duplicate VERSION resource). Here we only tell the linker where it is.
    #[cfg(target_os = "windows")]
    if let Ok(out_dir) = std::env::var("OUT_DIR") {
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            println!("cargo:rustc-link-search=native={out_dir}");
            if let Ok(rd) = std::fs::read_dir(&out_dir) { for e in rd.flatten() { println!("cargo:warning=OUT {}", e.path().display()); } }
        } else {
            // GNU toolchain: a plain link argument, as before.
            let res = std::path::PathBuf::from(&out_dir).join("libresource.a");
            if res.exists() {
                println!("cargo:rustc-link-arg={}", res.display());
            }
        }
    }
}
