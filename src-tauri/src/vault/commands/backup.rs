use std::path::Path;

use tauri::State;

use crate::ipc::backup::{
    BackupDestinationDto, BackupInspectDto, BackupReportDto, BackupRestoreReportDto,
};
use crate::ipc::ErrorPayload;
use crate::vault::{backup, restore, VaultState};

use super::root_of;

/// 校验备份位置（只校验，不持久化）。
#[tauri::command]
pub fn backup_destination(
    state: State<'_, VaultState>,
    destination: String,
) -> Result<BackupDestinationDto, ErrorPayload> {
    let slot = state.read();
    let root = root_of(&slot.session)?;
    backup::check_destination(root, Path::new(&destination))
        .map(BackupDestinationDto::from)
        .map_err(ErrorPayload::from)
}

/// 导出备份；目标必须不存在，导出全程只读源库、不持写锁。
#[tauri::command]
pub fn backup_export(
    state: State<'_, VaultState>,
    destination: String,
) -> Result<BackupReportDto, ErrorPayload> {
    let slot = state.read();
    let root = root_of(&slot.session)?;
    backup::export(root, Path::new(&destination))
        .map(BackupReportDto::from)
        .map_err(ErrorPayload::from)
}

/// 从备份恢复：先预检（含入库边界与哈希），再落恢复前快照，最后逐文件原子覆盖。
///
/// 恢复会连续写大量文件，放在阻塞线程里跑；成功后按文件登记自写，避免监听当成外部修改。
#[tauri::command]
pub async fn backup_restore(
    state: State<'_, VaultState>,
    destination: String,
) -> Result<BackupRestoreReportDto, ErrorPayload> {
    let (root, gate, writes) = {
        let slot = state.read();
        let session = &slot.session;
        (
            session.root.clone(),
            session.gate.clone(),
            session.writes.clone(),
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        let outcome =
            restore::restore(&gate, &root, Path::new(&destination)).map_err(ErrorPayload::from)?;
        for (path, sha256) in &outcome.written {
            writes.note_write(path, sha256);
        }
        Ok(BackupRestoreReportDto::from(outcome.report))
    })
    .await
    .map_err(|error| {
        ErrorPayload::from(crate::ipc::VaultError::Io(std::io::Error::other(format!(
            "恢复阻塞任务未能执行：{error}"
        ))))
    })?
}

/// 校验备份：解析 manifest.json 并逐文件核对大小与 sha256。
#[tauri::command]
pub fn backup_inspect(destination: String) -> Result<BackupInspectDto, ErrorPayload> {
    backup::inspect(Path::new(&destination))
        .map(BackupInspectDto::from)
        .map_err(ErrorPayload::from)
}
