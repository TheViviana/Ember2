use std::path::Path;

use tauri::State;

use crate::ipc::media::{MediaEntryDto, MediaSaveDto};
use crate::ipc::trash::TrashResultDto;
use crate::ipc::{ErrorPayload, VaultError};
use crate::vault::gate::WriteGate;
use crate::vault::{media, trash, VaultState};

use super::root_of;

#[cfg(test)]
pub(super) struct SaveTestGate {
    done: std::sync::Mutex<bool>,
    condvar: std::sync::Condvar,
    pub(super) thread: std::sync::Mutex<Option<std::thread::ThreadId>>,
}

#[cfg(test)]
impl SaveTestGate {
    pub(super) fn new() -> Self {
        Self {
            done: std::sync::Mutex::new(false),
            condvar: std::sync::Condvar::new(),
            thread: std::sync::Mutex::new(None),
        }
    }

    pub(super) fn release(&self) {
        *self
            .done
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = true;
        self.condvar.notify_all();
    }
}

#[cfg(test)]
pub(super) static SAVE_TEST_GATE: std::sync::OnceLock<std::sync::Arc<SaveTestGate>> =
    std::sync::OnceLock::new();

#[cfg(test)]
fn wait_at_save_test_gate() {
    if let Some(gate) = SAVE_TEST_GATE.get() {
        *gate
            .thread
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(std::thread::current().id());
        let guard = gate
            .done
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _ = gate
            .condvar
            .wait_timeout_while(guard, std::time::Duration::from_secs(10), |done| !*done)
            .expect("media save test gate");
    }
}

fn save_blocking(
    gate: &WriteGate,
    root: &Path,
    source_path: &Path,
) -> Result<MediaSaveDto, ErrorPayload> {
    #[cfg(test)]
    wait_at_save_test_gate();
    media::save(gate, root, source_path)
        .map(MediaSaveDto::from)
        .map_err(ErrorPayload::from)
}

#[tauri::command]
pub async fn media_save(
    state: State<'_, VaultState>,
    source_path: String,
) -> Result<MediaSaveDto, ErrorPayload> {
    // 只复制库根并共享同一把写闸门；State 与读锁守卫不进入阻塞线程。
    let (root, gate) = {
        let slot = state.read();
        let session = &slot.session;
        (root_of(session)?.to_path_buf(), session.gate.clone())
    };
    tauri::async_runtime::spawn_blocking(move || {
        save_blocking(&gate, &root, Path::new(&source_path))
    })
    .await
    .map_err(|error| {
        ErrorPayload::from(VaultError::Io(std::io::Error::other(format!(
            "媒体保存阻塞任务未能执行：{error}"
        ))))
    })?
}

/// 粘贴截图：前端传 base64，后端判型、内容寻址与去重，与磁盘导入同一条管线。
#[tauri::command]
pub fn media_save_bytes(
    state: State<'_, VaultState>,
    data: String,
) -> Result<MediaSaveDto, ErrorPayload> {
    let slot = state.read();
    let session = &slot.session;
    let root = root_of(session)?;
    let bytes = media::decode_base64(&data).map_err(ErrorPayload::from)?;
    media::save_bytes(&session.gate, root, &bytes)
        .map(MediaSaveDto::from)
        .map_err(ErrorPayload::from)
}

#[tauri::command]
pub fn media_list(state: State<'_, VaultState>) -> Result<Vec<MediaEntryDto>, ErrorPayload> {
    let slot = state.read();
    let root = root_of(&slot.session)?;
    media::list(root)
        .map(|entries| entries.into_iter().map(MediaEntryDto::from).collect())
        .map_err(ErrorPayload::from)
}

/// 删除媒体：额外限定 `media/` 前缀，避免用媒体入口删文档。
#[tauri::command]
pub fn media_delete(
    state: State<'_, VaultState>,
    path: String,
) -> Result<TrashResultDto, ErrorPayload> {
    let slot = state.read();
    let session = &slot.session;
    let root = root_of(session)?;
    if !path.replace('\\', "/").starts_with("media/") {
        return Err(ErrorPayload::from(VaultError::InvalidArg(
            "media_delete 只接受 media/ 下的相对路径".to_string(),
        )));
    }
    trash::delete(&session.gate, root, &path)
        .map(TrashResultDto::from)
        .map_err(ErrorPayload::from)
}
