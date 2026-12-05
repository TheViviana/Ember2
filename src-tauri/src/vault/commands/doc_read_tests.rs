//! mock IPC 功能验证，非 p95：本组阈值（`dispatch < 500ms`、identity `300ms` 超时）
//! 只验证“不阻塞 IPC 分发线程”的功能回归，是防回归阈值，不是性能目标或真实 WebView 压测。

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::{Manager, WebviewWindowBuilder};

use super::doc_read::{ReadTestGate, READ_TEST_GATE};
use crate::vault;
use crate::vault::atomic::hex_sha256;
use crate::vault::constants::MAX_DOC_BYTES;
use crate::vault::gate::WriteGate;

static READ_IPC_LOCK: Mutex<()> = Mutex::new(());

fn request(command: &str, body: serde_json::Value) -> tauri::webview::InvokeRequest {
    tauri::webview::InvokeRequest {
        cmd: command.to_string(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        // Windows WebView2 的本地来源是 http://tauri.localhost；固定写成
        // tauri://localhost 会被 Tauri ACL 当作 remote origin 而拒绝调用。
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

fn mock_app(root: &std::path::Path) -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::vault::commands::vault_read,
            crate::vault::commands::vault_identity
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    app.manage(vault::test_state(root.to_path_buf(), WriteGate::new(None)));
    app
}

fn read(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    path: &str,
) -> Result<serde_json::Value, serde_json::Value> {
    tauri::test::get_ipc_response(
        webview,
        request("vault_read", serde_json::json!({ "path": path })),
    )
    .map(|response| {
        response
            .deserialize::<serde_json::Value>()
            .expect("ReadDocDto JSON")
    })
}

fn payload_digest(payload: &serde_json::Value) -> String {
    let bytes = serde_json::to_vec(payload).expect("serialize payload");
    hex_sha256(&bytes)
}

fn set_fixed_mtime(path: &std::path::Path) {
    let file = std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .expect("open for mtime");
    file.set_times(
        std::fs::FileTimes::new()
            .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000)),
    )
    .expect("fixed mtime");
}

#[test]
fn repeated_reads_preserve_dto_fields_order_and_error_payloads() {
    let _guard = READ_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let temp = tempfile::tempdir().expect("临时库");
    std::fs::create_dir_all(temp.path().join("documents")).expect("documents");
    let alpha = "# Alpha\n[[b]]\n";
    let beta = "# Beta\nplain\n";
    std::fs::write(temp.path().join("documents/a.md"), alpha).expect("seed a");
    std::fs::write(temp.path().join("documents/b.md"), beta).expect("seed b");
    std::fs::write(temp.path().join("bad.md"), [0xff, 0xfe, 0x00]).expect("seed bad");
    std::fs::create_dir(temp.path().join("folder.md")).expect("seed folder");
    set_fixed_mtime(&temp.path().join("documents/a.md"));
    set_fixed_mtime(&temp.path().join("documents/b.md"));

    let app = mock_app(temp.path());
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let first_a = read(&webview, "documents/a.md").expect("read a");
    assert_eq!(
        first_a,
        serde_json::json!({
            "path": "documents/a.md",
            "text": alpha,
            "bytes": alpha.len() as u64,
            "sha256": hex_sha256(alpha.as_bytes()),
            "modifiedMs": 1_700_000_000_000u64,
        })
    );
    let first_b = read(&webview, "documents/b.md").expect("read b");
    assert_eq!(first_b["path"], "documents/b.md");
    assert_eq!(first_b["text"], beta);
    assert_eq!(first_b["bytes"], beta.len() as u64);
    assert_eq!(first_b["sha256"], hex_sha256(beta.as_bytes()));
    assert_eq!(first_b["modifiedMs"], 1_700_000_000_000u64);

    // 链接索引式同进程逐路径读取：重复读取必须逐字段稳定，顺序由调用方保持。
    let sequence = ["documents/b.md", "documents/a.md", "documents/b.md"];
    let mut expected = Vec::new();
    for path in sequence {
        let payload = read(&webview, path).expect("batch-style read");
        println!("READ_PAYLOAD ok {path} {}", payload_digest(&payload));
        expected.push(payload);
    }
    let repeated = read(&webview, "documents/b.md").expect("repeat b");
    assert_eq!(repeated, expected[0]);
    assert_eq!(expected[2], expected[0]);
    assert_eq!(expected[1], first_a);

    for (path, code) in [
        ("missing.md", "E_NOT_FOUND"),
        ("../escape.md", "E_PATH_ESCAPE"),
        ("bad.md", "E_INVALID_ARG"),
        ("folder.md", "E_NOT_FOUND"),
        ("", "E_INVALID_ARG"),
    ] {
        let error = read(&webview, path).expect_err("read must fail");
        assert_eq!(error["code"], code, "path={path}");
        println!("READ_PAYLOAD err {path} {}", payload_digest(&error));
    }
}

