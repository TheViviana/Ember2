//! mock IPC 功能验证，非 p95：本组阈值（`dispatch < 500ms`、identity `300ms` 超时）
//! 只验证“不阻塞 IPC 分发线程”的功能回归，是防回归阈值，不是性能目标或真实 WebView 压测。

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::test_support;
use super::*;
use crate::recall::embed::{Embedder, ENGINE_LEXICAL, LEXICAL_DIM};
use crate::recall::store::{DocMeta, Manifest, SCHEMA_VERSION};

static FIXTURE_TEST_LOCK: Mutex<()> = Mutex::new(());

fn fixture_test_guard() -> std::sync::MutexGuard<'static, ()> {
    FIXTURE_TEST_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

struct CountingEmbedder {
    query_calls: AtomicUsize,
    query_started: Option<Arc<std::sync::mpsc::Sender<()>>>,
    release_query: Option<Arc<(Mutex<bool>, std::sync::Condvar)>>,
    observed_thread: Option<Arc<Mutex<Option<std::thread::ThreadId>>>>,
}

impl CountingEmbedder {
    fn new() -> Self {
        Self {
            query_calls: AtomicUsize::new(0),
            query_started: None,
            release_query: None,
            observed_thread: None,
        }
    }

    fn query_calls(&self) -> usize {
        self.query_calls.load(AtomicOrdering::SeqCst)
    }
}

impl Embedder for CountingEmbedder {
    fn id(&self) -> &'static str {
        ENGINE_LEXICAL
    }

    fn dim(&self) -> usize {
        LEXICAL_DIM
    }

    fn embed(&self, _texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        Ok(vec![vec![0.0; LEXICAL_DIM]; _texts.len()])
    }

    fn embed_query(&self, _text: &str) -> Result<Vec<f32>, String> {
        self.query_calls.fetch_add(1, AtomicOrdering::SeqCst);
        if let Some(observed_thread) = &self.observed_thread {
            *observed_thread
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) =
                Some(std::thread::current().id());
        }
        if let Some(started) = &self.query_started {
            started.send(()).expect("通知测试查询已开始");
        }
        if let Some(release) = &self.release_query {
            let (done, condvar) = &**release;
            let guard = done.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let _guard = condvar
                .wait_timeout_while(guard, Duration::from_secs(10), |done| !*done)
                .expect("等待查询释放");
        }
        Ok(vec![1.0; LEXICAL_DIM])
    }
}

fn loaded_index() -> store::LoadedIndex {
    let chunk = Chunk {
        id: "chunk-1".to_string(),
        doc_path: "notes/a.md".to_string(),
        title: "A".to_string(),
        heading: String::new(),
        text: "可检索正文".to_string(),
        start_line: 1,
        end_line: 1,
    };
    let mut docs = BTreeMap::new();
    docs.insert(
        chunk.doc_path.clone(),
        DocMeta {
            sha256: "a".repeat(64),
            bytes: 12,
            modified_ms: 1,
            chunk_count: 1,
            title: chunk.title.clone(),
        },
    );
    store::LoadedIndex {
        manifest: Manifest {
            schema_version: SCHEMA_VERSION,
            engine: ENGINE_LEXICAL.to_string(),
            dim: LEXICAL_DIM,
            model_id: format!("{ENGINE_LEXICAL}:{LEXICAL_DIM}"),
            built_at_ms: 1,
            docs,
        },
        chunks: vec![chunk],
        vectors: vec![vec![1.0; LEXICAL_DIM]],
    }
}

#[test]
fn repeated_queries_embed_each_time_and_reuse_loaded_index() {
    let _fixture_guard = fixture_test_guard();
    test_support::install_fixture(loaded_index());
    let recall = RecallState::new();
    let embedder = Arc::new(CountingEmbedder::new());
    recall.install_embedder_for_test(ENGINE_LEXICAL, embedder.clone());

    let first = search_from_disk(
        Path::new("unused"),
        &recall,
        "第一次查询".to_string(),
        Some(12),
    )
    .expect("第一次检索");
    let after_first_loads = test_support::load_calls();
    let after_first_query_embeds = embedder.query_calls();
    let second = search_from_disk(
        Path::new("unused"),
        &recall,
        "第二次查询".to_string(),
        Some(12),
    )
    .expect("第二次检索");

    assert_eq!(first.results.len(), 1);
    assert_eq!(second.results.len(), 1);
    assert_eq!(after_first_loads, 1, "首次查询必须加载一次索引");
    assert_eq!(after_first_query_embeds, 1, "第一次查询应编码一次");
    let second_query_embeds = embedder.query_calls() - after_first_query_embeds;
    assert_eq!(second_query_embeds, 1, "第二次查询仍应编码一次");

    // P1-03 回归护栏：第二次查询应复用内存索引，不得再次 store::load。
    let second_query_loads = test_support::load_calls() - after_first_loads;
    assert_eq!(
        second_query_loads, 0,
        "第二次查询不得再次 store::load（未实现缓存时为 1）"
    );
}

#[test]
fn manifest_change_is_the_only_index_invalidation_signal() {
    let _fixture_guard = fixture_test_guard();
    test_support::install_fixture(loaded_index());
    let recall = RecallState::new();
    let embedder = Arc::new(CountingEmbedder::new());
    recall.install_embedder_for_test(ENGINE_LEXICAL, embedder);

    for _ in 0..2 {
        search_from_disk(Path::new("unused"), &recall, "查询".to_string(), Some(12)).expect("检索");
    }
    assert_eq!(test_support::load_calls(), 1, "第二次应命中缓存");

    test_support::change_manifest_built_at(2);
    search_from_disk(
        Path::new("unused"),
        &recall,
        "manifest 已变化".to_string(),
        Some(12),
    )
    .expect("变更后检索");
    assert_eq!(test_support::load_calls(), 2, "manifest 变化必须重载");

    search_from_disk(
        Path::new("unused"),
        &recall,
        "manifest 未再变化".to_string(),
        Some(12),
    )
    .expect("再次检索");
    assert_eq!(test_support::load_calls(), 2, "新指纹命中后不得重复 load");
}

