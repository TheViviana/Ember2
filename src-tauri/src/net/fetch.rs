//! `web_fetch` 的策略与传输（M3）。
//!
//! 三条硬约束：
//! 1. 只允许 HTTPS 且拒绝 userinfo；每一跳（含重定向）都重新解析 DNS、校验
//!    IP，并用校验后的地址钉死连接，保留域名做 SNI / Host。只校验不钉住会被
//!    DNS rebinding 绕过。
//! 2. `redirect(Policy::none())` + 手动循环：重定向目标必须重新走同一套校验，
//!    禁止跨协议，最多 5 跳。
//! 3. 流式读取按**解压后**字节累计，超过 10 MiB 立即中止，不把超额数据留在内存。
//!
//! DNS resolver 与传输层都可注入，单测复用同一入口，不依赖真实网络。

use std::future::Future;
use std::net::{IpAddr, SocketAddr};
use std::pin::Pin;
use std::time::Duration;

use reqwest::header::{HeaderName, CONTENT_TYPE, LOCATION};
use reqwest::{Client, Response, Url};
use serde::Serialize;

use crate::ai::dns::{allows, DnsResolver, Policy};

use super::error::{FetchError, FetchResult};

/// 解压后正文硬上限；超过即 `E_FETCH_TOO_LARGE`，不返回 DTO。
pub const MAX_BODY_BYTES: u64 = 10 * 1024 * 1024;
/// 最多跟随的重定向次数。
pub const MAX_REDIRECTS: u32 = 5;
/// 连接 + 重定向 + 读取的总超时。
pub const TOTAL_TIMEOUT: Duration = Duration::from_secs(15);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// 允许的 `content-type`（media type 部分，小写）。
const ALLOWED_TYPES: &[&str] = &[
    "text/html",
    "application/xhtml+xml",
    "text/plain",
    "text/markdown",
];

/// 可注入的抓取参数：单测用毫秒级超时与较小上限，不真等 15s。
#[derive(Debug, Clone)]
pub struct FetchConfig {
    pub timeout: Duration,
    pub connect_timeout: Duration,
    pub max_redirects: u32,
    pub max_bytes: u64,
    pub user_agent: String,
}

impl Default for FetchConfig {
    fn default() -> Self {
        Self {
            timeout: TOTAL_TIMEOUT,
            connect_timeout: CONNECT_TIMEOUT,
            max_redirects: MAX_REDIRECTS,
            max_bytes: MAX_BODY_BYTES,
            user_agent: concat!("Ember/", env!("CARGO_PKG_VERSION")).to_string(),
        }
    }
}

/// `web_fetch` 响应。`truncated` 仅为契约稳定保留，Rust 不设额外文本上限，恒为 `false`。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebFetchDto {
    pub url: String,
    pub status: u16,
    pub content_type: String,
    pub text: String,
    pub bytes: u64,
    pub truncated: bool,
}

/// 一次请求使用的钉死快照：`host` 只用于 SNI / Host，`addrs` 只用于连接。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pinned {
    host: String,
    addrs: Vec<SocketAddr>,
    literal: bool,
}

/// 单跳响应（尚未跟随重定向）。
#[derive(Debug, Clone)]
pub struct WireResponse {
    pub status: u16,
    pub location: Option<String>,
    pub content_type: Option<String>,
    pub body: Vec<u8>,
}

/// 传输层抽象：单跳 GET。DNS 与重定向策略都在 [`fetch_page`]，传输层只负责收发。
pub trait FetchTransport {
    fn send<'a>(
        &'a self,
        url: &'a Url,
        target: &'a Pinned,
        cfg: &'a FetchConfig,
    ) -> Pin<Box<dyn Future<Output = FetchResult<WireResponse>> + Send + 'a>>;
}

/// 生产传输层：每次请求独立客户端，关闭重定向、代理与连接复用。
#[derive(Debug, Default, Clone, Copy)]
pub struct ReqwestTransport;

