//! mock IPC 功能验证，非 p95：本组阈值（`dispatch < 500ms`、identity `300ms` 超时）
//! 只验证“不阻塞 IPC 分发线程”的功能回归，是防回归阈值，不是性能目标或真实 WebView 压测。

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::{Manager, WebviewWindowBuilder};

use super::doc_write::{WriteTestGate, WRITE_TEST_GATE};
use crate::ipc::ReadonlyReason;
use crate::vault;
use crate::vault::gate::WriteGate;

static WRITE_IPC_LOCK: Mutex<()> = Mutex::new(());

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

fn app(root: &std::path::Path, gate: WriteGate) -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::vault::commands::vault_write,
            crate::vault::commands::vault_identity
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    app.manage(vault::test_state(root.to_path_buf(), gate));
    app
}

#[test]
fn write_ipc_preserves_content_result_and_error_codes() {
    let _guard = WRITE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let temp = tempfile::tempdir().expect("临时库");
    let app = app(temp.path(), WriteGate::new(None));
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let written = tauri::test::get_ipc_response(
        &webview,
        request(
            "vault_write",
            serde_json::json!({"path": "notes/a.md", "text": "# A\n新内容", "expectedSha": null}),
        ),
    )
    .expect("write")
    .deserialize::<serde_json::Value>()
    .expect("JSON");
    assert_eq!(written["path"], "notes/a.md");
    assert_eq!(written["bytes"], "# A\n新内容".len() as u64);
    assert!(written["sha256"]
        .as_str()
        .is_some_and(|sha| sha.len() == 64));
    assert_eq!(
        std::fs::read_to_string(temp.path().join("notes/a.md")).expect("disk"),
        "# A\n新内容"
    );

    let escape = tauri::test::get_ipc_response(
        &webview,
        request(
            "vault_write",
            serde_json::json!({"path": "../escape.md", "text": "x", "expectedSha": null}),
        ),
    )
    .expect_err("路径越界必须失败");
    assert_eq!(escape["code"], "E_PATH_ESCAPE");
}

#[test]
fn readonly_write_keeps_e_readonly_and_does_not_touch_disk() {
    let _guard = WRITE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let temp = tempfile::tempdir().expect("临时库");
    std::fs::write(temp.path().join("a.md"), "before").expect("seed");
    let app = app(
        temp.path(),
        WriteGate::new(Some(ReadonlyReason::LockedByOther)),
    );
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");
    let error = tauri::test::get_ipc_response(
        &webview,
        request(
            "vault_write",
            serde_json::json!({"path": "a.md", "text": "after", "expectedSha": null}),
        ),
    )
    .expect_err("只读必须失败");
    assert_eq!(error["code"], "E_READONLY");
    assert_eq!(
        std::fs::read_to_string(temp.path().join("a.md")).unwrap(),
        "before"
    );
}

#[test]
fn write_without_doc_id_skips_history_snapshot() {
    let _guard = WRITE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let temp = tempfile::tempdir().expect("临时库");
    std::fs::write(temp.path().join("plain.md"), "没有 docId 的旧文").expect("seed");
    let app = app(temp.path(), WriteGate::new(None));
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");
    tauri::test::get_ipc_response(
        &webview,
        request(
            "vault_write",
            serde_json::json!({"path": "plain.md", "text": "新文", "expectedSha": null}),
        ),
    )
    .expect("write");
    assert!(!temp.path().join(".workbench/history").exists());
}

#[test]
fn snapshot_failure_does_not_block_vault_write_or_latch_readonly() {
    let _guard = WRITE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let temp = tempfile::tempdir().expect("临时库");
    // frontmatter 可解析但 doc id 非法：history::snapshot 会在写快照前拒绝它。
    std::fs::write(
        temp.path().join("a.md"),
        "---\ndoc: not-a-ulid\n---\n旧内容",
    )
    .expect("seed");
    let app = app(temp.path(), WriteGate::new(None));
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let response = tauri::test::get_ipc_response(
        &webview,
        request(
            "vault_write",
            serde_json::json!({"path": "a.md", "text": "新内容", "expectedSha": null}),
        ),
    );
    assert!(response.is_ok(), "快照失败不得阻塞 vault_write");
    assert_eq!(
        std::fs::read_to_string(temp.path().join("a.md")).unwrap(),
        "新内容"
    );
    let identity =
        tauri::test::get_ipc_response(&webview, request("vault_identity", serde_json::json!({})))
            .expect("identity")
            .deserialize::<serde_json::Value>()
            .expect("JSON");
    assert_eq!(identity["readonly"], false, "快照失败不得点亮只读闩锁");
}

