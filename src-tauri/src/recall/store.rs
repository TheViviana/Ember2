//! 检索索引的磁盘格式：manifest.json + chunks.jsonl + vectors.bin。

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::ipc::{VaultError, VaultResult};
use crate::recall::chunk::Chunk;
use crate::vault::{atomic, paths};

/// 索引 schema 版本；不匹配即视为损坏。
pub const SCHEMA_VERSION: u32 = 1;

/// 单篇文档的索引元数据。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocMeta {
    pub sha256: String,
    pub bytes: u64,
    pub modified_ms: u64,
    pub chunk_count: usize,
    pub title: String,
}

/// `manifest.json`：所有字段均为 camelCase。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub schema_version: u32,
    pub engine: String,
    pub dim: usize,
    pub model_id: String,
    pub built_at_ms: u64,
    pub docs: BTreeMap<String, DocMeta>,
}

/// 已加载的完整索引（chunks 与 vectors 行序一致）。
#[derive(Debug, Clone)]
pub struct LoadedIndex {
    pub manifest: Manifest,
    pub chunks: Vec<Chunk>,
    pub vectors: Vec<Vec<f32>>,
}

/// 索引目录：`<app_support>/recall/<vault_id>/`，始终在库外。
pub fn index_dir(vault_id: &str) -> PathBuf {
    paths::app_support_dir().join("recall").join(vault_id)
}

/// 读取索引；manifest 不存在返回 `Ok(None)`，格式不一致返回 `E_RECALL_CORRUPT`。
pub fn load(index_dir: &Path) -> VaultResult<Option<LoadedIndex>> {
    let manifest_path = index_dir.join("manifest.json");
    let manifest_bytes = match fs::read(&manifest_path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let manifest: Manifest = serde_json::from_slice(&manifest_bytes)
        .map_err(|error| corrupt(format!("manifest.json 解析失败：{error}")))?;
    if manifest.schema_version != SCHEMA_VERSION {
        return Err(corrupt(format!(
            "manifest.json schemaVersion={}（期望 {}）",
            manifest.schema_version, SCHEMA_VERSION
        )));
    }
    if manifest.dim == 0 {
        return Err(corrupt("manifest.json dim 为 0".to_string()));
    }

    let chunks = read_chunks(&index_dir.join("chunks.jsonl"))?;
    let vectors = read_vectors(&index_dir.join("vectors.bin"), manifest.dim)?;
    if chunks.len() != vectors.len() {
        return Err(corrupt(format!(
            "chunks 行数 {} 与 vectors 行数 {} 不一致",
            chunks.len(),
            vectors.len()
        )));
    }
    let expected: usize = manifest.docs.values().map(|doc| doc.chunk_count).sum();
    if expected != chunks.len() {
        return Err(corrupt(format!(
            "manifest 声明 {} 个切片，实际 {}",
            expected,
            chunks.len()
        )));
    }
    Ok(Some(LoadedIndex {
        manifest,
        chunks,
        vectors,
    }))
}

/// 原子写入三个文件；manifest 最后写，存在即代表前两者完整。
pub fn save(
    index_dir: &Path,
    manifest: &Manifest,
    chunks: &[Chunk],
    vectors: &[Vec<f32>],
) -> VaultResult<()> {
    if chunks.len() != vectors.len() {
        return Err(VaultError::InvalidArg(
            "切片数与向量数不一致，拒绝落盘".to_string(),
        ));
    }
    let expected: usize = manifest.docs.values().map(|doc| doc.chunk_count).sum();
    if expected != chunks.len() {
        return Err(VaultError::InvalidArg(format!(
            "manifest 声明 {expected} 个切片，实际 {}",
            chunks.len()
        )));
    }
    let mut chunk_bytes = Vec::new();
    for chunk in chunks {
        serde_json::to_writer(&mut chunk_bytes, chunk)
            .map_err(|error| VaultError::InvalidArg(format!("切片序列化失败：{error}")))?;
        chunk_bytes.push(b'\n');
    }
    let mut vector_bytes = Vec::with_capacity(vectors.len() * manifest.dim * 4);
    for vector in vectors {
        if vector.len() != manifest.dim {
            return Err(VaultError::InvalidArg(format!(
                "向量维度 {} 与 manifest dim {} 不一致",
                vector.len(),
                manifest.dim
            )));
        }
        for value in vector {
            vector_bytes.extend_from_slice(&value.to_le_bytes());
        }
    }
    let manifest_bytes = serde_json::to_vec_pretty(manifest)
        .map_err(|error| VaultError::InvalidArg(format!("manifest 序列化失败：{error}")))?;

    atomic::write_atomic(&index_dir.join("chunks.jsonl"), &chunk_bytes)?;
    atomic::write_atomic(&index_dir.join("vectors.bin"), &vector_bytes)?;
    atomic::write_atomic(&index_dir.join("manifest.json"), &manifest_bytes)?;
    Ok(())
}

fn read_chunks(path: &Path) -> VaultResult<Vec<Chunk>> {
    let text = fs::read_to_string(path).map_err(|error| {
        corrupt(format!(
            "读取 chunks.jsonl 失败（{}）：{error}",
            path.display()
        ))
    })?;
    let mut chunks = Vec::new();
    for (index, line) in text.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        let chunk: Chunk = serde_json::from_str(line).map_err(|error| {
            corrupt(format!(
                "chunks.jsonl 第 {} 行解析失败（{}）：{error}",
                index + 1,
                path.display()
            ))
        })?;
        chunks.push(chunk);
    }
    Ok(chunks)
}

