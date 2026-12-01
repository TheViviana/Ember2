//! 阅读记录侧车：`.workbench/reading/<hash>.json` 的薄读写。
//!
//! Rust 只做路径白名单、记录形状校验与原子写；标题、标注、导出等业务规则留在应用层。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::ipc::{VaultError, VaultResult};
use crate::vault::atomic;
use crate::vault::doc::modified_ms;
use crate::vault::gate::{self, WriteGate};
use crate::vault::paths;

/// 单条阅读记录上限：4 MiB。
pub(crate) const MAX_RECORD_BYTES: u64 = 4 * 1024 * 1024;

const READING_DIR: &str = "reading";
const HASH_LEN: usize = 64;

#[derive(Debug, Clone)]
pub struct ReadingRecordFile {
    pub hash: String,
    pub record: Value,
    pub bytes: u64,
    pub sha256: String,
    pub modified_ms: u64,
}

#[derive(Debug, Clone)]
pub struct ReadingWriteResult {
    pub hash: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone)]
pub struct ReadingSummary {
    pub hash: String,
    pub media_path: String,
    pub format: String,
    pub title: String,
    pub author: Option<String>,
    pub bytes: u64,
    pub annotation_count: u64,
    pub progress_percent: Option<f64>,
    pub orphan: bool,
    pub modified_ms: u64,
}

/// 记录文件名使用的 hash：64 位小写十六进制。
pub(crate) fn valid_hash(hash: &str) -> bool {
    hash.len() == HASH_LEN
        && hash
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn reading_dir(root: &Path) -> PathBuf {
    paths::workbench(root).join(READING_DIR)
}

/// 只拒绝已存在的 symlink / 非目录；不存在留给调用方按需创建。
fn reject_symlink_dir(path: &Path) -> VaultResult<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(VaultError::PathEscape),
        Ok(metadata) if !metadata.file_type().is_dir() => Err(VaultError::PathEscape),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn record_path(root: &Path, hash: &str) -> VaultResult<PathBuf> {
    if !valid_hash(hash) {
        return Err(VaultError::InvalidArg(
            "reading hash 必须是 64 位小写十六进制".to_string(),
        ));
    }
    let workbench = paths::workbench(root);
    reject_symlink_dir(&workbench)?;
    let dir = workbench.join(READING_DIR);
    reject_symlink_dir(&dir)?;
    Ok(dir.join(format!("{hash}.json")))
}

pub fn read(root: &Path, hash: &str) -> VaultResult<ReadingRecordFile> {
    let path = record_path(root, hash)?;
    let metadata = fs::symlink_metadata(&path).map_err(not_found_or)?;
    if metadata.file_type().is_symlink() {
        return Err(VaultError::PathEscape);
    }
    if !metadata.file_type().is_file() {
        return Err(VaultError::NotFound);
    }
    if metadata.len() > MAX_RECORD_BYTES {
        return Err(VaultError::TooLarge);
    }
    let bytes = fs::read(&path).map_err(not_found_or)?;
    let record: Value = serde_json::from_slice(&bytes)
        .map_err(|error| VaultError::InvalidArg(format!("reading 记录不是合法 JSON：{error}")))?;
    validate_shape(hash, &record)?;
    Ok(ReadingRecordFile {
        hash: hash.to_string(),
        record,
        bytes: bytes.len() as u64,
        sha256: atomic::hex_sha256(&bytes),
        modified_ms: modified_ms(&metadata),
    })
}

pub fn write(
    gate: &WriteGate,
    root: &Path,
    hash: &str,
    record: Value,
    expected_sha: Option<&str>,
) -> VaultResult<ReadingWriteResult> {
    validate_shape(hash, &record)?;
    let bytes = serde_json::to_vec_pretty(&record)
        .map_err(|error| VaultError::InvalidArg(format!("reading 记录序列化失败：{error}")))?;
    if bytes.len() as u64 > MAX_RECORD_BYTES {
        return Err(VaultError::TooLarge);
    }

    let _permit = gate.enter()?;
    // 取得写许可后重新校验路径链，避免排队期间被替换成 symlink。
    let path = record_path(root, hash)?;
    if let Some(expected) = expected_sha {
        check_expected(&path, expected)?;
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| gate::map_write_error(gate, error))?;
    }
    let written =
        atomic::write_atomic(&path, &bytes).map_err(|error| gate::map_write_result(gate, error))?;
    Ok(ReadingWriteResult {
        hash: hash.to_string(),
        bytes: written.bytes,
        sha256: written.sha256,
    })
}