impl FetchTransport for ReqwestTransport {
    fn send<'a>(
        &'a self,
        url: &'a Url,
        target: &'a Pinned,
        cfg: &'a FetchConfig,
    ) -> Pin<Box<dyn Future<Output = FetchResult<WireResponse>> + Send + 'a>> {
        Box::pin(async move {
            let mut builder = Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                // 系统代理会绕过受控路径；抓取一律直连。
                .no_proxy()
                .connect_timeout(cfg.connect_timeout)
                .user_agent(cfg.user_agent.as_str())
                // 不复用连接：钉死快照只对本次请求有效。
                .pool_max_idle_per_host(0);
            if !target.literal {
                builder = builder.resolve_to_addrs(&target.host, &target.addrs);
            }
            let client = builder.build().map_err(|_| FetchError::Network)?;
            let response = client.get(url.clone()).send().await.map_err(map_reqwest)?;
            let status = response.status().as_u16();
            let location = header_string(&response, LOCATION);
            let content_type = header_string(&response, CONTENT_TYPE);
            if (300..400).contains(&status) {
                return Ok(WireResponse {
                    status,
                    location,
                    content_type,
                    body: Vec::new(),
                });
            }
            if !(200..300).contains(&status) {
                return Err(FetchError::Http(status));
            }
            // 类型不在白名单时不读正文：二进制没必要下载 10 MiB 再丢。
            let Some(content_type) = content_type else {
                return Ok(WireResponse {
                    status,
                    location: None,
                    content_type: None,
                    body: Vec::new(),
                });
            };
            if !is_allowed_content_type(&content_type) {
                return Ok(WireResponse {
                    status,
                    location: None,
                    content_type: Some(content_type),
                    body: Vec::new(),
                });
            }
            let mut response = response;
            let mut body = Vec::new();
            let mut total: u64 = 0;
            // reqwest 的 gzip 特性在这里已透明解压，`chunk()` 给出解压后字节，
            // 因此下面的累计值就是解压后大小，gzip bomb 同样受上限约束。
            while let Some(chunk) = response.chunk().await.map_err(map_reqwest)? {
                total = total.saturating_add(chunk.len() as u64);
                if total > cfg.max_bytes {
                    return Err(FetchError::TooLarge);
                }
                body.extend_from_slice(&chunk);
            }
            Ok(WireResponse {
                status,
                location: None,
                content_type: Some(content_type),
                body,
            })
        })
    }
}

/// 抓取入口：总超时包住解析、重定向与读取。
pub async fn fetch_page<R, T>(
    raw_url: &str,
    resolver: &R,
    transport: &T,
    cfg: &FetchConfig,
) -> FetchResult<WebFetchDto>
where
    R: DnsResolver + Sync,
    T: FetchTransport + Sync,
{
    match tokio::time::timeout(cfg.timeout, fetch_inner(raw_url, resolver, transport, cfg)).await {
        Ok(result) => result,
        Err(_) => Err(FetchError::Timeout),
    }
}

async fn fetch_inner<R, T>(
    raw_url: &str,
    resolver: &R,
    transport: &T,
    cfg: &FetchConfig,
) -> FetchResult<WebFetchDto>
where
    R: DnsResolver + Sync,
    T: FetchTransport + Sync,
{
    let mut url =
        Url::parse(raw_url).map_err(|_| FetchError::InvalidUrl("无法解析 URL".to_string()))?;
    validate_scheme(&url, false)?;
    let mut target = pin_url(&url, resolver)?;
    let mut redirects = 0u32;
    loop {
        let wire = transport.send(&url, &target, cfg).await?;
        if (300..400).contains(&wire.status) {
            if redirects >= cfg.max_redirects {
                return Err(FetchError::Redirect("重定向次数超出上限".to_string()));
            }
            let location = wire
                .location
                .ok_or_else(|| FetchError::Redirect("重定向缺少 Location".to_string()))?;
            let next = url
                .join(&location)
                .map_err(|_| FetchError::Redirect("重定向地址非法".to_string()))?;
            validate_scheme(&next, true)?;
            target = match pin_url(&next, resolver) {
                Ok(pinned) => pinned,
                Err(FetchError::BlockedHost) => {
                    return Err(FetchError::Redirect("重定向到被禁止的主机".to_string()))
                }
                Err(other) => return Err(other),
            };
            redirects += 1;
            url = next;
            continue;
        }
        if !(200..300).contains(&wire.status) {
            return Err(FetchError::Http(wire.status));
        }
        let content_type = wire.content_type.unwrap_or_default();
        if !is_allowed_content_type(&content_type) {
            let shown = media_type(&content_type);
            let shown = if shown.is_empty() {
                "未知类型".to_string()
            } else {
                shown
            };
            return Err(FetchError::UnsupportedType(shown));
        }
        if let Some(charset) = charset_of(&content_type) {
            if charset != "utf-8" && charset != "utf8" {
                return Err(FetchError::Encoding(format!(
                    "暂不支持非 UTF-8 页面（charset={charset}）"
                )));
            }
        }
        let text = decode_utf8(&wire.body)?;
        let bytes = text.len() as u64;
        return Ok(WebFetchDto {
            url: url.to_string(),
            status: wire.status,
            content_type,
            text,
            bytes,
            truncated: false,
        });
    }
}

