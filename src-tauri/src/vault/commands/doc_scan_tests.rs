//! mock IPC 功能验证，非 p95：本组阈值（`dispatch < 500ms`、identity `300ms` 超时）
//! 只验证 `vault_scan` / `vault_scan_page` 不阻塞 IPC 分发线程的功能回归，
//! 是防回归阈值，不是性能目标或真实 WebView 事件循环压测。

use std::sync::{Arc, Mutex};

use super::doc_scan::{
    decode_scan_cursor, encode_scan_cursor, scan_page, ScanTestGate, SCAN_TEST_GATE,
};
use crate::ipc::doc::ScanDocDto;

static IPC_SCAN_TEST_LOCK: Mutex<()> = Mutex::new(());

fn docs(count: usize) -> Vec<ScanDocDto> {
    (0..count)
        .map(|index| ScanDocDto {
            path: format!("documents/doc-{index:02}.md"),
            bytes: 4,
            sha256: format!("{index:064x}"),
            modified_ms: 1,
        })
        .collect()
}

#[test]
fn cursor_round_trip_is_opaque_offset_encoding() {
    let cursor = encode_scan_cursor(42);
    assert!(cursor.starts_with("v1."));
    assert!(!cursor.contains("42"));
    assert_eq!(decode_scan_cursor(&cursor).expect("cursor"), 42);
    for invalid in ["", "42", "v1.not-base64", "v1.bm90LWEtc2Nhbg"] {
        assert_eq!(
            decode_scan_cursor(invalid).unwrap_err().code,
            "E_INVALID_ARG"
        );
    }
}

#[test]
fn pages_cover_every_item_once_and_end_with_null_cursor() {
    let all = docs(7);
    let mut cursor = None;
    let mut collected = Vec::new();
    let mut page_sizes = Vec::new();
    let mut rounds = 0;

    loop {
        let page = scan_page(all.clone(), cursor.clone(), Some(2)).expect("page");
        page_sizes.push(page.items.len());
        collected.extend(page.items.into_iter().map(|item| item.path));
        rounds += 1;
        match page.next_cursor {
            Some(next) => {
                assert_ne!(Some(next.clone()), cursor, "游标必须推进");
                cursor = Some(next);
            }
            None => break,
        }
        assert!(rounds < 10, "分页必须终止");
    }

    assert_eq!(page_sizes, vec![2, 2, 2, 1]);
    let expected: Vec<String> = all.iter().map(|item| item.path.clone()).collect();
    assert_eq!(collected, expected, "全程不得重复、遗漏或改变顺序");
}

#[cfg(test)]
mod ipc_tests {
    use std::time::{Duration, Instant};

    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::{Manager, WebviewWindowBuilder};

    use super::*;
    use crate::vault;
    use crate::vault::gate::WriteGate;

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

