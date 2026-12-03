use std::path::Path;

use tauri::State;

use crate::ipc::doc::WriteDocDto;
use crate::ipc::{ErrorPayload, VaultError};
use crate::vault::{doc, history, Session, VaultState};

use super::root_of;

#[cfg(test)]
pub(super) struct WriteTestGate {
    done: std::sync::Mutex<bool>,
    condvar: std::sync::Condvar,
    pub(super) thread: std::sync::Mutex<Option<std::thread::ThreadId>>,
}

#[cfg(test)]
impl WriteTestGate {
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
pub(super) static WRITE_TEST_GATE: std::sync::OnceLock<std::sync::Arc<WriteTestGate>> =
    std::sync::OnceLock::new();

#[cfg(test)]
pub(super) fn wait_at_write_test_gate() {
    if let Some(gate) = WRITE_TEST_GATE.get() {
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
            .expect("write test gate");
    }
}

/// `vault_write` 的会话级实现：覆盖前把旧内容快照进 history（CR-20261119-21）。
fn vault_write_inner(
    session: &Session,
    path: &str,
    text: &str,
    expected_sha: Option<&str>,
) -> Result<WriteDocDto, ErrorPayload> {
    let root = root_of(session)?;
    #[cfg(test)]
    wait_at_write_test_gate();
    snapshot_current(session, root, path);
    let written =
        doc::write(&session.gate, root, path, text, expected_sha).map_err(ErrorPayload::from)?;
    session.writes.note_write(&written.path, &written.sha256);
    Ok(WriteDocDto::from(written))
}

#[tauri::command]
pub async fn vault_write(
    state: State<'_, VaultState>,
    path: String,
    text: String,
    expected_sha: Option<String>,
) -> Result<WriteDocDto, ErrorPayload> {
    let (root, gate, writes, failure) = {
        let slot = state.read();
        let session = &slot.session;
        (
            session.root.clone(),
            session.gate.clone(),
            session.writes.clone(),
            session.failure.clone(),
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        let session = Session {
            root,
            identity: None,
            gate,
            failure,
            writes,
        };
        vault_write_inner(&session, &path, &text, expected_sha.as_deref())
    })
    .await
    .map_err(|error| {
        ErrorPayload::from(VaultError::Io(std::io::Error::other(format!(
            "写入阻塞任务未能执行：{error}"
        ))))
    })?
}

/// 覆盖前快照旧内容（best-effort，CR-20261119-21 §3.2）：
/// 目标新建（NotFound）→ 无旧版本，跳过；docId 缺失 / 非 ULID → 跳过；
/// 快照失败仅记日志——不闩锁全库、不阻塞主写入（红线⑧：日志含上下文，非静默吞错）。
fn snapshot_current(session: &Session, root: &Path, path: &str) {
    if session.gate.readonly_reason().is_some() {
        return;
    }
    let current = match doc::read(root, path) {
        Ok(value) => value,
        Err(VaultError::NotFound) => return,
        Err(error) => {
            let payload = ErrorPayload::from(error);
            tracing::warn!(
                target: "vault::history",
                "旧内容读取失败，跳过快照：{path}：{} {}",
                payload.code,
                payload.message
            );
            return;
        }
    };
    let Some(doc_id) = history::extract_doc_id(&current.text) else {
        return;
    };
    if let Err(error) = history::snapshot(&session.gate, root, &doc_id, &current.text) {
        let payload = ErrorPayload::from(error);
        tracing::warn!(
            target: "vault::history",
            "快照失败（不阻塞写入）：docId={doc_id} path={path}：{} {}",
            payload.code,
            payload.message
        );
    }
}