/// `redirect` 为 `true` 时把校验失败归到 `E_FETCH_REDIRECT`（重定向目标不允许回到初始错误码）。
fn validate_scheme(url: &Url, redirect: bool) -> FetchResult<()> {
    let reason = if url.scheme() != "https" {
        Some("仅支持 HTTPS")
    } else if !url.username().is_empty() || url.password().is_some() {
        Some("URL 不能包含凭据")
    } else if url.host_str().is_none() {
        Some("缺少主机名")
    } else {
        None
    };
    match reason {
        None => Ok(()),
        Some(reason) if redirect => Err(FetchError::Redirect(reason.to_string())),
        Some(reason) => Err(FetchError::InvalidUrl(reason.to_string())),
    }
}

/// 解析 + 校验 + 钉死快照。IP 字面量跳过 DNS，但**同样**走网段校验。
fn pin_url<R: DnsResolver>(url: &Url, resolver: &R) -> FetchResult<Pinned> {
    let host = url
        .host_str()
        .ok_or_else(|| FetchError::InvalidUrl("缺少主机名".to_string()))?;
    let bare = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    let port = url
        .port_or_known_default()
        .ok_or_else(|| FetchError::InvalidUrl("缺少端口".to_string()))?;
    if let Ok(ip) = bare.parse::<IpAddr>() {
        validate_addr(ip)?;
        return Ok(Pinned {
            host: bare.to_string(),
            addrs: vec![SocketAddr::new(ip, port)],
            literal: true,
        });
    }
    let addrs = resolver
        .resolve(bare, port)
        .map_err(|_| FetchError::Network)?;
    if addrs.is_empty() {
        return Err(FetchError::Network);
    }
    for addr in &addrs {
        validate_addr(addr.ip())?;
    }
    Ok(Pinned {
        host: bare.to_string(),
        addrs,
        literal: false,
    })
}

/// 任一条地址命中受限网段即整体拒绝：不做「挑一个安全的用」。
fn validate_addr(ip: IpAddr) -> FetchResult<()> {
    if allows(ip, Policy::Public) {
        Ok(())
    } else {
        Err(FetchError::BlockedHost)
    }
}