#[test]
fn read_keeps_existing_large_file_behavior_without_new_limit() {
    let _guard = READ_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let temp = tempfile::tempdir().expect("临时库");
    let text = "a".repeat(MAX_DOC_BYTES as usize + 1);
    std::fs::write(temp.path().join("large.md"), text.as_bytes()).expect("seed large");
    let app = mock_app(temp.path());
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let payload = read(&webview, "large.md").expect("现有 doc::read 不拒绝超大文本");
    assert_eq!(payload["bytes"], text.len() as u64);
    assert_eq!(payload["sha256"], hex_sha256(text.as_bytes()));
    assert_eq!(payload["text"].as_str().map(str::len), Some(text.len()));
}

#[test]
fn read_dispatch_does_not_wait_and_light_command_proceeds_on_same_queue() {
    let _guard = READ_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let _ = READ_TEST_GATE.set(Arc::new(ReadTestGate::new()));
    let gate = READ_TEST_GATE.get().expect("gate");
    let temp = tempfile::tempdir().expect("临时库");
    std::fs::write(temp.path().join("a.md"), "# A").expect("seed");
    let app = mock_app(temp.path());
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
    let (read_response_tx, read_response_rx) = std::sync::mpsc::sync_channel(1);
    let read_webview = webview.clone();
    job_tx
        .send(Box::new(move || {
            let caller = std::thread::current().id();
            caller_tx.send(caller).expect("caller");
            let started = Instant::now();
            read_webview.on_message(
                request("vault_read", serde_json::json!({ "path": "a.md" })),
                Box::new(move |_window, _cmd, response, _callback, _error| {
                    read_response_tx.send(response).expect("read response");
                }),
            );
            dispatch_tx
                .send(started.elapsed())
                .expect("dispatch elapsed");
        }))
        .expect("enqueue read");

    let caller = caller_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("caller");
    let wait_started = Instant::now();
    let read_thread = loop {
        if let Some(id) = *gate
            .thread
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
        {
            break id;
        }
        assert!(
            wait_started.elapsed() < Duration::from_secs(5),
            "读取应进入闸门"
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
    let read_response = read_response_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("read response");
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
        "READ_THREAD caller={caller:?} read_thread={read_thread:?} dispatch_ms={:.3}",
        dispatch_elapsed.as_secs_f64() * 1000.0
    );
    println!(
        "READ_CONCURRENCY same_dispatcher_queue_identity_during_block={} identity_ms={:.3}",
        identity_during_block.is_ok(),
        identity_elapsed.as_secs_f64() * 1000.0
    );

    assert!(matches!(read_response, tauri::ipc::InvokeResponse::Ok(_)));
    let thread_ok = read_thread != caller;
    let dispatch_ok = dispatch_elapsed < Duration::from_millis(500);
    assert!(thread_ok, "vault_read 不得运行在 IPC 分发线程");
    assert!(
        dispatch_ok,
        "vault_read 分发不得等待阻塞读段：{dispatch_elapsed:?}"
    );
    assert!(
        identity_during_block.is_ok(),
        "读取阻塞期间同一分发队列上的 vault_identity 必须完成"
    );
}
