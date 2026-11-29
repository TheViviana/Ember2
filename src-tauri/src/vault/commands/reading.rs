use serde_json::Value;
use tauri::State;

use crate::ipc::reading::{ReadingReadDto, ReadingSummaryDto, ReadingWriteDto};
use crate::ipc::ErrorPayload;
use crate::vault::{reading, VaultState};

use super::root_of;

#[tauri::command]
pub fn reading_read(
    state: State<'_, VaultState>,
    hash: String,
) -> Result<ReadingReadDto, ErrorPayload> {
    let slot = state.read();
    let root = root_of(&slot.session)?;
    reading::read(root, &hash)
        .map(ReadingReadDto::from)
        .map_err(ErrorPayload::from)
}

#[tauri::command]
pub fn reading_write(
    state: State<'_, VaultState>,
    hash: String,
    record: Value,
    expected_sha: Option<String>,
) -> Result<ReadingWriteDto, ErrorPayload> {
    let slot = state.read();
    let session = &slot.session;
    let root = root_of(session)?;
    reading::write(&session.gate, root, &hash, record, expected_sha.as_deref())
        .map(ReadingWriteDto::from)
        .map_err(ErrorPayload::from)
}

#[tauri::command]
pub fn reading_list(state: State<'_, VaultState>) -> Result<Vec<ReadingSummaryDto>, ErrorPayload> {
    let slot = state.read();
    let root = root_of(&slot.session)?;
    reading::list(root)
        .map(|items| items.into_iter().map(ReadingSummaryDto::from).collect())
        .map_err(ErrorPayload::from)
}

#[tauri::command]
pub fn reading_delete(state: State<'_, VaultState>, hash: String) -> Result<(), ErrorPayload> {
    let slot = state.read();
    let session = &slot.session;
    let root = root_of(session)?;
    reading::delete(&session.gate, root, &hash).map_err(ErrorPayload::from)
}
