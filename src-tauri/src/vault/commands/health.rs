use tauri::State;

use crate::ipc::health::VaultHealthReportDto;
use crate::ipc::ErrorPayload;
use crate::vault::{health, VaultState};

use super::root_of;

/// 库健康检查（只读）：孤立媒体 / 缺失附件 / 索引一致性。
///
/// 会读全库正文，放在阻塞线程里跑；不持写闸，体检期间正常编辑不受影响。
#[tauri::command]
pub async fn vault_health_scan(
    state: State<'_, VaultState>,
) -> Result<VaultHealthReportDto, ErrorPayload> {
    let root = {
        let slot = state.read();
        root_of(&slot.session)?.to_path_buf()
    };
    tauri::async_runtime::spawn_blocking(move || {
        health::check(&root)
            .map(VaultHealthReportDto::from)
            .map_err(ErrorPayload::from)
    })
    .await
    .map_err(|error| {
        ErrorPayload::from(crate::ipc::VaultError::Io(std::io::Error::other(format!(
            "健康检查任务未能执行：{error}"
        ))))
    })?
}
