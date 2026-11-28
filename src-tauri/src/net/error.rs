//! `web_fetch` 错误：只输出安全文案，不携带 Cookie、请求头或响应正文。

use thiserror::Error;

/// 契约错误码（`docs/contract.md` §II）。
pub const E_FETCH_INVALID_URL: &str = "E_FETCH_INVALID_URL";
pub const E_FETCH_BLOCKED_HOST: &str = "E_FETCH_BLOCKED_HOST";
pub const E_FETCH_REDIRECT: &str = "E_FETCH_REDIRECT";
pub const E_FETCH_TIMEOUT: &str = "E_FETCH_TIMEOUT";
pub const E_FETCH_TOO_LARGE: &str = "E_FETCH_TOO_LARGE";
pub const E_FETCH_HTTP: &str = "E_FETCH_HTTP";
pub const E_FETCH_NETWORK: &str = "E_FETCH_NETWORK";
pub const E_FETCH_TYPE: &str = "E_FETCH_TYPE";

#[derive(Debug, Clone, Error)]
pub enum FetchError {
    /// URL 解析失败、含 userinfo、非 https。
    #[error("URL 非法：{0}")]
    InvalidUrl(String),
    /// 首次解析结果落在禁止网段。
    #[error("目标主机不允许访问")]
    BlockedHost,
    /// 重定向次数超限、缺 Location、跨协议或指向被禁主机。
    #[error("重定向被拒绝：{0}")]
    Redirect(String),
    #[error("请求超时")]
    Timeout,
    #[error("响应超过 10 MiB 上限")]
    TooLarge,
    #[error("目标返回 HTTP {0}")]
    Http(u16),
    #[error("网络请求失败")]
    Network,
    #[error("不支持的响应类型：{0}")]
    UnsupportedType(String),
    /// 显式非 UTF-8 charset，或正文不是合法 UTF-8（复用共享码）。
    #[error("{0}")]
    Encoding(String),
}

impl FetchError {
    /// 稳定错误码：前端只认这里，不解析 message 文案。
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidUrl(_) => E_FETCH_INVALID_URL,
            Self::BlockedHost => E_FETCH_BLOCKED_HOST,
            Self::Redirect(_) => E_FETCH_REDIRECT,
            Self::Timeout => E_FETCH_TIMEOUT,
            Self::TooLarge => E_FETCH_TOO_LARGE,
            Self::Http(_) => E_FETCH_HTTP,
            Self::Network => E_FETCH_NETWORK,
            Self::UnsupportedType(_) => E_FETCH_TYPE,
            Self::Encoding(_) => crate::ipc::error::E_ENCODING,
        }
    }
}

pub type FetchResult<T> = Result<T, FetchError>;

#[cfg(test)]
mod tests {
    use super::*;

    /// 覆盖全部变体：新增变体而漏映射时此表会先红。
    #[test]
    fn every_variant_has_stable_code() {
        let cases: Vec<(FetchError, &str)> = vec![
            (
                FetchError::InvalidUrl("仅支持 HTTPS".into()),
                E_FETCH_INVALID_URL,
            ),
            (FetchError::BlockedHost, E_FETCH_BLOCKED_HOST),
            (FetchError::Redirect("次数超限".into()), E_FETCH_REDIRECT),
            (FetchError::Timeout, E_FETCH_TIMEOUT),
            (FetchError::TooLarge, E_FETCH_TOO_LARGE),
            (FetchError::Http(404), E_FETCH_HTTP),
            (FetchError::Network, E_FETCH_NETWORK),
            (
                FetchError::UnsupportedType("image/png".into()),
                E_FETCH_TYPE,
            ),
            (
                FetchError::Encoding("页面不是合法 UTF-8".into()),
                crate::ipc::error::E_ENCODING,
            ),
        ];
        for (error, expected) in cases {
            assert_eq!(error.code(), expected, "错误码映射漂移");
            assert!(!error.to_string().is_empty());
        }
    }
}