    fn mock_app(root: &std::path::Path) -> tauri::App<tauri::test::MockRuntime> {
        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![
                crate::vault::commands::vault_scan,
                crate::vault::commands::vault_scan_page,
                crate::vault::commands::vault_identity
            ])
            .build(mock_context(noop_assets()))
            .expect("mock app");
        app.manage(vault::test_state(root.to_path_buf(), WriteGate::new(None)));
        app
    }

    #[test]
    fn scan_page_ipc_matches_full_scan_without_gaps_or_duplicates() {
        let _guard = IPC_SCAN_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let temp = tempfile::tempdir().expect("临时库");
        for index in 0..7 {
            let path = temp.path().join(format!("doc-{index:02}.md"));
            std::fs::write(path, format!("# {index}")).expect("seed");
        }
        let app = mock_app(temp.path());
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("mock webview");

        let full =
            tauri::test::get_ipc_response(&webview, request("vault_scan", serde_json::json!({})))
                .expect("整表 scan")
                .deserialize::<serde_json::Value>()
                .expect("JSON");
        let full = full.as_array().expect("整表数组");

        let mut cursor = None;
        let mut pages = 0;
        let mut collected = Vec::new();
        loop {
            let response = tauri::test::get_ipc_response(
                &webview,
                request(
                    "vault_scan_page",
                    serde_json::json!({"cursor": cursor, "limit": 2}),
                ),
            )
            .expect("scan page")
            .deserialize::<serde_json::Value>()
            .expect("JSON");
            let items = response["items"].as_array().expect("items");
            assert!(items.len() <= 2);
            collected.extend(items.iter().cloned());
            pages += 1;
            match response["nextCursor"].as_str() {
                Some(next) => cursor = Some(next.to_string()),
                None => {
                    assert!(response["nextCursor"].is_null(), "末页必须为 null");
                    break;
                }
            }
            assert!(pages < 10);
        }
        assert_eq!(pages, 4);
        assert_eq!(collected.len(), 7);
        assert_eq!(collected.len(), full.len());
        assert_eq!(&collected, full, "分页拼接必须与整表逐字段一致");
    }

    #[test]
    fn scan_and_page_dispatch_off_the_caller_and_identity_remains_responsive() {
        let _guard = IPC_SCAN_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _ = SCAN_TEST_GATE.set(Arc::new(ScanTestGate::new()));
        let gate = SCAN_TEST_GATE.get().expect("gate");

        let temp = tempfile::tempdir().expect("临时库");
        std::fs::write(temp.path().join("a.md"), "# A").expect("seed");
        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![
                crate::vault::commands::vault_scan,
                crate::vault::commands::vault_scan_page,
                crate::vault::commands::vault_identity
            ])
            .build(mock_context(noop_assets()))
            .expect("mock app");
        app.manage(vault::test_state(
            temp.path().to_path_buf(),
            WriteGate::new(None),
        ));
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("mock webview");

        let fallback_gate = gate.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(5));
            fallback_gate.release();
        });

        type Job = Box<dyn FnOnce() + Send + 'static>;
        let (job_tx, job_rx) = std::sync::mpsc::channel::<Job>();
        let dispatcher = std::thread::spawn(move || {
            while let Ok(job) = job_rx.recv() {
                job();
            }
        });

        let (caller_tx, caller_rx) = std::sync::mpsc::channel();
        let (scan_dispatch_tx, scan_dispatch_rx) = std::sync::mpsc::channel();
        let (scan_response_tx, scan_response_rx) = std::sync::mpsc::sync_channel(1);
        let scan_webview = webview.clone();
        job_tx
            .send(Box::new(move || {
                caller_tx.send(std::thread::current().id()).expect("caller");
                let started = Instant::now();
                scan_webview.on_message(
                    request("vault_scan", serde_json::json!({})),
                    Box::new(move |_window, _cmd, response, _callback, _error| {
                        scan_response_tx.send(response).expect("scan response");
                    }),
                );
                scan_dispatch_tx
                    .send(started.elapsed())
                    .expect("scan dispatch elapsed");
            }))
            .expect("enqueue scan");
        let caller = caller_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("caller");

        let wait_started = Instant::now();
        let scan_thread = loop {
            if let Some(thread_id) = *gate
                .thread
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
            {
                break thread_id;
            }
            assert!(
                wait_started.elapsed() < Duration::from_secs(5),
                "扫描应进入测试闸门"
            );
            std::thread::sleep(Duration::from_millis(5));
        };

        let (page_dispatch_tx, page_dispatch_rx) = std::sync::mpsc::channel();
        let (page_response_tx, page_response_rx) = std::sync::mpsc::sync_channel(1);
        let page_webview = webview.clone();
        job_tx
            .send(Box::new(move || {
                let started = Instant::now();
                page_webview.on_message(
                    request(
                        "vault_scan_page",
                        serde_json::json!({"cursor": null, "limit": 2}),
                    ),
                    Box::new(move |_window, _cmd, response, _callback, _error| {
                        page_response_tx.send(response).expect("page response");
                    }),
                );
                page_dispatch_tx
                    .send(started.elapsed())
                    .expect("page dispatch elapsed");
            }))
            .expect("enqueue scan page");

        // scan 仍阻塞在闸门内，因此 page 进入后必然使用另一个阻塞 worker。
        let page_wait_started = Instant::now();
        let page_thread = loop {
            let thread_id = (*gate
                .thread
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()))
            .expect("page 应进入测试闸门");
            if thread_id != scan_thread {
                break thread_id;
            }
            assert!(
                page_wait_started.elapsed() < Duration::from_secs(5),
                "scan_page 应独立进入测试闸门"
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
                identity.expect("扫描阻塞期间 vault_identity 应成功");
                identity_tx
                    .send(started.elapsed())
                    .expect("identity elapsed");
            }))
            .expect("enqueue identity");
        let identity_during_block = identity_rx.recv_timeout(Duration::from_millis(300));

        gate.release();
        let scan_response = scan_response_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("scan 响应");
        let page_response = page_response_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("page 响应");
        let scan_dispatch = scan_dispatch_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("scan dispatch");
        let page_dispatch = page_dispatch_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("page dispatch");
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
            "SCAN_THREAD command=vault_scan caller={caller:?} worker={scan_thread:?} dispatch_ms={:.3}",
            scan_dispatch.as_secs_f64() * 1000.0
        );
        println!(
            "SCAN_THREAD command=vault_scan_page caller={caller:?} worker={page_thread:?} dispatch_ms={:.3}",
            page_dispatch.as_secs_f64() * 1000.0
        );
        println!(
            "SCAN_CONCURRENCY same_dispatcher_queue_identity_during_block={} identity_ms={:.3}",
            identity_during_block.is_ok(),
            identity_elapsed.as_secs_f64() * 1000.0
        );

        assert!(matches!(scan_response, tauri::ipc::InvokeResponse::Ok(_)));
        assert!(matches!(page_response, tauri::ipc::InvokeResponse::Ok(_)));
        assert_ne!(scan_thread, caller, "vault_scan 不得运行在分发线程");
        assert_ne!(page_thread, caller, "vault_scan_page 不得运行在分发线程");
        assert!(
            scan_dispatch < Duration::from_millis(500),
            "vault_scan 分发不得等待完整扫描，实际 {scan_dispatch:?}"
        );
        assert!(
            page_dispatch < Duration::from_millis(500),
            "vault_scan_page 分发不得等待完整扫描，实际 {page_dispatch:?}"
        );
        assert!(
            identity_during_block.is_ok(),
            "扫描阻塞期间同一分发队列上的 vault_identity 必须在 300ms 内完成"
        );
    }
}

#[test]
fn no_limit_remains_full_table_and_limit_validation_is_stable() {
    let all = docs(7);
    let full = scan_page(all.clone(), None, None).expect("default limit");
    assert_eq!(full.items.len(), 7);
    assert_eq!(full.next_cursor, None);

    for limit in [0, 501] {
        assert_eq!(
            scan_page(all.clone(), None, Some(limit)).unwrap_err().code,
            "E_INVALID_ARG"
        );
    }
    assert_eq!(
        scan_page(all, Some(encode_scan_cursor(8)), Some(2))
            .unwrap_err()
            .code,
        "E_INVALID_ARG"
    );
}
