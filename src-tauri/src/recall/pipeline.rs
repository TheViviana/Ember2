//! 增量索引流水线：扫描 → 复用未变切片 → 重嵌入变更文档 → 原子落盘。

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::ipc::{VaultError, VaultResult};
use crate::recall::chunk::{self, Chunk};
use crate::recall::embed::Embedder;
use crate::recall::store::{self, DocMeta, Manifest};
use crate::vault::scan;

/// 构建进度：`done`/`total` 均为文档数。
#[derive(Debug, Clone, Copy, Default)]
pub struct Progress {
    pub done: usize,
    pub total: usize,
}

/// 构建报告：文档级错误只记录不中断。
#[derive(Debug, Clone)]
pub struct BuildReport {
    pub docs_total: usize,
    pub docs_indexed: usize,
    pub chunks: usize,
    pub errors: Vec<String>,
}

/// 构建顺序即写入顺序；取消或失败时不写任何索引文件。
pub fn build(
    root: &Path,
    index_dir: &Path,
    embedder: &dyn Embedder,
    cancel: &AtomicBool,
    progress: &Mutex<Progress>,
) -> VaultResult<BuildReport> {
    let docs = scan::scan(root)?;
    {
        let mut guard = lock(progress);
        guard.done = 0;
        guard.total = docs.len();
    }

    // 旧索引不可读时按空处理（损坏索引直接整体重建）。
    let previous = match store::load(index_dir) {
        Ok(value) => value,
        Err(error) => {
            tracing::warn!(target: "recall", message = %error, "旧索引不可用，整体重建");
            None
        }
    };
    let reusable = previous.as_ref().filter(|index| {
        index.manifest.engine == embedder.id() && index.manifest.dim == embedder.dim()
    });
    let mut old_chunks: HashMap<String, Vec<Chunk>> = HashMap::new();
    let mut old_vectors: HashMap<String, Vec<Vec<f32>>> = HashMap::new();
    if let Some(index) = reusable {
        for (row, chunk) in index.chunks.iter().enumerate() {
            old_chunks
                .entry(chunk.doc_path.clone())
                .or_default()
                .push(chunk.clone());
            old_vectors
                .entry(chunk.doc_path.clone())
                .or_default()
                .push(index.vectors[row].clone());
        }
    }

    let mut manifest = Manifest {
        schema_version: store::SCHEMA_VERSION,
        engine: embedder.id().to_string(),
        dim: embedder.dim(),
        model_id: format!("{}:{}", embedder.id(), embedder.dim()),
        built_at_ms: 0,
        docs: BTreeMap::new(),
    };
    let mut all_chunks: Vec<Chunk> = Vec::new();
    let mut all_vectors: Vec<Vec<f32>> = Vec::new();
    let mut errors = Vec::new();

    for doc in &docs {
        if cancel.load(Ordering::SeqCst) {
            return Err(cancelled());
        }
        let reuse = reusable
            .and_then(|index| index.manifest.docs.get(&doc.path))
            .filter(|meta| meta.sha256 == doc.sha256);
        if let Some(meta) = reuse {
            all_chunks.extend(old_chunks.remove(&doc.path).unwrap_or_default());
            all_vectors.extend(old_vectors.remove(&doc.path).unwrap_or_default());
            manifest.docs.insert(
                doc.path.clone(),
                DocMeta {
                    sha256: doc.sha256.clone(),
                    bytes: doc.bytes,
                    modified_ms: doc.modified_ms,
                    chunk_count: meta.chunk_count,
                    title: meta.title.clone(),
                },
            );
        } else {
            match read_and_chunk(root, doc, embedder, &mut all_chunks, &mut all_vectors) {
                Ok((title, count)) => {
                    manifest.docs.insert(
                        doc.path.clone(),
                        DocMeta {
                            sha256: doc.sha256.clone(),
                            bytes: doc.bytes,
                            modified_ms: doc.modified_ms,
                            chunk_count: count,
                            title,
                        },
                    );
                }
                Err(IndexDocError::Skip(message)) => errors.push(message),
                Err(IndexDocError::Fatal(error)) => return Err(error),
            }
        }
        let mut guard = lock(progress);
        guard.done += 1;
    }

    if cancel.load(Ordering::SeqCst) {
        return Err(cancelled());
    }
    manifest.built_at_ms = now_ms();
    let report = BuildReport {
        docs_total: docs.len(),
        docs_indexed: manifest.docs.len(),
        chunks: all_chunks.len(),
        errors,
    };
    store::save(index_dir, &manifest, &all_chunks, &all_vectors)?;
    Ok(report)
}

enum IndexDocError {
    /// 单篇失败（如解码失败）：跳过并继续。
    Skip(String),
    /// 系统性失败（如嵌入失败）：中止构建。
    Fatal(VaultError),
}

