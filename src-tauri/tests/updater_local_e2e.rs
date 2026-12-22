//! 本地更新链路端到端验证（不发外网、不需要 GUI）：
//! 本地 HTTP 服务提供 `latest.json` 与签名产物 → updater 插件
//! `check`（版本比较 + 平台匹配）→ `download`（拉取 + minisign 验签）。
//!
//! 测试密钥与签名只用于本地夹具（见 `docs/updater.md`），不涉及生产 pubkey。

use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread;

use tauri_plugin_updater::UpdaterExt;

const TEST_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDEzNDI2NDFENEQ3NDY4NjkKUldScGFIUk5IV1JDRTZSMGRTSE1hdzlpN0dxamo0eUYxaEZLRWFTSW9QWk5XaDRIUi81VnRBRnUK";
const ARTIFACT: &[u8] = include_bytes!("fixtures/updater/fake-update.tar.gz");
const SIGNATURE: &str = include_str!("fixtures/updater/fake-update.tar.gz.sig");

fn serve_once(listener: TcpListener, manifest: String, artifact: Vec<u8>) {
    thread::spawn(move || {
        for stream in listener.incoming().take(2) {
            let Ok(mut stream) = stream else { continue };
            let mut buffer = [0u8; 4096];
            let read = stream.read(&mut buffer).unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..read]);
            let (content_type, body): (&str, Vec<u8>) = if request.contains("GET /latest.json ") {
                ("application/json", manifest.clone().into_bytes())
            } else {
                ("application/octet-stream", artifact.clone())
            };
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(header.as_bytes());
            let _ = stream.write_all(&body);
            let _ = stream.flush();
        }
    });
}

#[test]
fn local_update_check_download_and_signature_verification() {
    let target = tauri_plugin_updater::target().expect("当前测试平台应受 updater 支持");
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind local server");
    let addr = listener.local_addr().expect("local addr");
    let asset_url = format!("http://{addr}/artifact.tar.gz");
    let manifest = serde_json::json!({
        "version": "1.7.1",
        "notes": "local updater verification",
        "pub_date": "2026-12-23T00:00:00Z",
        "platforms": {
            target: { "signature": SIGNATURE.trim(), "url": asset_url }
        }
    })
    .to_string();
    serve_once(listener, manifest, ARTIFACT.to_vec());

    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.config_mut().plugins.0.insert(
        "updater".to_string(),
        serde_json::json!({
            "endpoints": [format!("http://{addr}/latest.json")],
            "pubkey": TEST_PUBKEY,
            "dangerousInsecureTransportProtocol": true
        }),
    );
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .expect("mock app");
    let handle = app.handle().clone();

    tauri::async_runtime::block_on(async move {
        let updater = handle.updater().expect("updater from plugin state");
        let update = updater
            .check()
            .await
            .expect("check local manifest")
            .expect("newer version offered");
        assert_eq!(update.version, "1.7.1");
        assert_eq!(update.download_url.as_str(), asset_url);

        assert!(
            update.verify(b"tampered payload").is_err(),
            "被篡改的内容必须验签失败"
        );
        let downloaded = update
            .download(|_chunk, _total| {}, || {})
            .await
            .expect("download + verify signature");
        assert_eq!(downloaded, ARTIFACT);
        update
            .verify(&downloaded)
            .expect("artifact verifies with test pubkey");
    });
}
