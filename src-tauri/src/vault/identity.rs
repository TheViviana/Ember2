use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use ulid::Ulid;

use crate::ipc::{VaultError, VaultResult};
use crate::vault::{atomic, paths, watch};

/// 当前设置文件 schema 版本（与旧库一致，只认 v1）。
pub const SETTINGS_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultIdentity {
    pub vault_id: String,
    pub schema_version: u32,
}

/// 读取库身份；缺失时才创建。既有 `settings.json` **一字节都不改写**。
///
/// M13：`settings.json` 损坏时不再让整库打不开——与 `libraries.json` 一致，
/// 先隔离改名为 `.bak` 留证，再重建默认设置，让库继续可用。
pub fn ensure_identity(root: &Path) -> VaultResult<VaultIdentity> {
    let file = paths::settings_file(root);
    match fs::read_to_string(&file) {
        Ok(text) => match parse_identity(&text) {
            Ok(identity) => Ok(identity),
            Err(error) => {
                quarantine_settings(&file);
                match create_identity(root, &file) {
                    Ok(identity) => Ok(identity),
                    Err(rebuild) => Err(VaultError::InvalidArg(format!(
                        "settings.json 损坏（{error}），备份后重建失败：{rebuild}"
                    ))),
                }
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => create_identity(root, &file),
        // 存在但读不出来时不能重建身份，否则会静默换掉库 ID。
        Err(error) => Err(error.into()),
    }
}

/// 隔离损坏的 settings.json：改名 `settings.json.bak` 保留原始字节供排查；
/// 备份失败只告警，不阻断重建。
fn quarantine_settings(file: &Path) {
    let backup = file.with_extension("json.bak");
    match fs::rename(file, &backup) {
        Ok(()) => watch::warn(&format!(
            "settings.json 损坏，已隔离为 {}",
            backup.display()
        )),
        Err(error) => watch::warn(&format!("损坏的 settings.json 备份失败：{error}")),
    }
}

fn parse_identity(text: &str) -> VaultResult<VaultIdentity> {
    let value: serde_json::Value = serde_json::from_str(text)
        .map_err(|error| VaultError::InvalidArg(format!("settings.json 解析失败：{error}")))?;
    let schema_version = value
        .get("schemaVersion")
        .and_then(|item| item.as_u64())
        .ok_or_else(|| VaultError::InvalidArg("settings.json 缺少 schemaVersion".to_string()))?;
    if schema_version != u64::from(SETTINGS_SCHEMA_VERSION) {
        return Err(VaultError::InvalidArg(format!(
            "settings.json schemaVersion={schema_version}，当前只支持 {SETTINGS_SCHEMA_VERSION}"
        )));
    }
    let vault_id = value
        .get("vault")
        .and_then(|item| item.get("id"))
        .and_then(|item| item.as_str())
        .filter(|item| !item.is_empty())
        .ok_or_else(|| VaultError::InvalidArg("settings.json 缺少 vault.id".to_string()))?;
    Ok(VaultIdentity {
        vault_id: vault_id.to_string(),
        schema_version: SETTINGS_SCHEMA_VERSION,
    })
}

fn create_identity(root: &Path, file: &Path) -> VaultResult<VaultIdentity> {
    let vault_id = Ulid::generate().to_string();
    let name = root
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "Ember Vault".to_string());
    let settings = serde_json::json!({
        "schemaVersion": SETTINGS_SCHEMA_VERSION,
        "vault": {
            "id": vault_id,
            "name": name,
            "createdAt": now_iso8601(),
        },
        "ui": {},
        "linkOverrides": {},
    });
    let bytes = serde_json::to_vec_pretty(&settings)
        .map_err(|error| VaultError::InvalidArg(format!("settings.json 序列化失败：{error}")))?;
    fs::create_dir_all(paths::workbench(root))?;
    atomic::write_atomic(file, &bytes)?;
    Ok(VaultIdentity {
        vault_id,
        schema_version: SETTINGS_SCHEMA_VERSION,
    })
}

pub(crate) fn now_iso8601() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0);
    iso8601_from_unix(seconds)
}

fn iso8601_from_unix(seconds: u64) -> String {
    let days = (seconds / 86_400) as i64;
    let rest = seconds % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rest / 3_600,
        (rest % 3_600) / 60,
        rest % 60
    )
}

