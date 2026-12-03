//! 检索运行时状态：构建任务、进度与嵌入器缓存。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use tauri::AppHandle;

use crate::recall::embed::{self, CandleEmbedder, Embedder, LexicalEmbedder, ENGINE_LOCAL};
use crate::recall::pipeline::Progress;
use crate::recall::store::LoadedIndex;

/// 启动时解析的首选引擎信息（命令层据此判断 stale / 选择嵌入器）。
#[derive(Debug, Clone)]
pub struct EngineInfo {
    pub engine: String,
    pub dim: usize,
    pub model_available: bool,
    pub model_dir: Option<PathBuf>,
}

/// 一次后台构建任务。
#[derive(Clone)]
pub struct Job {
    pub vault_id: String,
    pub cancel: Arc<AtomicBool>,
    pub progress: Arc<Mutex<Progress>>,
    pub done: Arc<AtomicBool>,
    pub error: Arc<Mutex<Option<String>>>,
}

impl Job {
    fn new(vault_id: &str) -> Self {
        Self {
            vault_id: vault_id.to_string(),
            cancel: Arc::new(AtomicBool::new(false)),
            progress: Arc::new(Mutex::new(Progress::default())),
            done: Arc::new(AtomicBool::new(false)),
            error: Arc::new(Mutex::new(None)),
        }
    }

    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    /// 结束任务：先写错误再置 done，读取方看到 done 时一定读得到结论。
    pub fn finish(&self, error: Option<String>) {
        *lock(&self.error) = error;
        self.done.store(true, Ordering::SeqCst);
    }
}

/// 任务快照：锁内只复制 Arc，进度与错误在锁外读。
pub struct JobSnapshot {
    pub running: bool,
    pub progress: Progress,
    pub error: Option<String>,
}

/// 已解析索引缓存：只按索引目录与 manifest 内容指纹失效。
pub(crate) struct CachedIndex {
    pub index_dir: PathBuf,
    pub manifest_fingerprint: String,
    pub index: LoadedIndex,
}

/// 克隆只增加内部 Arc 引用计数，供 `spawn_blocking` 闭包共享同一运行时状态。
#[derive(Clone)]
pub struct RecallState {
    job: Arc<Mutex<Option<Job>>>,
    embedders: Arc<Mutex<HashMap<String, Arc<dyn Embedder>>>>,
    engine: Arc<Mutex<EngineInfo>>,
    pub(crate) index_cache: Arc<Mutex<Option<CachedIndex>>>,
}

impl RecallState {
    pub fn new() -> Self {
        Self {
            job: Arc::new(Mutex::new(None)),
            embedders: Arc::new(Mutex::new(HashMap::new())),
            engine: Arc::new(Mutex::new(EngineInfo {
                engine: embed::ENGINE_LEXICAL.to_string(),
                dim: embed::LEXICAL_DIM,
                model_available: false,
                model_dir: None,
            })),
            index_cache: Arc::new(Mutex::new(None)),
        }
    }

    /// 启动时解析一次模型目录（只检查文件存在，不加载模型）。
    pub fn initialize(&self, app: &AppHandle) {
        let (engine, dim, model_available, model_dir) = embed::resolve_engine(app);
        *lock(&self.engine) = EngineInfo {
            engine,
            dim,
            model_available,
            model_dir,
        };
    }

    pub fn engine_info(&self) -> EngineInfo {
        lock(&self.engine).clone()
    }

    /// 开启构建任务；同库已有未完成任务时返回 `None`。
    pub fn start_job(&self, vault_id: &str) -> Option<Job> {
        let mut guard = lock(&self.job);
        if let Some(current) = guard.as_ref() {
            if current.vault_id == vault_id && !current.done.load(Ordering::SeqCst) {
                return None;
            }
        }
        let job = Job::new(vault_id);
        *guard = Some(job.clone());
        Some(job)
    }

    /// 取消当前任务（没有任务时为空操作）。
    pub fn cancel(&self) {
        if let Some(job) = lock(&self.job).as_ref() {
            job.cancel.store(true, Ordering::SeqCst);
        }
    }

    /// 读取指定库的任务状态；库切换后旧任务对不上即返回 `None`。
    pub fn snapshot(&self, vault_id: &str) -> Option<JobSnapshot> {
        let (progress, running, error) = {
            let guard = lock(&self.job);
            let job = guard.as_ref()?;
            if job.vault_id != vault_id {
                return None;
            }
            (
                job.progress.clone(),
                !job.done.load(Ordering::SeqCst),
                job.error.clone(),
            )
        };
        let progress_value = *lock(&progress);
        let error_value = lock(&error).clone();
        Some(JobSnapshot {
            running,
            progress: progress_value,
            error: error_value,
        })
    }

