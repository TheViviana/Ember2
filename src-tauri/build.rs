fn main() {
    // tauri-build 2.7 只把资源（含应用 manifest）链接到 bin。Tauri mock runtime
    // 让 lib 单测也引入 comctl32 v6 的 TaskDialogIndirect 等入口，缺少 manifest
    // 时 Windows loader 会在测试开始前以 STATUS_ENTRYPOINT_NOT_FOUND
    // (0xC0000139) 终止。MSVC 下改为由本脚本把同一份 manifest 链接到所有产物。
    let is_windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");

    if is_windows_msvc {
        let attributes = tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        tauri_build::try_build(attributes).expect("failed to run tauri-build");
    } else {
        tauri_build::build();
    }

    if is_windows_msvc {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("windows-tests-common-controls.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        // 必须使用不带 target 类型的 rustc-link-arg：`-tests` 不覆盖 src/lib.rs
        // 的 #[cfg(test)] harness，而那正是崩溃的 ember_lib-*.exe。
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
}