fn read_vectors(path: &Path, dim: usize) -> VaultResult<Vec<Vec<f32>>> {
    let bytes = fs::read(path).map_err(|error| {
        corrupt(format!(
            "读取 vectors.bin 失败（{}）：{error}",
            path.display()
        ))
    })?;
    let row_bytes = dim * 4;
    if bytes.len() % row_bytes != 0 {
        return Err(corrupt(format!(
            "vectors.bin 长度 {} 不是 {} 的整数倍",
            bytes.len(),
            row_bytes
        )));
    }
    let rows = bytes.len() / row_bytes;
    let mut vectors = Vec::with_capacity(rows);
    for row in 0..rows {
        let start = row * row_bytes;
        let mut vector = Vec::with_capacity(dim);
        for offset in 0..dim {
            let at = start + offset * 4;
            vector.push(f32::from_le_bytes([
                bytes[at],
                bytes[at + 1],
                bytes[at + 2],
                bytes[at + 3],
            ]));
        }
        vectors.push(vector);
    }
    Ok(vectors)
}

fn corrupt(message: String) -> VaultError {
    VaultError::RecallCorrupt(message)
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    fn chunk(path: &str) -> Chunk {
        Chunk {
            id: "0123456789abcdef".to_string(),
            doc_path: path.to_string(),
            title: "标题".to_string(),
            heading: String::new(),
            text: "正文".to_string(),
            start_line: 1,
            end_line: 1,
        }
    }

    fn manifest(engine: &str, dim: usize, docs: Vec<(&str, usize)>) -> Manifest {
        let mut map = BTreeMap::new();
        for (path, count) in docs {
            map.insert(
                path.to_string(),
                DocMeta {
                    sha256: "a".repeat(64),
                    bytes: 4,
                    modified_ms: 1,
                    chunk_count: count,
                    title: "标题".to_string(),
                },
            );
        }
        Manifest {
            schema_version: SCHEMA_VERSION,
            engine: engine.to_string(),
            dim,
            model_id: format!("{engine}:{dim}"),
            built_at_ms: 1,
            docs: map,
        }
    }

    #[test]
    fn save_and_load_roundtrip() {
        let dir = tempdir().expect("tempdir");
        let manifest = manifest("lexical", 3, vec![("a.md", 1)]);
        let chunks = vec![chunk("a.md")];
        let vectors = vec![vec![0.25, -0.5, 1.0]];
        save(dir.path(), &manifest, &chunks, &vectors).expect("save");

        let loaded = load(dir.path()).expect("load").expect("存在");
        assert_eq!(loaded.manifest.engine, "lexical");
        assert_eq!(loaded.chunks, chunks);
        assert_eq!(loaded.vectors, vectors);
    }

    #[test]
    fn missing_manifest_is_none() {
        let dir = tempdir().expect("tempdir");
        assert!(load(dir.path()).expect("load").is_none());
    }

    #[test]
    fn schema_or_dim_mismatch_is_corrupt() {
        let dir = tempdir().expect("tempdir");
        let mut manifest = manifest("lexical", 3, vec![("a.md", 1)]);
        save(
            dir.path(),
            &manifest,
            &[chunk("a.md")],
            &[vec![0.0, 0.0, 0.0]],
        )
        .expect("save");

        manifest.schema_version = 2;
        atomic::write_atomic(
            &dir.path().join("manifest.json"),
            &serde_json::to_vec(&manifest).expect("json"),
        )
        .expect("write");
        assert_eq!(
            load(dir.path()).expect_err("schema 漂移").code(),
            "E_RECALL_CORRUPT"
        );
    }

    #[test]
    fn row_count_mismatch_is_corrupt() {
        let dir = tempdir().expect("tempdir");
        let manifest = manifest("lexical", 2, vec![("a.md", 2)]);
        save(dir.path(), &manifest, &[chunk("a.md")], &[vec![0.0, 0.0]])
            .expect_err("切片与向量数不一致必须拒绝");
        let _ = fs::remove_file(dir.path().join("manifest.json"));
        save(
            dir.path(),
            &manifest,
            &[chunk("a.md"), chunk("a.md")],
            &[vec![0.0, 0.0]],
        )
        .expect_err("切片与向量数不一致必须拒绝");

        // 手工写入行数不一致的合法文件，load 必须报损坏。
        atomic::write_atomic(
            &dir.path().join("manifest.json"),
            &serde_json::to_vec(&manifest).expect("json"),
        )
        .expect("manifest");
        atomic::write_atomic(&dir.path().join("chunks.jsonl"), b"").expect("chunks");
        atomic::write_atomic(&dir.path().join("vectors.bin"), &[0u8; 8]).expect("vectors");
        assert_eq!(
            load(dir.path()).expect_err("行数不一致").code(),
            "E_RECALL_CORRUPT"
        );
    }

    #[test]
    fn index_dir_lives_under_app_support() {
        let dir = index_dir("01H8XYZ");
        assert!(dir.starts_with(paths::app_support_dir().join("recall")));
        assert_eq!(
            dir.file_name().and_then(|name| name.to_str()),
            Some("01H8XYZ")
        );
    }
}
