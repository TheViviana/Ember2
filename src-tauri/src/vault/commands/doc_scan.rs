use std::path::Path;
#[cfg(test)]
use std::sync::{Condvar, Mutex, OnceLock};
#[cfg(test)]
use std::time::Duration;

use tauri::State;

use crate::ipc::doc::{ScanDocDto, ScanPageDto};
use crate::ipc::{ErrorPayload, VaultError};
use crate::vault::{scan, VaultState};

use super::root_of;

#[cfg(test)]
pub(super) struct ScanTestGate {
    done: Mutex<bool>,
    condvar: Condvar,
    pub(super) thread: Mutex<Option<std::thread::ThreadId>>,
}

#[cfg(test)]
impl ScanTestGate {
    pub(super) fn new() -> Self {
        Self {
            done: Mutex::new(false),
            condvar: Condvar::new(),
            thread: Mutex::new(None),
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
pub(super) static SCAN_TEST_GATE: OnceLock<std::sync::Arc<ScanTestGate>> = OnceLock::new();

#[cfg(test)]
pub(super) fn wait_at_scan_test_gate() {
    if let Some(gate) = SCAN_TEST_GATE.get() {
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
            .wait_timeout_while(guard, Duration::from_secs(10), |done| !*done)
            .expect("scan test gate");
    }
}

#[tauri::command]
pub async fn vault_scan(state: State<'_, VaultState>) -> Result<Vec<ScanDocDto>, ErrorPayload> {
    let root = {
        let slot = state.read();
        root_of(&slot.session)?.to_path_buf()
    };
    tauri::async_runtime::spawn_blocking(move || scan_root(&root))
        .await
        .map_err(scan_join_error)?
}

fn scan_root(root: &Path) -> Result<Vec<ScanDocDto>, ErrorPayload> {
    #[cfg(test)]
    wait_at_scan_test_gate();
    scan::scan(root)
        .map(|docs| docs.into_iter().map(ScanDocDto::from).collect())
        .map_err(ErrorPayload::from)
}

fn scan_join_error(error: impl std::fmt::Display) -> ErrorPayload {
    ErrorPayload::from(VaultError::Io(std::io::Error::other(format!(
        "扫描阻塞任务未能执行：{error}"
    ))))
}

const DEFAULT_SCAN_PAGE_LIMIT: usize = 200;
const MAX_SCAN_PAGE_LIMIT: usize = 500;
const SCAN_CURSOR_PREFIX: &str = "scan-v1:";

pub(super) fn scan_page(
    docs: Vec<ScanDocDto>,
    cursor: Option<String>,
    limit: Option<usize>,
) -> Result<ScanPageDto, ErrorPayload> {
    let limit = limit.unwrap_or(DEFAULT_SCAN_PAGE_LIMIT);
    if !(1..=MAX_SCAN_PAGE_LIMIT).contains(&limit) {
        return Err(ErrorPayload::new(
            "E_INVALID_ARG",
            format!("limit 必须在 1–{MAX_SCAN_PAGE_LIMIT} 之间"),
        ));
    }
    let offset = match cursor {
        Some(cursor) => decode_scan_cursor(&cursor)?,
        None => 0,
    };
    if offset > docs.len() {
        return Err(ErrorPayload::new(
            "E_INVALID_ARG",
            "分页游标超出当前扫描结果范围，请从第一页重新扫描".to_string(),
        ));
    }
    let end = offset.saturating_add(limit).min(docs.len());
    let items = docs[offset..end].to_vec();
    let next_cursor = if end < docs.len() {
        Some(encode_scan_cursor(end))
    } else {
        None
    };
    Ok(ScanPageDto { items, next_cursor })
}

pub(super) fn encode_scan_cursor(offset: usize) -> String {
    use base64::Engine as _;
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(format!("{SCAN_CURSOR_PREFIX}{offset}"));
    format!("v1.{encoded}")
}

pub(super) fn decode_scan_cursor(cursor: &str) -> Result<usize, ErrorPayload> {
    use base64::Engine as _;
    let invalid = || {
        ErrorPayload::new(
            "E_INVALID_ARG",
            "无效的扫描分页游标，请从第一页重新扫描".to_string(),
        )
    };
    let encoded = cursor.strip_prefix("v1.").ok_or_else(invalid)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| invalid())?;
    let text = String::from_utf8(bytes).map_err(|_| invalid())?;
    let offset = text
        .strip_prefix(SCAN_CURSOR_PREFIX)
        .ok_or_else(invalid)?
        .parse::<usize>()
        .map_err(|_| invalid())?;
    Ok(offset)
}

#[tauri::command]
pub async fn vault_scan_page(
    state: State<'_, VaultState>,
    cursor: Option<String>,
    limit: Option<usize>,
) -> Result<ScanPageDto, ErrorPayload> {
    let root = {
        let slot = state.read();
        root_of(&slot.session)?.to_path_buf()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let docs = scan_root(&root)?;
        scan_page(docs, cursor, limit)
    })
    .await
    .map_err(scan_join_error)?
}
