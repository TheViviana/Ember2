//! 从备份恢复（`backup_export` 的逆操作）。
//!
//! 三步，任一步失败都不留半截状态：
//! 1. **预检**：解析 `manifest.json`，逐文件核对源备份的大小与 sha256，并把每个目标路径
//!    交给 `backup::backup_path` 做库内边界校验（`.workbench/reading` 与画布是精确例外）。
//! 2. **恢复前快照**：用同一套导出逻辑把当前库整份导到库外同级目录，路径随报告返回。
//! 3. **写入**：逐文件 `copy_file`（临时文件 → 原子发布 → 回读 sha256 复核），并再次比对
//!    manifest 记录的哈希；库内存在但备份里没有的文件保持不动（恢复只覆盖、不删除）。
//!
//! 恢复全程持有写闸，避免与编辑器保存交叉；写成功仍要登记自写，否则监听会把它们当成外部修改。

use std::fs;
use std::path::{Path, PathBuf};

use crate::ipc::{VaultError, VaultResult};
use crate::vault::backup;
use crate::vault::gate::{self, WriteGate};
use crate::vault::identity;

/// 恢复结果：`written` 供调用方登记自写（不进入 DTO）。
#[derive(Debug, Clone)]
pub struct RestoreOutcome {
    pub report: RestoreReport,
    pub written: Vec<(String, String)>,
}

#[derive(Debug, Clone)]
pub struct RestoreReport {
    pub path: String,
    pub snapshot_path: String,
    pub backup_created_at: String,
    pub files: usize,
    pub added: usize,
    pub overwritten: usize,
    pub bytes: u64,
    pub created_at: String,
}

/// 从 `source`（一次 `backup_export` 的产物目录）恢复进当前库 `root`。
pub fn restore(gate: &WriteGate, root: &Path, source: &Path) -> VaultResult<RestoreOutcome> {
    let manifest = load_manifest(source, root)?;
    let total = manifest.files.iter().try_fold(0u64, |sum, entry| {
        sum.checked_add(entry.bytes)
            .ok_or_else(|| VaultError::InvalidArg("备份总字节数溢出".to_string()))
    })?;
    // 预检不写任何东西：任何一项不符就整批放弃，用户看到的是一句原因而不是半个库。
    let mut plan = Vec::with_capacity(manifest.files.len());
    for entry in &manifest.files {
        plan.push((entry.clone(), verify_source(source, root, entry)?));
    }

    let snapshot = snapshot_path(root)?;
    let permit = gate.enter()?;
    let _snapshot = backup::export(root, &snapshot).map_err(|error| {
        VaultError::Io(std::io::Error::other(format!(
            "恢复前快照失败，已放弃恢复：{error}"
        )))
    })?;

    let mut written = Vec::with_capacity(plan.len());
    let mut added = 0usize;
    let mut overwritten = 0usize;
    for (entry, from) in &plan {
        let target = backup::backup_path(root, &entry.path)?;
        let existed = fs::symlink_metadata(&target).is_ok();
        let (bytes, sha256) = backup::copy_file(from, &target)
            .map_err(|error| gate::map_write_result(gate, error))?;
        if sha256 != entry.sha256 {
            return Err(VaultError::Io(std::io::Error::other(format!(
                "恢复后哈希与备份不一致：{}",
                entry.path
            ))));
        }
        if bytes != entry.bytes {
            return Err(VaultError::Io(std::io::Error::other(format!(
                "恢复后大小与备份不一致：{}",
                entry.path
            ))));
        }
        if existed {
            overwritten += 1;
        } else {
            added += 1;
        }
        written.push((entry.path.clone(), sha256));
    }
    drop(permit);

    Ok(RestoreOutcome {
        report: RestoreReport {
            path: source.to_string_lossy().to_string(),
            snapshot_path: snapshot.to_string_lossy().to_string(),
            backup_created_at: manifest.created_at.clone(),
            files: plan.len(),
            added,
            overwritten,
            bytes: total,
            created_at: identity::now_iso8601(),
        },
        written,
    })
}

