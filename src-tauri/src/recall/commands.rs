//! 全局检索 IPC 命令与 DTO。

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Instant;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::ipc::{ErrorPayload, VaultError};
use crate::recall::chunk::Chunk;
use crate::recall::embed;
use crate::recall::pipeline;
use crate::recall::state::{EngineInfo, Job, RecallState};
use crate::recall::store;
use crate::vault::scan;
use crate::vault::VaultState;

/// 构建进度。
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecallProgressDto {
    pub done: usize,
    pub total: usize,
}

/// `recall_status` 响应。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecallStatusDto {
    pub state: String,
    pub engine: String,
    pub dim: usize,
    pub docs_total: usize,
    pub docs_indexed: usize,
    pub stale_docs: usize,
    pub built_at_ms: Option<u64>,
    pub progress: Option<RecallProgressDto>,
    pub error: Option<String>,
    pub model_available: bool,
    pub rebuild_required: bool,
}

/// `recall_build` 响应：后台线程起好即返回。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecallBuildDto {
    pub started: bool,
    pub reason: Option<String>,
}

/// 单条检索证据。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecallEvidenceDto {
    pub chunk_id: String,
    pub doc_path: String,
    pub title: String,
    pub heading: Option<String>,
    pub snippet: String,
    pub score: f32,
}

/// `recall_search` 响应。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecallSearchDto {
    pub results: Vec<RecallEvidenceDto>,
    pub took_ms: u64,
    pub engine: String,
}

/// `recall_engine` 响应。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecallEngineDto {
    pub engine: String,
    pub dim: usize,
    pub model_available: bool,
}

/// 当前库上下文：命令先复制这一段，再释放 `VaultState` 读锁。
struct SessionCtx {
    root: PathBuf,
    vault_id: String,
}

fn session_ctx(state: &VaultState) -> Result<SessionCtx, ErrorPayload> {
    let slot = state.read();
    if let Some(failure) = &slot.session.failure {
        return Err(failure.clone());
    }
    let identity = slot
        .session
        .identity
        .as_ref()
        .ok_or_else(|| ErrorPayload::from(VaultError::NotFound))?;
    Ok(SessionCtx {
        root: slot.session.root.clone(),
        vault_id: identity.vault_id.clone(),
    })
}

#[tauri::command]
pub fn recall_status(
    state: State<'_, VaultState>,
    recall: State<'_, RecallState>,
) -> Result<RecallStatusDto, ErrorPayload> {
    let ctx = session_ctx(&state)?;
    let info = recall.engine_info();
    let job = recall.snapshot(&ctx.vault_id);
    if let Some(job) = job.as_ref().filter(|snapshot| snapshot.running) {
        return Ok(RecallStatusDto {
            state: "building".to_string(),
            engine: info.engine,
            dim: info.dim,
            docs_total: job.progress.total,
            docs_indexed: job.progress.done,
            stale_docs: 0,
            built_at_ms: None,
            progress: Some(RecallProgressDto {
                done: job.progress.done,
                total: job.progress.total,
            }),
            error: None,
            model_available: info.model_available,
            rebuild_required: false,
        });
    }
    let job_error = job.and_then(|snapshot| snapshot.error);
    status_from_disk(&ctx, &info, job_error)
}

fn status_from_disk(
    ctx: &SessionCtx,
    info: &EngineInfo,
    job_error: Option<String>,
) -> Result<RecallStatusDto, ErrorPayload> {
    let index_dir = store::index_dir(&ctx.vault_id);
    let loaded = match store::load(&index_dir) {
        Ok(value) => value,
        Err(error) => {
            return Ok(RecallStatusDto {
                state: "error".to_string(),
                engine: info.engine.clone(),
                dim: info.dim,
                docs_total: 0,
                docs_indexed: 0,
                stale_docs: 0,
                built_at_ms: None,
                progress: None,
                error: Some(error.to_string()),
                model_available: info.model_available,
                rebuild_required: true,
            });
        }
    };
    let Some(loaded) = loaded else {
        let state = if job_error.is_some() {
            "error"
        } else {
            "missing"
        };
        return Ok(RecallStatusDto {
            state: state.to_string(),
            engine: info.engine.clone(),
            dim: info.dim,
            docs_total: 0,
            docs_indexed: 0,
            stale_docs: 0,
            built_at_ms: None,
            progress: None,
            error: job_error,
            model_available: info.model_available,
            rebuild_required: false,
        });
    };

    let scan = scan::scan_meta(&ctx.root).map_err(ErrorPayload::from)?;
    let mut stale = 0usize;
    let mut seen: HashSet<&str> = HashSet::with_capacity(scan.len());
    for doc in &scan {
        seen.insert(doc.path.as_str());
        match loaded.manifest.docs.get(&doc.path) {
            Some(meta) if meta.bytes == doc.bytes && meta.modified_ms == doc.modified_ms => {}
            _ => stale += 1,
        }
    }
    for path in loaded.manifest.docs.keys() {
        if !seen.contains(path.as_str()) {
            stale += 1;
        }
    }
    let engine_mismatch = loaded.manifest.engine != info.engine || loaded.manifest.dim != info.dim;
    Ok(RecallStatusDto {
        state: if stale > 0 || engine_mismatch {
            "stale".to_string()
        } else {
            "ready".to_string()
        },
        engine: info.engine.clone(),
        dim: info.dim,
        docs_total: scan.len(),
        docs_indexed: loaded.manifest.docs.len(),
        stale_docs: stale,
        built_at_ms: Some(loaded.manifest.built_at_ms),
        progress: None,
        error: job_error,
        model_available: info.model_available,
        rebuild_required: engine_mismatch,
    })
}

