//! 全局检索后端：Markdown 切片、嵌入、增量索引与检索 IPC。
//!
//! 索引必须留在 Rust 侧：模型推理（candle）与向量计算都在这里是性能与安全理由。

pub mod chunk;
pub mod commands;
pub mod embed;
pub mod pipeline;
pub mod state;
pub mod store;