/// 读 manifest 并校验：绝对路径、不在库内、版本受支持。
fn load_manifest(source: &Path, root: &Path) -> VaultResult<backup::Manifest> {
    if !source.is_absolute() {
        return Err(VaultError::InvalidArg("备份路径必须是绝对路径".to_string()));
    }
    if backup::is_inside(root, source) {
        return Err(VaultError::InvalidArg("备份路径不能位于库内".to_string()));
    }
    if !source.is_dir() {
        return Err(VaultError::InvalidArg(
            "备份路径必须是已存在的目录".to_string(),
        ));
    }
    let path = source.join(backup::MANIFEST_NAME);
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(VaultError::InvalidArg(
                "该目录不是 Ember 备份（缺少 manifest.json）".to_string(),
            ));
        }
        Err(error) => return Err(error.into()),
    };
    let manifest: backup::Manifest = serde_json::from_slice(&bytes)
        .map_err(|error| VaultError::InvalidArg(format!("manifest.json 解析失败：{error}")))?;
    if manifest.version != backup::MANIFEST_VERSION {
        return Err(VaultError::InvalidArg(format!(
            "不支持的备份版本：{}",
            manifest.version
        )));
    }
    Ok(manifest)
}

/// 单文件预检：源必须是普通文件、大小与哈希都要和 manifest 一致，并把目标路径走一遍库内校验。
fn verify_source(
    source: &Path,
    root: &Path,
    entry: &backup::ManifestEntry,
) -> VaultResult<PathBuf> {
    let from = backup::backup_path(source, &entry.path)?;
    let metadata = fs::symlink_metadata(&from).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            VaultError::NotFound
        } else {
            error.into()
        }
    })?;
    if metadata.file_type().is_symlink() || !metadata.file_type().is_file() {
        return Err(VaultError::InvalidArg(format!(
            "备份中的 {} 不是普通文件",
            entry.path
        )));
    }
    if metadata.len() != entry.bytes {
        return Err(VaultError::InvalidArg(format!(
            "备份文件大小不符：{}（记录 {}，实际 {}）",
            entry.path,
            entry.bytes,
            metadata.len()
        )));
    }
    if crate::vault::atomic::hash_file(&from)? != entry.sha256 {
        return Err(VaultError::InvalidArg(format!(
            "备份文件哈希不符：{}",
            entry.path
        )));
    }
    // 目标侧同样要过边界校验：manifest 是外部文件，不能凭它写出库外。
    backup::backup_path(root, &entry.path)?;
    Ok(from)
}