mod ipc_thread_tests {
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

    #[test]
    fn search_does_not_block_ipc_dispatch_thread() {
        let _fixture_guard = fixture_test_guard();
        test_support::install_fixture(loaded_index());
        let temp = tempfile::tempdir().expect("临时库");

        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![
                recall_search,
                crate::vault::commands::vault_identity
            ])
            .build(mock_context(noop_assets()))
            .expect("mock Tauri app");
        app.manage(vault::test_state(
            temp.path().to_path_buf(),
            WriteGate::new(None),
        ));
        let recall = RecallState::new();
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let release = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
        let query_thread = Arc::new(Mutex::new(None));
        let mut embedder = CountingEmbedder::new();
        embedder.query_started = Some(Arc::new(started_tx));
        embedder.release_query = Some(release.clone());
        embedder.observed_thread = Some(query_thread.clone());
        let embedder = Arc::new(embedder);
        recall.install_embedder_for_test(ENGINE_LEXICAL, embedder.clone());
        app.manage(recall);

        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("mock webview");

        // 红测保护：即使同步实现阻塞在 embed_query，也不能让测试永久挂起。
        let fallback_release = release.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(2));
            let (done, condvar) = &*fallback_release;
            *done.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = true;
            condvar.notify_all();
        });

        let (response_tx, response_rx) = std::sync::mpsc::sync_channel(1);
        let caller_thread_id = std::thread::current().id();
        let dispatch_started = Instant::now();
        webview.clone().on_message(
            request(
                "recall_search",
                serde_json::json!({"query": "并发查询", "limit": 12}),
            ),
            Box::new(move |_window, _cmd, response, _callback, _error| {
                response_tx.send(response).expect("发送检索响应");
            }),
        );
        let dispatch_elapsed = dispatch_started.elapsed();

        started_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("embedder 应进入查询编码");
        let query_thread_id = query_thread
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .expect("已记录查询线程");
        println!(
            "recall_search caller={caller_thread_id:?} query_thread={query_thread_id:?} dispatch_return_ms={:.3}",
            dispatch_elapsed.as_secs_f64() * 1000.0
        );

        // 异步实现此时仍卡住 embed_query；同一调用线程上的轻命令必须能完成。
        let identity_started = Instant::now();
        let identity = tauri::test::get_ipc_response(
            &webview,
            request("vault_identity", serde_json::json!({})),
        );
        let identity_elapsed = identity_started.elapsed();
        identity.expect("轻命令应成功返回");
        println!(
            "vault_identity elapsed_ms={:.3}",
            identity_elapsed.as_secs_f64() * 1000.0
        );

        {
            let (done, condvar) = &*release;
            let mut done = done.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            *done = true;
            condvar.notify_all();
        }
        let _response = response_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("检索命令最终应响应");

        assert!(
            dispatch_elapsed < Duration::from_millis(500),
            "recall_search 分发调用不得等待阻塞查询段，实际 {dispatch_elapsed:?}"
        );
        assert!(
            identity_elapsed < Duration::from_millis(500),
            "检索阻塞期间轻命令仍应及时响应，实际 {identity_elapsed:?}"
        );
        assert_ne!(
            query_thread_id, caller_thread_id,
            "查询编码不得运行在 IPC 调用/分发线程"
        );
        assert_eq!(embedder.query_calls(), 1);
        assert_eq!(test_support::load_calls(), 1);
    }
}

#[test]
fn recall_join_error_maps_to_e_io() {
    // 仅验证映射函数对合成错误的处理；真实 JoinError 的端到端注入不在本用例范围。
    let error = recall_join_error("synthetic join failure");
    assert_eq!(error.code, "E_IO");
    assert_ne!(error.code, "E_RECALL_CORRUPT");
    assert!(error.message.contains("检索阻塞任务未能执行"));
    assert!(error.message.contains("synthetic join failure"));
}

#[test]
fn search_loaded_engine_or_dim_mismatch_stays_recall_corrupt() {
    for mismatch in ["engine", "dim"] {
        let mut loaded = loaded_index();
        if mismatch == "engine" {
            loaded.manifest.engine = "other-engine".to_string();
        } else {
            loaded.manifest.dim += 1;
        }
        let recall = RecallState::new();

        let error = search_loaded(loaded, &recall, "查询".to_string(), Some(12))
            .expect_err("引擎/维度不匹配仍必须按索引损坏处理");
        assert_eq!(error.code, "E_RECALL_CORRUPT", "{mismatch}");
        assert!(error.message.contains("索引引擎与当前模型不一致"));
    }
}

#[test]
fn snippet_collapses_whitespace_and_truncates_by_char() {
    assert_eq!(snippet("  甲\n\n\t乙   丙  "), "甲 乙 丙");
    let text = "汉".repeat(300);
    let short = snippet(&text);
    assert_eq!(short.chars().count(), 160);
    // 超出部分必须按字符边界截断，不能切坏 UTF-8。
    assert!(std::str::from_utf8(short.as_bytes()).is_ok());
}

#[test]
fn dot_of_identical_unit_vectors_is_one() {
    let vector = vec![0.6f32, 0.8];
    assert!((dot(&vector, &vector) - 1.0).abs() < 1e-6);
}