/// Howard Hinnant 的 civil_from_days：1970-01-01 起的天数 → 公历年月日。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let shifted = days + 719_468;
    let era = if shifted >= 0 {
        shifted
    } else {
        shifted - 146_096
    } / 146_097;
    let day_of_era = shifted - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let mp = (5 * day_of_year + 2) / 153;
    let day = (day_of_year - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn creates_identity_once_and_is_idempotent() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path();
        let first = ensure_identity(root).expect("首次创建");
        assert_eq!(first.vault_id.len(), 26, "ULID 应为 26 位");
        assert_eq!(first.schema_version, 1);
        assert!(paths::settings_file(root).is_file());

        let second = ensure_identity(root).expect("二次读取");
        assert_eq!(first, second);
    }

    #[test]
    fn existing_settings_bytes_untouched() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path();
        fs::create_dir_all(paths::workbench(root)).expect("workbench");
        let original = br#"{"schemaVersion":1,"vault":{"id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","name":"old","extra":true},"ui":{"theme":"dark"},"linkOverrides":{}}"#;
        fs::write(paths::settings_file(root), original).expect("write");

        let identity = ensure_identity(root).expect("读取旧库");
        assert_eq!(identity.vault_id, "01ARZ3NDEKTSV4RRFFQ69G5FAV");
        let after = fs::read(paths::settings_file(root)).expect("read back");
        assert_eq!(after, original, "既有 settings.json 不得被改写");
    }

    #[test]
    fn malformed_settings_are_quarantined_and_rebuilt() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path();
        fs::create_dir_all(paths::workbench(root)).expect("workbench");
        let original = b"{\"vault\":{}}";
        fs::write(paths::settings_file(root), original).expect("write");

        let identity = ensure_identity(root).expect("损坏时应隔离重建，而不是让整库打不开");
        assert_eq!(identity.schema_version, 1);
        assert_eq!(identity.vault_id.len(), 26, "重建后应是新的 ULID");

        let backup = paths::settings_file(root).with_extension("json.bak");
        assert_eq!(
            fs::read(&backup).expect("必须留下 .bak 备份"),
            original,
            "损坏内容应原样保留供排查"
        );
        assert!(
            paths::settings_file(root).is_file(),
            "应重建默认 settings.json"
        );
    }

    /// H13：库目录不可读时必须报错，绝不能把 EACCES 当成“没有 settings”去重建身份。
    /// 否则启动失败会被静默吞成空库，前端永远到不了 failed 态。
    #[cfg(unix)]
    #[test]
    fn unreadable_settings_dir_returns_error_instead_of_rebuilding() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempdir().expect("tempdir");
        let root = dir.path();
        let workbench = paths::workbench(root);
        fs::create_dir_all(&workbench).expect("workbench");
        let original = br#"{"schemaVersion":1,"vault":{"id":"01ARZ3NDEKTSV4RRFFQ69G5FAV"}}"#;
        let settings = paths::settings_file(root);
        fs::write(&settings, original).expect("write");

        fs::set_permissions(&workbench, fs::Permissions::from_mode(0o000)).expect("chmod 000");
        let result = ensure_identity(root);
        // 先恢复权限再断言，保证 tempdir 能正常清理。
        fs::set_permissions(&workbench, fs::Permissions::from_mode(0o700)).expect("chmod 700");

        match result {
            Err(VaultError::Io(error)) => {
                assert_eq!(error.kind(), std::io::ErrorKind::PermissionDenied);
            }
            other => panic!("不可读的 .workbench 必须报错而不是重建身份，实际：{other:?}"),
        }
        assert_eq!(
            fs::read(&settings).expect("read back"),
            original,
            "不得静默重建 settings.json"
        );
    }

    #[test]
    fn iso8601_epoch_and_known_instant() {
        assert_eq!(iso8601_from_unix(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso8601_from_unix(1_700_000_000), "2023-11-14T22:13:20Z");
    }

    #[test]
    fn iso8601_covers_2000_to_2100() {
        for (seconds, expected) in [
            (946_684_800_u64, "2000-01-01T00:00:00Z"),
            (978_220_800, "2000-12-31T00:00:00Z"),
            (1_709_164_800, "2024-02-29T00:00:00Z"),
            (1_709_251_200, "2024-03-01T00:00:00Z"),
            (4_107_456_000, "2100-02-28T00:00:00Z"),
            (4_107_542_400, "2100-03-01T00:00:00Z"),
            (4_133_980_799, "2100-12-31T23:59:59Z"),
        ] {
            assert_eq!(
                iso8601_from_unix(seconds),
                expected,
                "时间戳 {seconds} 换算漂移"
            );
        }
    }

    #[test]
    fn leap_day_rules_hold_at_century_boundaries() {
        // 2000 是闰年（能被 400 整除）；2100 不是（能被 100 整除但不能被 400 整除），
        // 闰年写死 29 天或按 4 年一闰都会在这两个年份出错。
        for (seconds, expected) in [
            (951_696_000_u64, "2000-02-28T00:00:00Z"),
            (951_782_400, "2000-02-29T00:00:00Z"),
            (951_868_800, "2000-03-01T00:00:00Z"),
            (4_107_456_000, "2100-02-28T00:00:00Z"),
            (4_107_542_400, "2100-03-01T00:00:00Z"),
        ] {
            assert_eq!(
                iso8601_from_unix(seconds),
                expected,
                "闰年边界 {seconds} 换算漂移"
            );
        }
    }

    #[test]
    fn iso8601_handles_32_bit_time_boundary() {
        assert_eq!(iso8601_from_unix(2_147_483_647), "2038-01-19T03:14:07Z");
        assert_eq!(iso8601_from_unix(2_147_483_648), "2038-01-19T03:14:08Z");
    }
}