fn check_expected(path: &Path, expected: &str) -> VaultResult<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(VaultError::PathEscape),
        Ok(metadata) if !metadata.file_type().is_file() => Err(VaultError::NotFound),
        Ok(_) => {
            if expected.is_empty() {
                return Err(VaultError::Conflict { current_sha: None });
            }
            let current = atomic::hash_file(path)?;
            if current == expected {
                Ok(())
            } else {
                Err(VaultError::Conflict {
                    current_sha: Some(current),
                })
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if expected.is_empty() {
                Ok(())
            } else {
                Err(VaultError::Conflict { current_sha: None })
            }
        }
        Err(error) => Err(error.into()),
    }
}

pub fn delete(gate: &WriteGate, root: &Path, hash: &str) -> VaultResult<()> {
    let _permit = gate.enter()?;
    let path = record_path(root, hash)?;
    match fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(VaultError::PathEscape),
        Ok(metadata) if !metadata.file_type().is_file() => Err(VaultError::NotFound),
        Ok(_) => fs::remove_file(&path)
            .map_err(|error| gate::map_write_error(gate, error))
            .map(|_| ()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

pub fn list(root: &Path) -> VaultResult<Vec<ReadingSummary>> {
    reject_symlink_dir(&paths::workbench(root))?;
    let dir = reading_dir(root);
    reject_symlink_dir(&dir)?;
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };

    let mut out = Vec::new();
    for item in entries {
        let item = item?;
        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let file_type = item.file_type()?;
        if file_type.is_symlink() || !file_type.is_file() {
            continue;
        }
        let Some(hash) = name.strip_suffix(".json") else {
            continue;
        };
        if !valid_hash(hash) {
            continue;
        }
        let metadata = match item.metadata() {
            Ok(metadata) => metadata,
            Err(error) => {
                warn(&format!("跳过无法读取元数据的记录 {name}：{error}"));
                continue;
            }
        };
        if metadata.len() > MAX_RECORD_BYTES {
            warn(&format!("跳过超过 4 MiB 的记录 {name}"));
            continue;
        }
        let bytes = match fs::read(item.path()) {
            Ok(bytes) => bytes,
            Err(error) => {
                warn(&format!("跳过无法读取的记录 {name}：{error}"));
                continue;
            }
        };
        let record: Value = match serde_json::from_slice(&bytes) {
            Ok(record) => record,
            Err(error) => {
                warn(&format!("跳过损坏的阅读记录 {name}：{error}"));
                continue;
            }
        };
        if let Err(error) = validate_shape(hash, &record) {
            warn(&format!("跳过形状非法的阅读记录 {name}：{}", error.code()));
            continue;
        }
        out.push(summary_from(root, hash, &record, &metadata));
    }
    out.sort_by(|left, right| {
        right
            .modified_ms
            .cmp(&left.modified_ms)
            .then_with(|| left.hash.cmp(&right.hash))
    });
    Ok(out)
}

fn summary_from(
    root: &Path,
    hash: &str,
    record: &Value,
    metadata: &fs::Metadata,
) -> ReadingSummary {
    let media = record
        .get("media")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let media_path = media
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let title = media
        .get("title")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| title_from_path(&media_path));
    ReadingSummary {
        hash: hash.to_string(),
        format: media
            .get("format")
            .and_then(Value::as_str)
            .unwrap_or("pdf")
            .to_string(),
        author: media
            .get("author")
            .and_then(Value::as_str)
            .map(str::to_string),
        bytes: media.get("bytes").and_then(Value::as_u64).unwrap_or(0),
        annotation_count: record
            .get("annotations")
            .and_then(Value::as_array)
            .map_or(0, |items| items.len() as u64),
        progress_percent: record
            .get("progress")
            .and_then(Value::as_object)
            .and_then(|progress| progress.get("percent"))
            .and_then(Value::as_f64),
        orphan: !media_exists(root, &media_path),
        modified_ms: modified_ms(metadata),
        media_path,
        title,
    }
}

fn media_exists(root: &Path, media_path: &str) -> bool {
    if media_path.is_empty() {
        return false;
    }
    match paths::resolve(root, media_path) {
        Ok(path) => fs::symlink_metadata(path)
            .map(|metadata| metadata.file_type().is_file())
            .unwrap_or(false),
        Err(_) => false,
    }
}

fn title_from_path(media_path: &str) -> String {
    let name = media_path.rsplit('/').next().unwrap_or(media_path);
    match name.rsplit_once('.') {
        Some((stem, _)) if !stem.is_empty() => stem.to_string(),
        _ => name.to_string(),
    }
}

