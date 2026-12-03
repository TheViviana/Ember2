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
pub async fn recall_search(
    state: State<'_, VaultState>,
    recall: State<'_, RecallState>,
    query: String,
    limit: Option<usize>,
) -> Result<RecallSearchDto, ErrorPayload> {
    let ctx = session_ctx(&state)?;
    let index_dir = store::index_dir(&ctx.vault_id);
    // 与 ocr_image 对齐：索引读取/缓存命中后的克隆、BGE 查询编码、点积排序和
    // DTO 映射整体进入阻塞线程池，避免占用 IPC 分发线程。
    let recall = recall.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        search_from_disk(&index_dir, &recall, query, limit)
    })
    .await
    .map_err(recall_join_error)?
}

fn recall_join_error(error: impl std::fmt::Display) -> ErrorPayload {
    ErrorPayload::from(VaultError::Io(std::io::Error::other(format!(
        "检索阻塞任务未能执行：{error}"
    ))))
}

/// 从磁盘加载索引并执行检索。抽成独立函数便于计数与注入测试，不改变 IPC 边界。
fn search_from_disk(
    index_dir: &Path,
    recall: &RecallState,
    query: String,
    limit: Option<usize>,
) -> Result<RecallSearchDto, ErrorPayload> {
    let loaded = load_index_for_search(index_dir, recall)?;
    search_loaded(loaded, recall, query, limit)
}

fn load_index_for_search(
    index_dir: &Path,
    recall: &RecallState,
) -> Result<store::LoadedIndex, ErrorPayload> {
    let manifest_fingerprint = manifest_fingerprint(index_dir)?;
    {
        let cache = recall
            .index_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(cached) = cache.as_ref().filter(|cached| {
            cached.index_dir == index_dir && cached.manifest_fingerprint == manifest_fingerprint
        }) {
            return Ok(cached.index.clone());
        }
    }

    let loaded = load_full_index(index_dir)?;
    let mut cache = recall
        .index_cache
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *cache = Some(crate::recall::state::CachedIndex {
        index_dir: index_dir.to_path_buf(),
        manifest_fingerprint,
        index: loaded.clone(),
    });
    Ok(loaded)
}

#[cfg(not(test))]
fn manifest_fingerprint(index_dir: &Path) -> Result<String, ErrorPayload> {
    let bytes = std::fs::read(index_dir.join("manifest.json")).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ErrorPayload::from(VaultError::RecallNotIndexed)
        } else {
            ErrorPayload::from(VaultError::Io(error))
        }
    })?;
    Ok(crate::vault::atomic::hex_sha256(&bytes))
}

#[cfg(not(test))]
fn load_full_index(index_dir: &Path) -> Result<store::LoadedIndex, ErrorPayload> {
    store::load(index_dir)
        .map_err(ErrorPayload::from)?
        .ok_or_else(|| ErrorPayload::from(VaultError::RecallNotIndexed))
}

#[cfg(test)]
fn manifest_fingerprint(index_dir: &Path) -> Result<String, ErrorPayload> {
    test_support::manifest_fingerprint(index_dir)
}

#[cfg(test)]
fn load_full_index(index_dir: &Path) -> Result<store::LoadedIndex, ErrorPayload> {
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
pub(crate) mod test_support {
    use std::path::Path;
    use std::sync::{Mutex, OnceLock};

    use super::*;

    struct FixtureState {
        load_calls: usize,
        index: Option<store::LoadedIndex>,
    }

    fn fixture() -> &'static Mutex<FixtureState> {
        static STATE: OnceLock<Mutex<FixtureState>> = OnceLock::new();
        STATE.get_or_init(|| {
            Mutex::new(FixtureState {
                load_calls: 0,
                index: None,
            })
        })
    }

    fn lock_fixture() -> std::sync::MutexGuard<'static, FixtureState> {
        fixture()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn install_fixture(index: store::LoadedIndex) {
        let mut fixture = lock_fixture();
        fixture.load_calls = 0;
        fixture.index = Some(index);
    }

    pub fn load_calls() -> usize {
        lock_fixture().load_calls
    }

    pub fn change_manifest_built_at(built_at_ms: u64) {
        lock_fixture()
            .index
            .as_mut()
            .expect("fixture")
            .manifest
            .built_at_ms = built_at_ms;
    }

    pub fn manifest_fingerprint(_index_dir: &Path) -> Result<String, ErrorPayload> {
        let fixture = lock_fixture();
        let index = fixture.index.as_ref().expect("检索测试必须先安装内存索引");
        let bytes = serde_json::to_vec(&index.manifest).expect("manifest 可序列化");
        Ok(crate::vault::atomic::hex_sha256(&bytes))
    }

    pub fn load_index(_index_dir: &Path) -> Result<store::LoadedIndex, ErrorPayload> {
        let mut fixture = lock_fixture();
        fixture.load_calls += 1;
        Ok(fixture.index.clone().expect("检索测试必须先安装内存索引"))
    }
}

#[cfg(test)]
#[path = "commands_tests.rs"]
mod tests;