/// 读取、解码、切片并嵌入一篇文档；切片与向量追加到输出。
fn read_and_chunk(
    root: &Path,
    doc: &scan::ScanDoc,
    embedder: &dyn Embedder,
    chunks: &mut Vec<Chunk>,
    vectors: &mut Vec<Vec<f32>>,
) -> Result<(String, usize), IndexDocError> {
    let path = root.join(&doc.path);
    let bytes = fs::read(&path)
        .map_err(|error| IndexDocError::Skip(format!("{}: 读取失败：{error}", doc.path)))?;
    let text = String::from_utf8(bytes)
        .map_err(|_| IndexDocError::Skip(format!("{}: 不是合法 UTF-8", doc.path)))?;
    let parsed = chunk::parse(&doc.path, &text);
    if !parsed.chunks.is_empty() {
        let texts: Vec<String> = parsed
            .chunks
            .iter()
            .map(|chunk| chunk.text.clone())
            .collect();
        let embedded = embedder.embed(&texts).map_err(|error| {
            IndexDocError::Fatal(VaultError::InvalidArg(format!(
                "{}: 嵌入失败：{error}",
                doc.path
            )))
        })?;
        if embedded.len() != parsed.chunks.len() {
            return Err(IndexDocError::Fatal(VaultError::InvalidArg(format!(
                "{}: 向量数 {} 与切片数 {} 不一致",
                doc.path,
                embedded.len(),
                parsed.chunks.len()
            ))));
        }
        vectors.extend(embedded);
        chunks.extend(parsed.chunks.iter().cloned());
    }
    Ok((parsed.title, parsed.chunks.len()))
}

fn cancelled() -> VaultError {
    VaultError::InvalidArg("cancelled".to_string())
}

