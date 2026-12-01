//! 最小结构化日志：`tracing` 门面 + 非阻塞落盘到 `app_log_dir()/ember.log`。
//!
//! 按天轮转（`ember.log.YYYY-MM-DD`），启动时清理 7 天前的旧文件；
//! 级别由 `EMBER_LOG`（trace/debug/info/warn/error）控制，默认 info。
//! 日志目录不可用时降级到 stderr，任何初始化失败都不阻断启动。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Once;
use std::time::{Duration, SystemTime};

use tauri::Manager;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

/// 日志保留天数（只清理 `ember.log.*` 轮转产物，不动当前文件）。
const LOG_RETENTION_DAYS: u64 = 7;

static PANIC_HOOK: Once = Once::new();

/// 日志写入线程的守卫：必须随进程存活，drop 时把缓冲区刷盘。
pub struct LogGuard {
    _worker: Option<WorkerGuard>,
}

/// 初始化日志。返回的守卫交给 Tauri 托管（`app.manage`），进程退出时刷盘。
pub fn init(app: &tauri::AppHandle) -> LogGuard {
    let guard = match log_dir(app) {
        Ok(dir) => {
            purge_old_logs(&dir);
            let file = tracing_appender::rolling::daily(&dir, "ember.log");
            let (writer, guard) = tracing_appender::non_blocking(file);
            let filter = level_filter();
            let installed = tracing_subscriber::registry()
                .with(filter)
                .with(
                    tracing_subscriber::fmt::layer()
                        .with_writer(writer)
                        .with_ansi(false),
                )
                .try_init()
                .is_ok();
            if installed {
                tracing::info!(
                    target: "ember",
                    version = env!("CARGO_PKG_VERSION"),
                    dir = %dir.display(),
                    level = %filter,
                    "日志已启用"
                );
            }
            LogGuard {
                _worker: Some(guard),
            }
        }
        Err(error) => init_stderr(error),
    };
    install_panic_hook();
    guard
}

/// `EMBER_LOG` 覆盖级别；非法值静默回退 INFO。
fn level_filter() -> tracing_subscriber::filter::LevelFilter {
    use tracing_subscriber::filter::LevelFilter;
    let level = std::env::var("EMBER_LOG")
        .ok()
        .and_then(|raw| raw.parse::<tracing::Level>().ok())
        .unwrap_or(tracing::Level::INFO);
    LevelFilter::from_level(level)
}

/// 启动时删除超过保留期的 `ember.log.*`；失败不影响启动。
fn purge_old_logs(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let retention = Duration::from_secs(LOG_RETENTION_DAYS * 24 * 60 * 60);
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("ember.log.") {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        let expired = now
            .duration_since(modified)
            .map(|age| age > retention)
            .unwrap_or(false);
        if expired {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// panic 落到日志后再交回默认 hook（保留 stderr 输出与 abort 行为）。
fn install_panic_hook() {
    PANIC_HOOK.call_once(|| {
        let default_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            tracing::error!(target: "panic", "panic: {info}");
            default_hook(info);
        }));
    });
}

/// macOS `~/Library/Logs/<bundle-id>`、Windows `%LOCALAPPDATA%\<bundle-id>\logs`。
fn log_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_log_dir()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

/// 目录不可写时的兜底：日志写 stderr。
/// 注意：stderr 回退只对开发环境（终端启动）有效；打包后的 `.app` 通常
/// 收不到 stderr，这条路径在用户机器上等于没有日志。
fn init_stderr(error: String) -> LogGuard {
    let _ = tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .try_init();
    tracing::warn!(target: "ember", error = %error, "日志目录不可用，回退 stderr");
    LogGuard { _worker: None }
}
