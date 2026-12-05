//! mock IPC 功能验证，非 p95：本组阈值（`dispatch < 500ms`、identity `300ms` 超时）
//! 只验证“不阻塞 IPC 分发线程”的功能回归，是防回归阈值，不是性能目标或真实 WebView 压测。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::{Manager, WebviewWindowBuilder};

use super::media::{SaveTestGate, SAVE_TEST_GATE};
use crate::ipc::ReadonlyReason;
use crate::vault;
use crate::vault::atomic::hex_sha256;
use crate::vault::gate::WriteGate;

static SAVE_IPC_LOCK: Mutex<()> = Mutex::new(());

fn request(command: &str, body: serde_json::Value) -> tauri::webview::InvokeRequest {
    tauri::webview::InvokeRequest {
        cmd: command.to_string(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: if cfg!(windows) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        }
        .parse()
        .expect("URL"),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: tauri::test::INVOKE_KEY.to_string(),
    }
}

fn mock_app(root: &Path, gate: WriteGate) -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::vault::commands::media_save,
            crate::vault::commands::vault_identity
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    app.manage(vault::test_state(root.to_path_buf(), gate));
    app
}

fn save(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    source: &Path,
) -> Result<serde_json::Value, serde_json::Value> {
    tauri::test::get_ipc_response(
        webview,
        request(
            "media_save",
            serde_json::json!({ "sourcePath": source.to_string_lossy() }),
        ),
    )
    .map(|response| {
        response
            .deserialize::<serde_json::Value>()
            .expect("MediaSaveDto JSON")
    })
}

fn payload_digest(payload: &serde_json::Value) -> String {
    let bytes = serde_json::to_vec(payload).expect("serialize payload");
    hex_sha256(&bytes)
}

fn png_bytes() -> Vec<u8> {
    let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    bytes.extend(std::iter::repeat_n(7u8, 4096));
    bytes
}

fn seed_source(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, bytes).expect("seed source");
    path
}

#[test]
fn save_ipc_preserves_content_dto_dedup_and_error_payloads() {
    let _guard = SAVE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault_dir = tempfile::tempdir().expect("临时库");
    let source_dir = tempfile::tempdir().expect("外部源目录");
    let bytes = png_bytes();
    let source = seed_source(source_dir.path(), "photo.PNG", &bytes);
    let app = mock_app(vault_dir.path(), WriteGate::new(None));
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let hash = hex_sha256(&bytes);
    let expected_path = format!("media/image/{}/{hash}.png", &hash[..2]);
    let first = save(&webview, &source).expect("首次保存");
    assert_eq!(
        first,
        serde_json::json!({
            "path": expected_path,
            "hash": hash,
            "kind": "image",
            "bytes": bytes.len() as u64,
            "deduped": false,
        })
    );
    assert_eq!(
        std::fs::read(vault_dir.path().join(&expected_path)).expect("读回媒体"),
        bytes
    );
    println!("SAVE_PAYLOAD ok created {}", payload_digest(&first));

    let second = save(&webview, &source).expect("重复保存");
    assert_eq!(second["path"], expected_path);
    assert_eq!(second["hash"], hash);
    assert_eq!(second["kind"], "image");
    assert_eq!(second["bytes"], bytes.len() as u64);
    assert_eq!(second["deduped"], true);
    println!("SAVE_PAYLOAD ok deduped {}", payload_digest(&second));

    let non_media = seed_source(
        source_dir.path(),
        "pretend.png",
        b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    );
    let directory = source_dir.path().join("folder.png");
    std::fs::create_dir(&directory).expect("source directory");
    let missing = source_dir.path().join("missing.png");
    for (source, code) in [
        (PathBuf::from("relative.png"), "E_INVALID_ARG"),
        (non_media, "E_MEDIA_TYPE"),
        (directory, "E_INVALID_ARG"),
        (missing, "E_IO"),
    ] {
        let error = save(&webview, &source).expect_err("保存必须失败");
        assert_eq!(error["code"], code, "source={}", source.display());
        println!("SAVE_PAYLOAD err {code} {}", payload_digest(&error));
    }
}

#[test]
fn readonly_save_keeps_e_readonly_and_does_not_create_media() {
    let _guard = SAVE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault_dir = tempfile::tempdir().expect("临时库");
    let source_dir = tempfile::tempdir().expect("外部源目录");
    let source = seed_source(source_dir.path(), "a.png", &png_bytes());
    let app = mock_app(
        vault_dir.path(),
        WriteGate::new(Some(ReadonlyReason::LockedByOther)),
    );
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let error = save(&webview, &source).expect_err("只读必须失败");
    assert_eq!(error["code"], "E_READONLY");
    println!("SAVE_PAYLOAD err E_READONLY {}", payload_digest(&error));
    assert!(!vault_dir.path().join("media").exists());
}