/// 只校验记录形状；不裁剪未知字段，返回序列化由调用方负责。
fn validate_shape(hash: &str, record: &Value) -> VaultResult<()> {
    let object = record
        .as_object()
        .ok_or_else(|| VaultError::InvalidArg("reading 记录必须是 JSON 对象".to_string()))?;
    if object.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err(VaultError::InvalidArg(
            "reading 记录 schemaVersion 必须为 1".to_string(),
        ));
    }
    let media = object
        .get("media")
        .and_then(Value::as_object)
        .ok_or_else(|| VaultError::InvalidArg("reading 记录缺少 media 对象".to_string()))?;
    if media.get("hash").and_then(Value::as_str) != Some(hash) {
        return Err(VaultError::InvalidArg(
            "reading 记录的 media.hash 与文件名不一致".to_string(),
        ));
    }
    let media_path = media.get("path").and_then(Value::as_str).unwrap_or("");
    if !media_path.starts_with("media/doc/") {
        return Err(VaultError::InvalidArg(
            "reading 记录的 media.path 必须位于 media/doc/".to_string(),
        ));
    }
    if !matches!(
        media.get("format").and_then(Value::as_str),
        Some("pdf" | "epub")
    ) {
        return Err(VaultError::InvalidArg(
            "reading 记录的 media.format 必须为 pdf 或 epub".to_string(),
        ));
    }
    if !media.get("title").is_some_and(Value::is_string) {
        return Err(VaultError::InvalidArg(
            "reading 记录的 media.title 必须是字符串".to_string(),
        ));
    }
    if media.get("bytes").and_then(Value::as_u64).is_none() {
        return Err(VaultError::InvalidArg(
            "reading 记录的 media.bytes 必须是非负整数".to_string(),
        ));
    }
    if !media.get("importedAt").is_some_and(Value::is_string) {
        return Err(VaultError::InvalidArg(
            "reading 记录的 media.importedAt 必须是字符串".to_string(),
        ));
    }
    if !object.get("annotations").is_some_and(Value::is_array) {
        return Err(VaultError::InvalidArg(
            "reading 记录的 annotations 必须是数组".to_string(),
        ));
    }
    if let Some(progress) = object.get("progress") {
        if !progress.is_null() {
            let progress = progress.as_object().ok_or_else(|| {
                VaultError::InvalidArg("reading 记录的 progress 必须是对象".to_string())
            })?;
            if let Some(percent) = progress.get("percent") {
                let value = percent.as_f64().ok_or_else(|| {
                    VaultError::InvalidArg("reading 记录的 progress.percent 必须是数字".to_string())
                })?;
                if !(0.0..=1.0).contains(&value) {
                    return Err(VaultError::InvalidArg(
                        "reading 记录的 progress.percent 必须在 0..1".to_string(),
                    ));
                }
            }
        }
    }
    Ok(())
}

fn not_found_or(error: io::Error) -> VaultError {
    if error.kind() == io::ErrorKind::NotFound {
        VaultError::NotFound
    } else {
        error.into()
    }
}

