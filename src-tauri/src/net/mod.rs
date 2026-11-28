//! 受控网络抓取（M3）。
//!
//! 分层：`error` 定义契约错误码，`fetch` 负责 URL / IP 策略、手动重定向与
//! 大小/编码约束，`commands` 只做 IPC 接线。所有策略在 Rust 命令层强制，
//! 前端无法绕过。

pub mod commands;
pub mod error;
pub mod fetch;