#[tauri::command]
pub fn recall_build(
    app: AppHandle,
    state: State<'_, VaultState>,
    recall: State<'_, RecallState>,
) -> Result<RecallBuildDto, ErrorPayload> {
    let ctx = session_ctx(&state)?;
    let Some(job) = recall.start_job(&ctx.vault_id) else {
        return Ok(RecallBuildDto {
            started: false,
            reason: Some("已在构建".to_string()),
        });
    };
    let index_dir = store::index_dir(&ctx.vault_id);
    let engine = recall.engine_info().engine;
    let root = ctx.root;
    std::thread::spawn(move || run_build(app, root, index_dir, engine, job));
    Ok(RecallBuildDto {
        started: true,
        reason: None,
    })
}

/// 后台构建：任何失败都写进 job，绝不让 done 永远停在 false。
fn run_build(app: AppHandle, root: PathBuf, index_dir: PathBuf, engine: String, job: Job) {
    let cancel = job.cancel.clone();
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let recall = app.state::<RecallState>();
        let embedder = recall.embedder(&engine)?;
        pipeline::build(
            &root,
            &index_dir,
            embedder.as_ref(),
            &job.cancel,
            &job.progress,
        )
        .map_err(|error| error.to_string())
    }));
    match outcome {
        Ok(Ok(report)) => {
            tracing::info!(
                target: "recall",
                docs = report.docs_indexed,
                chunks = report.chunks,
                errors = report.errors.len(),
                "检索索引构建完成"
            );
            job.finish(None);
        }
        Ok(Err(message)) => {
            if cancel.load(Ordering::SeqCst) {
                job.finish(None);
            } else {
                tracing::warn!(target: "recall", message = %message, "检索索引构建失败");
                job.finish(Some(message));
            }
        }
        Err(_) => job.finish(Some("检索构建线程异常退出".to_string())),
    }
}

#[tauri::command]
pub fn recall_cancel(recall: State<'_, RecallState>) -> Result<(), ErrorPayload> {
    recall.cancel();
    Ok(())
}

#[tauri::command]
pub fn recall_engine(app: AppHandle) -> RecallEngineDto {
    let (engine, dim, model_available, _) = embed::resolve_engine(&app);
    RecallEngineDto {
        engine,
        dim,
        model_available,
    }
}

#[tauri::command]
pub fn recall_search(
    state: State<'_, VaultState>,
    recall: State<'_, RecallState>,
    query: String,
    limit: Option<usize>,
) -> Result<RecallSearchDto, ErrorPayload> {
    let ctx = session_ctx(&state)?;
    let index_dir = store::index_dir(&ctx.vault_id);
    search_from_disk(&index_dir, &recall, query, limit)
}

/// 从磁盘加载索引并执行检索。抽成独立函数便于计数与注入测试，不改变 IPC 边界。
fn search_from_disk(
    index_dir: &Path,
    recall: &RecallState,
    query: String,
    limit: Option<usize>,
) -> Result<RecallSearchDto, ErrorPayload> {
    let loaded = load_index_for_search(index_dir)?;
    search_loaded(loaded, recall, query, limit)
}

#[cfg(not(test))]
fn load_index_for_search(index_dir: &Path) -> Result<store::LoadedIndex, ErrorPayload> {
    store::load(index_dir)
        .map_err(ErrorPayload::from)?
        .ok_or_else(|| ErrorPayload::from(VaultError::RecallNotIndexed))
}