#[test]
fn save_dispatch_does_not_wait_and_light_command_proceeds_on_same_queue() {
    let _guard = SAVE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let _ = SAVE_TEST_GATE.set(Arc::new(SaveTestGate::new()));
    let gate = SAVE_TEST_GATE.get().expect("gate");
    let vault_dir = tempfile::tempdir().expect("临时库");
    let source_dir = tempfile::tempdir().expect("外部源目录");
    let source = seed_source(source_dir.path(), "a.png", &png_bytes());
    let app = mock_app(vault_dir.path(), WriteGate::new(None));
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    type Job = Box<dyn FnOnce() + Send + 'static>;
    let (job_tx, job_rx) = std::sync::mpsc::channel::<Job>();
    let dispatcher = std::thread::spawn(move || {
        while let Ok(job) = job_rx.recv() {
            job();
        }
    });

    let (caller_tx, caller_rx) = std::sync::mpsc::channel();
    let (dispatch_tx, dispatch_rx) = std::sync::mpsc::channel();
    let (save_response_tx, save_response_rx) = std::sync::mpsc::sync_channel(1);
    let save_webview = webview.clone();
    let source_path = source.to_string_lossy().to_string();
    job_tx
        .send(Box::new(move || {
            let caller = std::thread::current().id();
            caller_tx.send(caller).expect("caller");
            let started = Instant::now();
            save_webview.on_message(
                request(
                    "media_save",
                    serde_json::json!({ "sourcePath": source_path }),
                ),
                Box::new(move |_window, _cmd, response, _callback, _error| {
                    save_response_tx.send(response).expect("save response");
                }),
            );
            dispatch_tx
                .send(started.elapsed())
                .expect("dispatch elapsed");
        }))
        .expect("enqueue save");

    let caller = caller_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("caller");
    let wait_started = Instant::now();
    let save_thread = loop {
        if let Some(id) = *gate
            .thread
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
        {
            break id;
        }
        assert!(
            wait_started.elapsed() < Duration::from_secs(5),
            "保存应进入闸门"
        );
        std::thread::sleep(Duration::from_millis(5));
    };

    // 让同步旧实现留在阻塞段内，再向同一单线程分发队列排入轻命令。
    std::thread::sleep(Duration::from_millis(750));
    let identity_webview = webview.clone();
    let (identity_tx, identity_rx) = std::sync::mpsc::channel();
    job_tx
        .send(Box::new(move || {
            let started = Instant::now();
            let identity = tauri::test::get_ipc_response(
                &identity_webview,
                request("vault_identity", serde_json::json!({})),
            );
            identity.expect("identity");
            identity_tx
                .send(started.elapsed())
                .expect("identity elapsed");
        }))
        .expect("enqueue identity");
    let identity_during_block = identity_rx.recv_timeout(Duration::from_millis(300));

    gate.release();
    let save_response = save_response_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("save response");
    let dispatch_elapsed = dispatch_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("dispatch");
    let identity_elapsed = match identity_during_block {
        Ok(elapsed) => elapsed,
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => identity_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("identity after release"),
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
            panic!("identity dispatcher disconnected")
        }
    };
    drop(job_tx);
    dispatcher.join().expect("dispatcher");

    println!(
        "SAVE_THREAD caller={caller:?} save_thread={save_thread:?} dispatch_ms={:.3}",
        dispatch_elapsed.as_secs_f64() * 1000.0
    );
    println!(
        "SAVE_CONCURRENCY same_dispatcher_queue_identity_during_block={} identity_ms={:.3}",
        identity_during_block.is_ok(),
        identity_elapsed.as_secs_f64() * 1000.0
    );

    assert!(matches!(save_response, tauri::ipc::InvokeResponse::Ok(_)));
    assert_ne!(save_thread, caller, "media_save 不得运行在 IPC 分发线程");
    assert!(
        dispatch_elapsed < Duration::from_millis(500),
        "media_save 分发不得等待阻塞保存段：{dispatch_elapsed:?}"
    );
    assert!(
        identity_during_block.is_ok(),
        "保存阻塞期间同一分发队列上的 vault_identity 必须完成"
    );
}