    /// 取（或加载）嵌入器；重活都在锁外做，缓存按引擎 id 复用 90MB 模型。
    pub fn embedder(&self, engine: &str) -> Result<Arc<dyn Embedder>, String> {
        if let Some(found) = lock(&self.embedders).get(engine).cloned() {
            return Ok(found);
        }
        let created: Arc<dyn Embedder> = match engine {
            ENGINE_LOCAL => {
                let model_dir = lock(&self.engine)
                    .model_dir
                    .clone()
                    .ok_or_else(|| "本地模型不可用".to_string())?;
                match CandleEmbedder::load(&model_dir) {
                    Ok(embedder) => Arc::new(embedder),
                    // 文件齐全但加载失败：回退词法并记录原因，同时降级首选引擎。
                    Err(reason) => {
                        tracing::warn!(
                            target: "recall",
                            reason = %reason,
                            "BGE 模型加载失败，回退词法嵌入"
                        );
                        self.downgrade_to_lexical();
                        Arc::new(LexicalEmbedder::new())
                    }
                }
            }
            _ => Arc::new(LexicalEmbedder::new()),
        };
        let mut cache = lock(&self.embedders);
        Ok(cache.entry(engine.to_string()).or_insert(created).clone())
    }

    /// 测试注入计数 embedder，避免加载真实 BGE 模型。
    #[cfg(test)]
    pub fn install_embedder_for_test(&self, engine: &str, embedder: Arc<dyn Embedder>) {
        lock(&self.embedders).insert(engine.to_string(), embedder);
    }

    /// 模型加载失败后把首选引擎降级为词法，后续构建/检索据此走同维空间。
    fn downgrade_to_lexical(&self) {
        let mut info = lock(&self.engine);
        if info.engine == ENGINE_LOCAL {
            info.engine = embed::ENGINE_LEXICAL.to_string();
            info.dim = embed::LEXICAL_DIM;
            info.model_available = false;
        }
    }
}

impl Default for RecallState {
    fn default() -> Self {
        Self::new()
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_state_prefers_lexical_until_initialized() {
        let state = RecallState::new();
        let info = state.engine_info();
        assert_eq!(info.engine, embed::ENGINE_LEXICAL);
        assert_eq!(info.dim, embed::LEXICAL_DIM);
        assert!(!info.model_available);
    }

    #[test]
    fn start_job_rejects_running_same_vault_only() {
        let state = RecallState::new();
        let job = state.start_job("vault-a").expect("首次应可开始");
        assert!(state.start_job("vault-a").is_none(), "未完成时不得重复开始");
        assert!(state.start_job("vault-b").is_some(), "不同库互不影响");

        job.finish(None);
        assert!(state.start_job("vault-a").is_some(), "完成后可再次构建");
    }

    #[test]
    fn snapshot_ignores_other_vault_and_reports_progress() {
        let state = RecallState::new();
        let job = state.start_job("vault-a").expect("job");
        assert!(state.snapshot("vault-b").is_none());

        {
            let mut progress = lock(&job.progress);
            progress.done = 1;
            progress.total = 2;
        }
        let snapshot = state.snapshot("vault-a").expect("snapshot");
        assert!(snapshot.running);
        assert_eq!(snapshot.progress.done, 1);
        assert_eq!(snapshot.progress.total, 2);
        assert!(snapshot.error.is_none());

        job.finish(Some("boom".to_string()));
        let snapshot = state.snapshot("vault-a").expect("snapshot");
        assert!(!snapshot.running);
        assert_eq!(snapshot.error.as_deref(), Some("boom"));
    }

    #[test]
    fn cancel_marks_current_job() {
        let state = RecallState::new();
        let job = state.start_job("vault-a").expect("job");
        assert!(!job.cancelled());
        state.cancel();
        assert!(job.cancelled());
    }

    #[test]
    fn lexical_embedder_is_cached() {
        let state = RecallState::new();
        let first = state.embedder(embed::ENGINE_LEXICAL).expect("lexical");
        let second = state.embedder(embed::ENGINE_LEXICAL).expect("lexical");
        assert!(Arc::ptr_eq(&first, &second));
    }

    #[test]
    fn local_model_without_model_dir_reports_error() {
        let state = RecallState::new();
        let error = state
            .embedder(embed::ENGINE_LOCAL)
            .err()
            .expect("模型缺失必须报错");
        assert!(!error.is_empty());
    }
}