/// `content-type` 的 media type 部分（去参数、trim、小写）。
pub fn media_type(content_type: &str) -> String {
    content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

pub fn is_allowed_content_type(content_type: &str) -> bool {
    ALLOWED_TYPES.contains(&media_type(content_type).as_str())
}

/// 只看 HTTP 头的 charset 参数（大小写不敏感，去掉可选引号）。
fn charset_of(content_type: &str) -> Option<String> {
    for part in content_type.split(';').skip(1) {
        let Some((name, value)) = part.split_once('=') else {
            continue;
        };
        if name.trim().eq_ignore_ascii_case("charset") {
            let value = value.trim().trim_matches('"').trim();
            if !value.is_empty() {
                return Some(value.to_ascii_lowercase());
            }
        }
    }
    None
}

/// 剥离 UTF-8 BOM 后严格按 UTF-8 解码；非法序列 → `E_ENCODING`。
fn decode_utf8(body: &[u8]) -> FetchResult<String> {
    let body = body.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(body);
    std::str::from_utf8(body)
        .map(str::to_string)
        .map_err(|_| FetchError::Encoding("页面不是合法 UTF-8".to_string()))
}

fn header_string(response: &Response, name: HeaderName) -> Option<String> {
    response
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
}

fn map_reqwest(error: reqwest::Error) -> FetchError {
    if error.is_timeout() {
        FetchError::Timeout
    } else {
        FetchError::Network
    }
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;
    use std::thread::{self, JoinHandle};

    use flate2::write::GzEncoder;
    use flate2::Compression;

    use super::*;
    use crate::ai::error::AiResult;

    // ---------------------------------------------------------------- 注入点

    struct FixedResolver {
        addrs: Vec<SocketAddr>,
    }

    impl DnsResolver for FixedResolver {
        fn resolve(&self, _host: &str, _port: u16) -> AiResult<Vec<SocketAddr>> {
            Ok(self.addrs.clone())
        }
    }

    fn public_resolver() -> FixedResolver {
        FixedResolver {
            addrs: vec![SocketAddr::new(
                "93.184.216.34".parse().expect("公网地址"),
                443,
            )],
        }
    }

    enum Step {
        Reply(WireResponse),
        Fail(FetchError),
    }

    struct ScriptedTransport {
        steps: Mutex<VecDeque<Step>>,
        calls: AtomicUsize,
        delay: Option<Duration>,
    }

    impl ScriptedTransport {
        fn new(steps: Vec<Step>) -> Self {
            Self {
                steps: Mutex::new(steps.into()),
                calls: AtomicUsize::new(0),
                delay: None,
            }
        }

        fn delayed(steps: Vec<Step>, delay: Duration) -> Self {
            Self {
                delay: Some(delay),
                ..Self::new(steps)
            }
        }

        fn calls(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    impl FetchTransport for ScriptedTransport {
        fn send<'a>(
            &'a self,
            _url: &'a Url,
            _target: &'a Pinned,
            _cfg: &'a FetchConfig,
        ) -> Pin<Box<dyn Future<Output = FetchResult<WireResponse>> + Send + 'a>> {
            Box::pin(async move {
                self.calls.fetch_add(1, Ordering::SeqCst);
                if let Some(delay) = self.delay {
                    tokio::time::sleep(delay).await;
                }
                let step = self
                    .steps
                    .lock()
                    .expect("脚本锁")
                    .pop_front()
                    .expect("脚本步骤耗尽");
                match step {
                    Step::Reply(reply) => Ok(reply),
                    Step::Fail(error) => Err(error),
                }
            })
        }
    }

    fn ok_body(content_type: &str, body: &[u8]) -> WireResponse {
        WireResponse {
            status: 200,
            location: None,
            content_type: Some(content_type.to_string()),
            body: body.to_vec(),
        }
    }

    fn redirect_to(location: &str) -> WireResponse {
        WireResponse {
            status: 302,
            location: Some(location.to_string()),
            content_type: None,
            body: Vec::new(),
        }
    }

    async fn fetch_with(raw: &str, steps: Vec<Step>) -> (FetchResult<WebFetchDto>, usize) {
        let transport = ScriptedTransport::new(steps);
        let result = fetch_page(raw, &public_resolver(), &transport, &FetchConfig::default()).await;
        (result, transport.calls())
    }

    // ------------------------------------------------------------- 策略单测

    #[tokio::test]
    async fn rejects_invalid_urls_without_network() {
        for raw in [
            "http://example.com/",
            "javascript:alert(1)",
            "example.com",
            "https://user:pass@example.com/",
            "https://user@example.com/",
        ] {
            let (result, calls) = fetch_with(raw, Vec::new()).await;
            assert_eq!(
                result.expect_err("应拒绝").code(),
                "E_FETCH_INVALID_URL",
                "{raw}"
            );
            assert_eq!(calls, 0, "{raw} 不应发起请求");
        }
    }

    #[tokio::test]
    async fn blocks_non_public_addresses() {
        for raw in [
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://10.0.0.1/",
            "https://172.16.0.1/",
            "https://192.168.1.1/",
            "https://169.254.169.254/",
            "https://224.0.0.1/",
            "https://0.0.0.0/",
            "https://[fe80::1]/",
        ] {
            let (result, calls) = fetch_with(raw, Vec::new()).await;
            assert_eq!(
                result.expect_err("应拒绝").code(),
                "E_FETCH_BLOCKED_HOST",
                "{raw}"
            );
            assert_eq!(calls, 0, "{raw} 不应发起请求");
        }
    }

    #[tokio::test]
    async fn rejects_domain_resolving_to_private_address() {
        let resolver = FixedResolver {
            addrs: vec![SocketAddr::new("10.0.0.7".parse().expect("内网地址"), 443)],
        };
        let transport = ScriptedTransport::new(vec![Step::Reply(ok_body("text/html", b"x"))]);
        let result = fetch_page(
            "https://internal.test/",
            &resolver,
            &transport,
            &FetchConfig::default(),
        )
        .await;
        assert_eq!(result.expect_err("应拒绝").code(), "E_FETCH_BLOCKED_HOST");
        assert_eq!(transport.calls(), 0);
    }

    #[tokio::test]
    async fn rejects_redirect_to_blocked_host() {
        let (result, calls) = fetch_with(
            "https://public.test/",
            vec![Step::Reply(redirect_to("https://127.0.0.1/"))],
        )
        .await;
        assert_eq!(result.expect_err("应拒绝").code(), "E_FETCH_REDIRECT");
        assert_eq!(calls, 1);
    }

    #[tokio::test]
    async fn rejects_redirect_to_plain_http() {
        let (result, _) = fetch_with(
            "https://public.test/",
            vec![Step::Reply(redirect_to("http://public.test/"))],
        )
        .await;
        assert_eq!(result.expect_err("应拒绝").code(), "E_FETCH_REDIRECT");
    }

    #[tokio::test]
    async fn rejects_redirect_chain_over_limit() {
        let steps: Vec<Step> = (0..6)
            .map(|index| Step::Reply(redirect_to(&format!("https://public.test/{index}"))))
            .collect();
        let (result, calls) = fetch_with("https://public.test/", steps).await;
        assert_eq!(result.expect_err("应拒绝").code(), "E_FETCH_REDIRECT");
        assert_eq!(calls, 6);
    }

    #[tokio::test]
    async fn follows_redirect_and_reports_final_url() {
        let (result, calls) = fetch_with(
            "https://public.test/start",
            vec![
                Step::Reply(redirect_to("https://public.test/final")),
                Step::Reply(ok_body("text/html", b"<h1>hi</h1>")),
            ],
        )
        .await;
        let dto = result.expect("应成功");
        assert_eq!(dto.url, "https://public.test/final");
        assert_eq!(dto.status, 200);
        assert_eq!(dto.text, "<h1>hi</h1>");
        assert_eq!(dto.bytes, 11);
        assert!(!dto.truncated);
        assert_eq!(calls, 2);
    }

    #[tokio::test]
    async fn times_out_without_waiting_real_seconds() {
        let transport = ScriptedTransport::delayed(
            vec![Step::Reply(ok_body("text/html", b"hi"))],
            Duration::from_millis(200),
        );
        let config = FetchConfig {
            timeout: Duration::from_millis(20),
            ..FetchConfig::default()
        };
        let result = fetch_page(
            "https://public.test/",
            &public_resolver(),
            &transport,
            &config,
        )
        .await;
        assert_eq!(result.expect_err("应超时").code(), "E_FETCH_TIMEOUT");
    }

    #[tokio::test]
    async fn maps_http_error_status_with_code_in_message() {
        for status in [404u16, 500] {
            let (result, _) = fetch_with(
                "https://public.test/",
                vec![Step::Reply(WireResponse {
                    status,
                    location: None,
                    content_type: Some("text/html".to_string()),
                    body: Vec::new(),
                })],
            )
            .await;
            let error = result.expect_err("应失败");
            assert_eq!(error.code(), "E_FETCH_HTTP");
            assert!(
                error.to_string().contains(&status.to_string()),
                "文案应带状态码：{error}"
            );
        }
    }

    #[tokio::test]
    async fn propagates_transport_failures() {
        let (result, _) = fetch_with(
            "https://public.test/",
            vec![Step::Fail(FetchError::TooLarge)],
        )
        .await;
        assert_eq!(result.expect_err("应失败").code(), "E_FETCH_TOO_LARGE");

        let (result, _) = fetch_with(
            "https://public.test/",
            vec![Step::Fail(FetchError::Network)],
        )
        .await;
        assert_eq!(result.expect_err("应失败").code(), "E_FETCH_NETWORK");
    }

    #[tokio::test]
    async fn rejects_binary_content_type() {
        let (result, _) = fetch_with(
            "https://public.test/",
            vec![Step::Reply(ok_body("image/png", b"\x89PNG"))],
        )
        .await;
        let error = result.expect_err("应拒绝");
        assert_eq!(error.code(), "E_FETCH_TYPE");
        assert!(error.to_string().contains("image/png"));
    }

    #[tokio::test]
    async fn rejects_explicit_non_utf8_charset() {
        let (result, _) = fetch_with(
            "https://public.test/",
            vec![Step::Reply(ok_body("text/html; charset=gbk", b"x"))],
        )
        .await;
        let error = result.expect_err("应拒绝");
        assert_eq!(error.code(), "E_ENCODING");
        assert!(error.to_string().contains("gbk"));
    }

    #[tokio::test]
    async fn rejects_invalid_utf8_without_charset() {
        let (result, _) = fetch_with(
            "https://public.test/",
            vec![Step::Reply(ok_body("text/html", &[0xff, 0xfe]))],
        )
        .await;
        assert_eq!(result.expect_err("应拒绝").code(), "E_ENCODING");
    }

    #[tokio::test]
    async fn strips_bom_before_decoding() {
        let (result, _) = fetch_with(
            "https://public.test/",
            vec![Step::Reply(ok_body(
                "text/plain",
                &[0xEF, 0xBB, 0xBF, b'h', b'i'],
            ))],
        )
        .await;
        let dto = result.expect("应成功");
        assert_eq!(dto.text, "hi");
        assert_eq!(dto.bytes, 2);
    }

    // ------------------------------------------------------- 真实传输层单测
    //
    // 传输层不校验协议（协议策略在 `fetch_page`），因此可以直接对本地 HTTP
    // stub 验证流式上限与解压后计数。

    struct StubServer {
        addr: SocketAddr,
        handle: Option<JoinHandle<()>>,
    }

    impl StubServer {
        fn spawn<F>(handler: F) -> Self
        where
            F: FnOnce(&mut std::net::TcpStream) + Send + 'static,
        {
            let listener = TcpListener::bind(("127.0.0.1", 0)).expect("绑定回环端口");
            let addr = listener.local_addr().expect("读取本地地址");
            let handle = thread::spawn(move || {
                if let Ok((mut stream, _)) = listener.accept() {
                    read_head(&mut stream);
                    handler(&mut stream);
                }
            });
            Self {
                addr,
                handle: Some(handle),
            }
        }

        fn url(&self) -> Url {
            Url::parse(&format!("http://{}/", self.addr)).expect("测试 URL")
        }

        fn join(mut self) {
            if let Some(handle) = self.handle.take() {
                handle.join().expect("stub 线程不应 panic");
            }
        }
    }

    fn read_head(stream: &mut std::net::TcpStream) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut buffer = Vec::new();
        let mut chunk = [0u8; 1024];
        while !buffer.windows(4).any(|part| part == b"\r\n\r\n") {
            match stream.read(&mut chunk) {
                Ok(0) | Err(_) => return,
                Ok(read) => buffer.extend_from_slice(&chunk[..read]),
            }
        }
    }

    fn respond(stream: &mut std::net::TcpStream, headers: &str, body: &[u8]) {
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n",
            body.len()
        );
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(body);
        let _ = stream.flush();
    }

    fn pinned(addr: SocketAddr) -> Pinned {
        Pinned {
            host: "127.0.0.1".to_string(),
            addrs: vec![addr],
            literal: true,
        }
    }

    #[tokio::test]
    async fn real_transport_stops_above_body_limit() {
        let server = StubServer::spawn(|stream| {
            respond(stream, "Content-Type: text/html\r\n", &vec![b'a'; 256]);
        });
        let config = FetchConfig {
            max_bytes: 64,
            ..FetchConfig::default()
        };
        let result = ReqwestTransport
            .send(&server.url(), &pinned(server.addr), &config)
            .await;
        assert!(matches!(result, Err(FetchError::TooLarge)));
        server.join();
    }

    #[tokio::test]
    async fn real_transport_counts_decompressed_bytes() {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&vec![b'a'; 256]).expect("gzip 写入");
        let compressed = encoder.finish().expect("gzip 结束");
        assert!(
            compressed.len() < 64,
            "压缩体应小于上限，才能证明计数发生在解压后"
        );
        let server = StubServer::spawn(move |stream| {
            respond(
                stream,
                "Content-Type: text/html\r\nContent-Encoding: gzip\r\n",
                &compressed,
            );
        });
        let config = FetchConfig {
            max_bytes: 64,
            ..FetchConfig::default()
        };
        let result = ReqwestTransport
            .send(&server.url(), &pinned(server.addr), &config)
            .await;
        assert!(matches!(result, Err(FetchError::TooLarge)));
        server.join();
    }

    #[tokio::test]
    async fn real_transport_reads_text_body() {
        let server = StubServer::spawn(|stream| {
            respond(
                stream,
                "Content-Type: text/html; charset=utf-8\r\n",
                b"hello",
            );
        });
        let result = ReqwestTransport
            .send(&server.url(), &pinned(server.addr), &FetchConfig::default())
            .await
            .expect("应成功");
        assert_eq!(result.status, 200);
        assert_eq!(result.body, b"hello");
        assert_eq!(
            result.content_type.as_deref(),
            Some("text/html; charset=utf-8")
        );
        server.join();
    }
}
