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
            url: "tauri://localhost".parse().expect("URL"),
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
    fn scan_dispatches_off_the_caller_thread_and_identity_remains_responsive() {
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
            std::thread::sleep(Duration::from_secs(2));
            fallback_gate.release();
        });

        let caller = std::thread::current().id();
        let started = Instant::now();
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        webview.clone().on_message(
            request("vault_scan", serde_json::json!({})),
            Box::new(move |_window, _cmd, response, _callback, _error| {
                tx.send(response).expect("scan response");
            }),
        );
        let dispatch_elapsed = started.elapsed();

        // 等扫描进入测试闸门；同步实现此时 on_message 尚未返回，上面的耗时断言会失败。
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
        println!(
            "vault_scan caller={caller:?} scan_thread={scan_thread:?} dispatch_ms={:.3}",
            dispatch_elapsed.as_secs_f64() * 1000.0
        );

        let identity = tauri::test::get_ipc_response(
            &webview,
            request("vault_identity", serde_json::json!({})),
        );
        identity.expect("扫描阻塞期间 vault_identity 应成功");

        gate.release();
        let response = rx.recv_timeout(Duration::from_secs(5)).expect("scan 响应");
        assert!(matches!(response, tauri::ipc::InvokeResponse::Ok(_)));

        assert!(
            dispatch_elapsed < Duration::from_millis(500),
            "vault_scan 分发不得等待完整扫描，实际 {dispatch_elapsed:?}"
        );
        assert_ne!(scan_thread, caller, "扫描不得运行在 IPC 调用/分发线程");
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