fn warn(detail: &str) {
    tracing::warn!(target: "vault::reading", "{}", detail);
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    use std::os::unix::fs::symlink;

    use serde_json::json;
    use tempfile::tempdir;

    use super::*;
    use crate::ipc::ReadonlyReason;

    fn hash() -> String {
        "ab".repeat(32)
    }

    fn record(hash: &str, media_path: &str) -> Value {
        json!({
            "schemaVersion": 1,
            "media": {
                "hash": hash,
                "path": media_path,
                "format": if media_path.ends_with(".epub") { "epub" } else { "pdf" },
                "title": "测试书",
                "bytes": 12,
                "importedAt": "2026-11-29T00:00:00Z"
            },
            "annotations": []
        })
    }

    fn seed(root: &Path, rel: &str, bytes: &[u8]) {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        fs::write(path, bytes).expect("seed");
    }

    #[test]
    fn writes_reads_and_lists_record() {
        let dir = tempdir().expect("root");
        let root = dir.path();
        let gate = WriteGate::new(None);
        let hash = hash();
        let media_path = format!("media/doc/ab/{hash}.pdf");
        seed(root, &media_path, b"pdf");

        let written =
            write(&gate, root, &hash, record(&hash, &media_path), Some("")).expect("首次写");
        assert_eq!(written.hash, hash);
        assert!(written.bytes > 0);

        let read_back = read(root, &hash).expect("读回");
        assert_eq!(read_back.hash, hash);
        assert_eq!(read_back.record["media"]["title"], "测试书");
        assert_eq!(read_back.sha256, written.sha256);

        let list = list(root).expect("列表");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "测试书");
        assert_eq!(list[0].format, "pdf");
        assert_eq!(list[0].annotation_count, 0);
        assert!(!list[0].orphan);
    }

    #[test]
    fn expected_sha_enforces_create_then_match() {
        let dir = tempdir().expect("root");
        let root = dir.path();
        let gate = WriteGate::new(None);
        let hash = hash();
        let media_path = format!("media/doc/ab/{hash}.pdf");
        seed(root, &media_path, b"pdf");

        let first = write(&gate, root, &hash, record(&hash, &media_path), Some(""))
            .expect("缺失目标允许创建");
        let error = write(&gate, root, &hash, record(&hash, &media_path), Some(""))
            .expect_err("已存在时空 expectedSha 必须冲突");
        assert_eq!(error.code(), "E_CONFLICT");

        write(
            &gate,
            root,
            &hash,
            record(&hash, &media_path),
            Some(&first.sha256),
        )
        .expect("匹配哈希允许写");
        let error = write(
            &gate,
            root,
            &hash,
            record(&hash, &media_path),
            Some(&"00".repeat(32)),
        )
        .expect_err("哈希不匹配必须冲突");
        assert_eq!(error.code(), "E_CONFLICT");
    }

    #[test]
    fn rejects_bad_hash_symlink_readonly_and_oversize() {
        let dir = tempdir().expect("root");
        let root = dir.path();
        let gate = WriteGate::new(None);
        let hash = hash();
        let media_path = format!("media/doc/ab/{hash}.pdf");
        seed(root, &media_path, b"pdf");

        assert_eq!(
            write(&gate, root, "../escape", record(&hash, &media_path), None)
                .expect_err("非法 hash")
                .code(),
            "E_INVALID_ARG"
        );

        #[cfg(unix)]
        {
            let outside = tempdir().expect("outside");
            fs::create_dir_all(root.join(".workbench")).expect("workbench");
            symlink(outside.path(), root.join(".workbench/reading")).expect("symlink");
            assert_eq!(
                write(&gate, root, &hash, record(&hash, &media_path), None)
                    .expect_err("symlink 必须拒绝")
                    .code(),
                "E_PATH_ESCAPE"
            );
        }

        let fresh = tempdir().expect("fresh");
        let readonly = WriteGate::new(Some(ReadonlyReason::LockedByOther));
        assert_eq!(
            write(
                &readonly,
                fresh.path(),
                &hash,
                record(&hash, &media_path),
                None
            )
            .expect_err("只读")
            .code(),
            "E_READONLY"
        );
        assert!(!fresh.path().join(".workbench").exists(), "只读不得触盘");

        let mut huge = record(&hash, &media_path);
        huge["annotations"] = json!([{ "note": "x".repeat(MAX_RECORD_BYTES as usize) }]);
        assert_eq!(
            write(&gate, root, &hash, huge, None)
                .expect_err("超限")
                .code(),
            "E_TOO_LARGE"
        );
    }

    #[test]
    fn list_skips_corrupt_and_marks_orphan() {
        let dir = tempdir().expect("root");
        let root = dir.path();
        let gate = WriteGate::new(None);
        let present = "ab".repeat(32);
        let missing = "cd".repeat(32);
        let corrupt = "ef".repeat(32);
        let present_media = format!("media/doc/ab/{present}.pdf");
        seed(root, &present_media, b"pdf");
        write(
            &gate,
            root,
            &present,
            record(&present, &present_media),
            None,
        )
        .expect("有效记录");
        write(
            &gate,
            root,
            &missing,
            record(&missing, &format!("media/doc/cd/{missing}.pdf")),
            None,
        )
        .expect("孤儿记录");
        seed(
            root,
            &format!(".workbench/reading/{corrupt}.json"),
            b"{not-json",
        );

        let list = list(root).expect("列表");
        assert_eq!(list.len(), 2, "损坏记录必须跳过");
        let present_entry = list
            .iter()
            .find(|entry| entry.hash == present)
            .expect("有效");
        let missing_entry = list
            .iter()
            .find(|entry| entry.hash == missing)
            .expect("孤儿");
        assert!(!present_entry.orphan);
        assert!(missing_entry.orphan);
    }

    #[test]
    fn delete_is_idempotent() {
        let dir = tempdir().expect("root");
        let root = dir.path();
        let gate = WriteGate::new(None);
        let hash = hash();
        let media_path = format!("media/doc/ab/{hash}.pdf");
        seed(root, &media_path, b"pdf");
        write(&gate, root, &hash, record(&hash, &media_path), None).expect("写");
        delete(&gate, root, &hash).expect("删除");
        delete(&gate, root, &hash).expect("重复删除幂等");
        assert_eq!(read(root, &hash).expect_err("已删除").code(), "E_NOT_FOUND");
    }
}
