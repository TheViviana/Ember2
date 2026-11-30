//! 机器级新手引导标记（不绑定 vaultId）。
//!
//! 标记落在应用级状态目录（与 `libraries.json`、`machine-id` 同址），
//! 只回答「这台机器是否跑过首次引导」。新建/切换知识库不会重置它，
//! 因此空库默认保持完全空白；示例画布只能由帮助面板主动创建。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::ipc::{ErrorPayload, VaultError, VaultResult};
use crate::vault::{atomic, paths, watch};

/// 标记文件名（与应用锁、库表同目录）。
const ONBOARDING_FILE: &str = "onboarding.json";
/// 标记 schema 版本；未知版本按未引导处理，但不覆盖原文件。
const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OnboardingFile {
    schema_version: u32,
    guided: bool,
}

/// 标记文件绝对路径。
pub fn marker_path(base: &Path) -> PathBuf {
    base.join(ONBOARDING_FILE)
}

/// 读取标记：缺失、损坏或版本不认识一律返回 false，绝不因读取失败写盘。
pub fn guided(base: &Path) -> bool {
    let bytes = match fs::read(marker_path(base)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return false,
        Err(error) => {
            watch::warn(&format!("onboarding.json 读取失败：{error}"));
            return false;
        }
    };
    match serde_json::from_slice::<OnboardingFile>(&bytes) {
        Ok(file) if file.schema_version == SCHEMA_VERSION => file.guided,
        Ok(file) => {
            watch::warn(&format!(
                "onboarding.json schemaVersion={} 不受支持，按未引导处理",
                file.schema_version
            ));
            false
        }
        Err(error) => {
            watch::warn(&format!("onboarding.json 解析失败：{error}"));
            false
        }
    }
}

/// 写入标记：原子写，父目录不存在时自动创建。
pub fn mark_guided(base: &Path) -> VaultResult<()> {
    let file = OnboardingFile {
        schema_version: SCHEMA_VERSION,
        guided: true,
    };
    let bytes = serde_json::to_vec_pretty(&file)
        .map_err(|error| VaultError::InvalidArg(format!("onboarding.json 序列化失败：{error}")))?;
    atomic::write_atomic(&marker_path(base), &bytes)?;
    Ok(())
}

/// 查询本机是否已完成首次引导。
#[tauri::command]
pub fn onboarding_status() -> bool {
    guided(&paths::app_support_dir())
}

/// 标记本机已完成首次引导；写盘失败会作为 IPC 错误上报，调用方不得据此假定成功。
#[tauri::command]
pub fn onboarding_mark() -> Result<(), ErrorPayload> {
    mark_guided(&paths::app_support_dir()).map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn missing_marker_is_not_guided() {
        let base = tempdir().expect("state");
        assert!(!guided(base.path()));
        assert!(!marker_path(base.path()).exists(), "读取不得创建文件");
    }

    #[test]
    fn mark_roundtrip_is_machine_scoped() {
        let base = tempdir().expect("state");
        mark_guided(base.path()).expect("mark");
        assert!(guided(base.path()));
        let text = fs::read_to_string(marker_path(base.path())).expect("read");
        assert!(text.contains("\"guided\": true"));
    }

    #[test]
    fn corrupt_or_unknown_version_is_treated_as_not_guided() {
        let base = tempdir().expect("state");
        fs::write(marker_path(base.path()), b"{not json").expect("seed");
        assert!(!guided(base.path()));

        fs::write(
            marker_path(base.path()),
            br#"{"schemaVersion":99,"guided":true}"#,
        )
        .expect("seed");
        assert!(!guided(base.path()));
        assert!(marker_path(base.path()).exists(), "未知版本不得删除原文件");
    }
}