#[test]
fn write_dispatch_does_not_wait_for_blocking_write_section() {
    let _guard = WRITE_IPC_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let _ = WRITE_TEST_GATE.set(Arc::new(WriteTestGate::new()));
    let gate = WRITE_TEST_GATE.get().expect("gate");
    let temp = tempfile::tempdir().expect("临时库");
    let app = app(temp.path(), WriteGate::new(None));
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let fallback = gate.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        fallback.release();
    });

    type Job = Box<dyn FnOnce() + Send + 'static>;
    let (job_tx, job_rx) = std::sync::mpsc::channel::<Job>();
    let dispatcher = std::thread::spawn(move || {
        while let Ok(job) = job_rx.recv() {
            job();
        }
    });

    let (caller_tx, caller_rx) = std::sync::mpsc::channel();
    let (dispatch_tx, dispatch_rx) = std::sync::mpsc::channel();
    let (write_response_tx, write_response_rx) = std::sync::mpsc::sync_channel(1);
    let write_webview = webview.clone();
    job_tx
        .send(Box::new(move || {
            let caller = std::thread::current().id();
            caller_tx.send(caller).expect("caller");
            let started = Instant::now();
            write_webview.on_message(
                request(
                    "vault_write",
                    serde_json::json!({"path": "a.md", "text": "x", "expectedSha": null}),
                ),
                Box::new(move |_window, _cmd, response, _callback, _error| {
                    write_response_tx.send(response).expect("write response");
                }),
            );
            dispatch_tx
                .send(started.elapsed())
                .expect("dispatch elapsed");
        }))
        .expect("enqueue write");

    let caller = caller_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("caller");
    let wait_started = Instant::now();
    let write_thread = loop {
        if let Some(id) = *gate
            .thread
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
        {
            break id;
        }
        assert!(
            wait_started.elapsed() < Duration::from_secs(5),
            "写入应进入闸门"
        );
        std::thread::sleep(Duration::from_millis(5));
    };

    let identity_webview = webview.clone();
    let (identity_tx, identity_rx) = std::sync::mpsc::channel();
    job_tx
        .send(Box::new(move || {
            let started = Instant::now();
            let identity = tauri::test::get_ipc_response(
                &identity_webview,
                request("vault_identity", serde_json::json!({})),
            );
            identity.expect("写入阻塞期间 vault_identity 应成功");
            identity_tx
                .send(started.elapsed())
                .expect("identity elapsed");
        }))
        .expect("enqueue identity");
    let identity_during_block = identity_rx.recv_timeout(Duration::from_millis(300));

    gate.release();
    let response = write_response_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("write response");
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
        "WRITE_THREAD caller={caller:?} write_thread={write_thread:?} dispatch_ms={:.3}",
        dispatch_elapsed.as_secs_f64() * 1000.0
    );
    println!(
        "WRITE_CONCURRENCY same_dispatcher_queue_identity_during_block={} identity_ms={:.3}",
        identity_during_block.is_ok(),
        identity_elapsed.as_secs_f64() * 1000.0
    );

    assert!(matches!(response, InvokeResponse::Ok(_)));
    assert!(
        dispatch_elapsed < Duration::from_millis(500),
        "vault_write 分发不得等待阻塞写段，实际 {dispatch_elapsed:?}"
    );
    assert_ne!(write_thread, caller, "写入不得运行在 IPC 调用/分发线程");
    assert!(
        identity_during_block.is_ok(),
        "写入阻塞期间同一分发队列上的 vault_identity 必须在 300ms 内完成"
    );
}