fn lock(progress: &Mutex<Progress>) -> MutexGuard<'_, Progress> {
    progress
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicUsize;

    use tempfile::tempdir;

    use super::*;
    use crate::recall::embed::LexicalEmbedder;

    /// 统计实际送入嵌入器的文本数，用于验证增量复用。
    struct CountingEmbedder {
        inner: LexicalEmbedder,
        calls: AtomicUsize,
    }

    impl CountingEmbedder {
        fn new() -> Self {
            Self {
                inner: LexicalEmbedder::new(),
                calls: AtomicUsize::new(0),
            }
        }

        fn calls(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }

        fn reset(&self) {
            self.calls.store(0, Ordering::SeqCst);
        }
    }

    impl Embedder for CountingEmbedder {
        fn id(&self) -> &'static str {
            self.inner.id()
        }

        fn dim(&self) -> usize {
            self.inner.dim()
        }

        fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
            self.calls.fetch_add(texts.len(), Ordering::SeqCst);
            self.inner.embed(texts)
        }
    }

    fn seed(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        fs::write(path, text).expect("seed");
    }

    fn build_all(root: &Path, index: &Path, embedder: &dyn Embedder) -> BuildReport {
        let cancel = AtomicBool::new(false);
        let progress = Mutex::new(Progress::default());
        build(root, index, embedder, &cancel, &progress).expect("build")
    }

    #[test]
    fn first_build_writes_consistent_index() {
        let dir = tempdir().expect("root");
        let index = tempdir().expect("index");
        let root = dir.path();
        seed(
            root,
            "a.md",
            "# 甲\n\n甲文档正文，内容足够长以便单独成片。\n",
        );
        seed(
            root,
            "notes/b.md",
            "# 乙\n\n乙文档正文，内容足够长以便单独成片。\n",
        );

        let embedder = CountingEmbedder::new();
        let report = build_all(root, index.path(), &embedder);
        assert_eq!(report.docs_total, 2);
        assert_eq!(report.docs_indexed, 2);
        assert!(report.chunks >= 2);
        assert!(report.errors.is_empty());

        let loaded = store::load(index.path()).expect("load").expect("存在");
        assert_eq!(loaded.manifest.engine, "lexical");
        assert_eq!(loaded.manifest.dim, embedder.dim());
        assert_eq!(loaded.chunks.len(), loaded.vectors.len());
        assert_eq!(loaded.chunks.len(), report.chunks);
        let paths: Vec<&str> = loaded
            .chunks
            .iter()
            .map(|chunk| chunk.doc_path.as_str())
            .collect();
        let mut sorted = paths.clone();
        sorted.sort_unstable();
        assert_eq!(paths, sorted, "切片必须按 docPath 排序");
    }

    #[test]
    fn only_changed_document_is_reembedded() {
        let dir = tempdir().expect("root");
        let index = tempdir().expect("index");
        let root = dir.path();
        seed(
            root,
            "a.md",
            "# 甲\n\n甲文档正文，内容足够长以便单独成片。\n",
        );
        seed(
            root,
            "b.md",
            "# 乙\n\n乙文档正文，内容足够长以便单独成片。\n",
        );
        let embedder = CountingEmbedder::new();
        build_all(root, index.path(), &embedder);
        assert_eq!(embedder.calls(), 2);

        seed(
            root,
            "b.md",
            "# 乙\n\n乙文档已修改，内容依然足够长以便单独成片。\n",
        );
        embedder.reset();
        let report = build_all(root, index.path(), &embedder);
        assert_eq!(report.docs_total, 2);
        assert_eq!(embedder.calls(), 1, "未变文档不得重新嵌入");
    }

    #[test]
    fn deleted_document_rows_are_dropped() {
        let dir = tempdir().expect("root");
        let index = tempdir().expect("index");
        let root = dir.path();
        seed(
            root,
            "a.md",
            "# 甲\n\n甲文档正文，内容足够长以便单独成片。\n",
        );
        seed(
            root,
            "b.md",
            "# 乙\n\n乙文档正文，内容足够长以便单独成片。\n",
        );
        let embedder = CountingEmbedder::new();
        build_all(root, index.path(), &embedder);

        fs::remove_file(root.join("b.md")).expect("remove");
        let report = build_all(root, index.path(), &embedder);
        assert_eq!(report.docs_indexed, 1);
        let loaded = store::load(index.path()).expect("load").expect("存在");
        assert_eq!(loaded.manifest.docs.len(), 1);
        assert!(loaded.chunks.iter().all(|chunk| chunk.doc_path == "a.md"));
    }

    #[test]
    fn cancel_keeps_previous_index() {
        let dir = tempdir().expect("root");
        let index = tempdir().expect("index");
        let root = dir.path();
        seed(
            root,
            "a.md",
            "# 甲\n\n甲文档正文，内容足够长以便单独成片。\n",
        );
        let embedder = CountingEmbedder::new();
        build_all(root, index.path(), &embedder);
        let before = fs::read(index.path().join("manifest.json")).expect("manifest");

        seed(
            root,
            "a.md",
            "# 甲\n\n改写后的正文，内容足够长以便单独成片。\n",
        );
        let cancel = AtomicBool::new(true);
        let progress = Mutex::new(Progress::default());
        let error =
            build(root, index.path(), &embedder, &cancel, &progress).expect_err("取消必须失败");
        assert_eq!(error.code(), "E_INVALID_ARG");
        let after = fs::read(index.path().join("manifest.json")).expect("manifest");
        assert_eq!(before, after, "取消不得覆盖旧索引");
    }

    #[test]
    fn index_directory_stays_outside_vault() {
        let dir = tempdir().expect("root");
        let index = tempdir().expect("index");
        let root = dir.path();
        seed(
            root,
            "a.md",
            "# 甲\n\n甲文档正文，内容足够长以便单独成片。\n",
        );
        let embedder = LexicalEmbedder::new();
        build_all(root, index.path(), &embedder);

        assert!(!index.path().starts_with(root));
        let entries: Vec<String> = fs::read_dir(root)
            .expect("read_dir")
            .filter_map(|item| item.ok())
            .map(|item| item.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(entries, vec!["a.md"], "构建不得在库内落任何文件");
    }

    #[test]
    fn undecodable_document_is_skipped_with_error() {
        let dir = tempdir().expect("root");
        let index = tempdir().expect("index");
        let root = dir.path();
        seed(
            root,
            "good.md",
            "# 好\n\n合法正文，内容足够长以便单独成片。\n",
        );
        fs::write(root.join("bad.md"), [0xffu8, 0xfe, 0xfd]).expect("bad");

        let embedder = LexicalEmbedder::new();
        let report = build_all(root, index.path(), &embedder);
        assert_eq!(report.docs_total, 2);
        assert_eq!(report.docs_indexed, 1);
        assert_eq!(report.errors.len(), 1);
        assert!(report.errors[0].contains("bad.md"));
    }

    #[test]
    fn corrupt_previous_index_triggers_full_rebuild() {
        let dir = tempdir().expect("root");
        let index = tempdir().expect("index");
        let root = dir.path();
        seed(
            root,
            "a.md",
            "# 甲\n\n甲文档正文，内容足够长以便单独成片。\n",
        );
        fs::create_dir_all(index.path()).expect("index dir");
        fs::write(index.path().join("manifest.json"), b"{not json").expect("corrupt");

        let embedder = CountingEmbedder::new();
        let report = build_all(root, index.path(), &embedder);
        assert_eq!(report.docs_indexed, 1);
        assert_eq!(embedder.calls(), 1);
        assert!(store::load(index.path()).expect("load").is_some());
    }
}
