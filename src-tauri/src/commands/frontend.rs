//! 前端日志桥：把 ErrorBoundary / window error 上报到结构化日志。
//!
//! 只做级别归一与字段记录，不返回错误，避免日志失败反过来影响前端。

/// 前端日志上报。`level` 只接受 `error` / `warn`，其余按 `info`。
#[tauri::command]
pub fn log_frontend(level: String, message: String, stack: Option<String>) {
    match level.as_str() {
        "error" => {
            tracing::error!(target: "frontend", message = %message, stack = ?stack, "frontend.error")
        }
        "warn" => tracing::warn!(target: "frontend", message = %message, "frontend.warn"),
        _ => tracing::info!(target: "frontend", message = %message, "frontend.info"),
    }
}