#[cfg(test)]
fn load_index_for_search(index_dir: &Path) -> Result<store::LoadedIndex, ErrorPayload> {
    test_support::load_index(index_dir)
}

fn search_loaded(
    loaded: store::LoadedIndex,
    recall: &RecallState,
    query: String,
    limit: Option<usize>,
) -> Result<RecallSearchDto, ErrorPayload> {
    let info = recall.engine_info();
    if loaded.manifest.engine != info.engine || loaded.manifest.dim != info.dim {
        return Err(ErrorPayload::from(VaultError::RecallCorrupt(
            "索引引擎与当前模型不一致，请重建索引".to_string(),
        )));
    }

    let started = Instant::now();
    let embedder = recall
        .embedder(&loaded.manifest.engine)
        .map_err(|message| {
            ErrorPayload::from(VaultError::RecallCorrupt(format!(
                "无法加载嵌入模型：{message}"
            )))
        })?;
    let query_vector = embedder.embed_query(&query).map_err(|message| {
        ErrorPayload::from(VaultError::RecallCorrupt(format!(
            "查询向量生成失败：{message}"
        )))
    })?;
    if query_vector.len() != loaded.manifest.dim {
        return Err(ErrorPayload::from(VaultError::RecallCorrupt(format!(
            "查询向量维度 {} 与索引 {} 不一致",
            query_vector.len(),
            loaded.manifest.dim
        ))));
    }

    let limit = limit.unwrap_or(12).clamp(1, 50);
    let mut scored: Vec<(usize, f32)> = loaded
        .vectors
        .iter()
        .enumerate()
        .map(|(row, vector)| (row, dot(&query_vector, vector)))
        .collect();
    scored.sort_by(|left, right| right.1.total_cmp(&left.1));
    let results: Vec<RecallEvidenceDto> = scored
        .into_iter()
        .take(limit)
        .map(|(row, score)| evidence(&loaded.chunks[row], score))
        .collect();
    Ok(RecallSearchDto {
        results,
        took_ms: started.elapsed().as_millis() as u64,
        engine: loaded.manifest.engine,
    })
}

fn evidence(chunk: &Chunk, score: f32) -> RecallEvidenceDto {
    RecallEvidenceDto {
        chunk_id: chunk.id.clone(),
        doc_path: chunk.doc_path.clone(),
        title: chunk.title.clone(),
        heading: if chunk.heading.is_empty() {
            None
        } else {
            Some(chunk.heading.clone())
        },
        snippet: snippet(&chunk.text),
        score,
    }
}

/// 向量已归一化，点积即余弦相似度。
fn dot(left: &[f32], right: &[f32]) -> f32 {
    left.iter().zip(right.iter()).map(|(a, b)| a * b).sum()
}

/// 压缩连续空白后取前 160 个字符，按字符边界截断。
fn snippet(text: &str) -> String {
    let mut out = String::new();
    let mut last_space = false;
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !out.is_empty() && !last_space {
                out.push(' ');
                last_space = true;
            }
        } else {
            out.push(ch);
            last_space = false;
        }
        if out.chars().count() >= 160 {
            break;
        }
    }
    out.trim_end().to_string()
}

#[cfg(test)]
mod test_support {
    use std::cell::RefCell;
    use std::path::Path;

    use super::*;

    thread_local! {
        static LOAD_CALLS: RefCell<usize> = const { RefCell::new(0) };
        static FIXTURE: RefCell<Option<store::LoadedIndex>> = const { RefCell::new(None) };
    }

    pub fn install_fixture(index: store::LoadedIndex) {
        LOAD_CALLS.with(|calls| *calls.borrow_mut() = 0);
        FIXTURE.with(|fixture| *fixture.borrow_mut() = Some(index));
    }

    pub fn load_calls() -> usize {
        LOAD_CALLS.with(|calls| *calls.borrow())
    }

    pub fn load_index(_index_dir: &Path) -> Result<store::LoadedIndex, ErrorPayload> {
        LOAD_CALLS.with(|calls| *calls.borrow_mut() += 1);
        Ok(FIXTURE.with(|fixture| {
            fixture
                .borrow()
                .clone()
                .expect("检索测试必须先安装内存索引")
        }))
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
    use std::sync::Arc;

    use super::*;
    use crate::recall::embed::{Embedder, ENGINE_LEXICAL, LEXICAL_DIM};
    use crate::recall::store::{DocMeta, Manifest, SCHEMA_VERSION};

    struct CountingEmbedder {
        query_calls: AtomicUsize,
    }

    impl CountingEmbedder {
        fn new() -> Self {
            Self {
                query_calls: AtomicUsize::new(0),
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
}
