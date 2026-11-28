//! `web_fetch` IPC 接线：策略全部在命令层强制，前端不可绕过。

use crate::ai::dns::SystemResolver;
use crate::ipc::error::ErrorPayload;

use super::error::FetchError;
use super::fetch::{fetch_page, FetchConfig, ReqwestTransport, WebFetchDto};

impl From<FetchError> for ErrorPayload {
    fn from(error: FetchError) -> Self {
        Self::new(error.code(), error.to_string())
    }
}

#[tauri::command]
pub async fn web_fetch(url: String) -> Result<WebFetchDto, ErrorPayload> {
    let resolver = SystemResolver;
    let transport = ReqwestTransport;
    let config = FetchConfig::default();
    fetch_page(&url, &resolver, &transport, &config)
        .await
        .map_err(ErrorPayload::from)
}