/// 恢复前快照目录：库外同级，名字带库名与时间戳；已存在就追加序号，绝不覆盖。
fn snapshot_path(root: &Path) -> VaultResult<PathBuf> {
    let parent = root.parent().ok_or_else(|| {
        VaultError::InvalidArg("库路径缺少父目录，无法放置恢复前快照".to_string())
    })?;
    let name = root
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| VaultError::InvalidArg("库目录名不是合法 UTF-8".to_string()))?;
    let stamp: String = identity::now_iso8601()
        .chars()
        .filter(char::is_ascii_digit)
        .collect();
    for sequence in 1..=99u32 {
        let suffix = if sequence == 1 {
            String::new()
        } else {
            format!("-{sequence}")
        };
        let candidate = parent.join(format!("{name}-restore-snapshot-{stamp}{suffix}"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(VaultError::InvalidArg(
        "同一时刻的恢复前快照过多，请稍后重试".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;
    use crate::vault::backup::export;

    fn seed(root: &Path, rel: &str, bytes: &[u8]) {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        fs::write(path, bytes).expect("seed");
    }

    fn vault_with(text: &str) -> tempfile::TempDir {
        let dir = tempdir().expect("root");
        seed(dir.path(), "a.md", text.as_bytes());
        seed(dir.path(), "notes/b.md", b"# B\n");
        seed(dir.path(), "media/image/ab/cat.png", b"\x89PNG");
        dir
    }

    fn backup_of(root: &Path, out: &Path) -> PathBuf {
        let target = out.join("EmberBackup");
        export(root, &target).expect("export");
        target
    }

    #[test]
    fn restore_overwrites_existing_and_keeps_extra_files() {
        let source = vault_with("# A raw\n");
        let out = tempdir().expect("out");
        let backup = backup_of(source.path(), out.path());
        // 备份之后库内改内容、加新文件：恢复只覆盖备份里的那份，新文件保持不动。
        seed(source.path(), "a.md", b"# A edited\n");
        seed(source.path(), "later.md", b"# later\n");

        let gate = WriteGate::new(None);
        let outcome = restore(&gate, source.path(), &backup).expect("restore");

        assert_eq!(
            fs::read(source.path().join("a.md")).expect("a"),
            b"# A raw\n"
        );
        assert_eq!(
            fs::read(source.path().join("later.md")).expect("later"),
            b"# later\n",
            "恢复不删除备份里没有的文件"
        );
        assert_eq!(outcome.report.files, 3);
        assert_eq!(outcome.report.added, 0);
        assert_eq!(outcome.report.overwritten, 3);
        assert_eq!(outcome.written.len(), 3);
        assert!(
            Path::new(&outcome.report.snapshot_path).is_dir(),
            "恢复前快照必须落盘"
        );
        assert_eq!(
            fs::read(Path::new(&outcome.report.snapshot_path).join("a.md")).expect("snapshot"),
            b"# A edited\n",
            "快照保存的是恢复前的现场"
        );
    }

    #[test]
    fn restore_counts_added_files_when_vault_was_emptied() {
        let source = vault_with("# A\n");
        let out = tempdir().expect("out");
        let backup = backup_of(source.path(), out.path());
        fs::remove_file(source.path().join("a.md")).expect("remove");

        let gate = WriteGate::new(None);
        let outcome = restore(&gate, source.path(), &backup).expect("restore");
        assert_eq!(outcome.report.added, 1);
        assert_eq!(outcome.report.overwritten, 2);
        assert_eq!(fs::read(source.path().join("a.md")).expect("a"), b"# A\n");
    }

    #[test]
    fn tampered_backup_is_rejected_before_any_write() {
        let source = vault_with("# A live\n");
        let out = tempdir().expect("out");
        let backup = backup_of(source.path(), out.path());
        fs::write(backup.join("a.md"), b"# A tampered\n").expect("tamper");

        let gate = WriteGate::new(None);
        let error = restore(&gate, source.path(), &backup).expect_err("哈希不符必须拒绝");
        assert_eq!(error.code(), "E_INVALID_ARG");
        assert_eq!(
            fs::read(source.path().join("a.md")).expect("a"),
            b"# A live\n",
            "预检失败时库内文件一个字节都不许动"
        );
        let prefix = format!(
            "{}-restore-snapshot-",
            source
                .path()
                .file_name()
                .expect("name")
                .to_string_lossy()
                .to_string()
        );
        let leftovers: Vec<_> = fs::read_dir(source.path().parent().expect("parent"))
            .expect("read")
            .filter_map(|item| item.ok())
            .map(|item| item.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(&prefix))
            .collect();
        assert!(leftovers.is_empty(), "预检失败不得生成快照：{leftovers:?}");
    }

    #[test]
    fn restore_rejects_missing_manifest_and_relative_path() {
        let source = vault_with("# A\n");
        let out = tempdir().expect("out");
        let backup = backup_of(source.path(), out.path());
        let gate = WriteGate::new(None);

        assert_eq!(
            restore(&gate, source.path(), Path::new("backup"))
                .expect_err("相对路径")
                .code(),
            "E_INVALID_ARG"
        );
        fs::remove_file(backup.join("manifest.json")).expect("remove");
        assert_eq!(
            restore(&gate, source.path(), &backup)
                .expect_err("缺 manifest")
                .code(),
            "E_INVALID_ARG"
        );
    }

    #[test]
    fn restore_refuses_backup_inside_vault() {
        let source = vault_with("# A\n");
        let inner = source.path().join("backup-inside");
        fs::create_dir_all(&inner).expect("dir");
        let gate = WriteGate::new(None);
        assert_eq!(
            restore(&gate, source.path(), &inner)
                .expect_err("库内备份")
                .code(),
            "E_INVALID_ARG"
        );
    }

    #[test]
    fn restore_refuses_manifest_path_escape() {
        let source = vault_with("# A\n");
        let out = tempdir().expect("out");
        let backup = backup_of(source.path(), out.path());
        let manifest_path = backup.join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).expect("read")).expect("json");
        manifest["files"][0]["path"] = serde_json::Value::String("../escape.md".to_string());
        fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest).expect("json"),
        )
        .expect("write");

        let gate = WriteGate::new(None);
        let error = restore(&gate, source.path(), &backup).expect_err("越界路径必须拒绝");
        assert_eq!(error.code(), "E_PATH_ESCAPE");
    }
}
