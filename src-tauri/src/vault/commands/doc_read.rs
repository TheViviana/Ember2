use std::path::Path;

use tauri::State;

use crate::ipc::doc::ReadDocDto;
use crate::ipc::{ErrorPayload, VaultError};
use crate::vault::{doc, VaultState};

use super::root_of;

#[cfg(test)]
pub(super) struct ReadTestGate {
    done: std::sync::Mutex<bool>,
    condvar: std::sync::Condvar,
    pub(super) thread: std::sync::Mutex<Option<std::thread::ThreadId>>,
}

#[cfg(test)]
impl ReadTestGate {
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
pub(super) static READ_TEST_GATE: std::sync::OnceLock<std::sync::Arc<ReadTestGate>> =
    std::sync::OnceLock::new();

#[cfg(test)]
fn wait_at_read_test_gate() {
    if let Some(gate) = READ_TEST_GATE.get() {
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
            .expect("read test gate");
    }
}

fn read_blocking(root: &Path, path: &str) -> Result<ReadDocDto, ErrorPayload> {
    #[cfg(test)]
    wait_at_read_test_gate();
    doc::read(root, path)
        .map(ReadDocDto::from)
        .map_err(ErrorPayload::from)
}

#[tauri::command]
pub async fn vault_read(
    state: State<'_, VaultState>,
    path: String,
) -> Result<ReadDocDto, ErrorPayload> {
    // 只复制库根；State 与读锁守卫不进入阻塞线程。
    let root = {
        let slot = state.read();
        root_of(&slot.session)?.to_path_buf()
    };
    tauri::async_runtime::spawn_blocking(move || read_blocking(&root, &path))
        .await
        .map_err(|error| {
            ErrorPayload::from(VaultError::Io(std::io::Error::other(format!(
                "读取阻塞任务未能执行：{error}"
            ))))
        })?
}
