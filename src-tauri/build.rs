fn main() {
    tauri_build::build();

    // Tauri 的应用 manifest 不会进入 Cargo 生成的测试 harness。测试链接了
    // comctl32 的 TaskDialogIndirect / SetWindowSubclass 等 v6 入口；缺少
    // Common Controls v6 依赖时，Windows loader 会在测试开始前以
    // STATUS_ENTRYPOINT_NOT_FOUND (0xC0000139) 终止进程。
    #[cfg(target_os = "windows")]
    {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("windows-tests-common-controls.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!(
            "cargo:rustc-link-arg-tests=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
}
