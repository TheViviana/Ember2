//! 启动扫描阶段的独立基准工具，不启动 Tauri 应用。
//!
//! 用法：
//! - `startup_scan_bench prepare <root> <docs>`
//! - `startup_scan_bench measure <root> <full|meta> <expected_docs>`
//!
//! `measure` 只把 `Instant` 包住生产扫描函数；进程 RSS 由外层
//! `/usr/bin/time -l` 采集。fixture 生成与进程启动都不计入扫描耗时。

use std::env;
use std::fs;
use std::hint::black_box;
use std::path::{Path, PathBuf};
use std::time::Instant;

use ember_lib::vault::scan::{scan, scan_meta};

const DOC_BYTES: usize = 4096;

fn main() {
    if let Err(error) = run() {
        eprintln!("startup_scan_bench: {error}");
        std::process::exit(2);
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("prepare") if args.len() == 3 => {
            let root = PathBuf::from(&args[1]);
            let docs = parse_positive_usize(&args[2], "docs")?;
            prepare(&root, docs)
        }
        Some("measure") if args.len() == 4 => {
            let root = PathBuf::from(&args[1]);
            let mode = ScanMode::parse(&args[2])?;
            let expected_docs = parse_positive_usize(&args[3], "expected_docs")?;
            measure(&root, mode, expected_docs)
        }
        _ => Err("usage: startup_scan_bench prepare <root> <docs> | \
             measure <root> <full|meta> <expected_docs>"
            .to_string()),
    }
}

fn parse_positive_usize(value: &str, label: &str) -> Result<usize, String> {
    let parsed = value
        .parse::<usize>()
        .map_err(|error| format!("invalid {label} {value:?}: {error}"))?;
    if parsed == 0 {
        return Err(format!("{label} must be greater than zero"));
    }
    Ok(parsed)
}

fn prepare(root: &Path, docs: usize) -> Result<(), String> {
    if root.exists() {
        if !root.is_dir() {
            return Err(format!(
                "fixture root is not a directory: {}",
                root.display()
            ));
        }
        if fs::read_dir(root)
            .map_err(|error| format!("read fixture root {}: {error}", root.display()))?
            .next()
            .is_some()
        {
            return Err(format!(
                "fixture root must be absent or empty: {}",
                root.display()
            ));
        }
    } else {
        fs::create_dir_all(root)
            .map_err(|error| format!("create fixture root {}: {error}", root.display()))?;
    }

    let documents = root.join("documents");
    fs::create_dir_all(&documents)
        .map_err(|error| format!("create {}: {error}", documents.display()))?;

    // 所有文件内容固定且一致；只考察扫描、读取/哈希和元数据路径。
    let content = vec![b'a'; DOC_BYTES];
    for index in 1..=docs {
        let path = documents.join(format!("doc-{index:04}.md"));
        fs::write(&path, &content).map_err(|error| format!("write {}: {error}", path.display()))?;
    }

    println!(
        "{}",
        serde_json::json!({
            "prepared": docs,
            "docsBytes": DOC_BYTES,
            "root": root.to_string_lossy(),
        })
    );
    Ok(())
}

#[derive(Clone, Copy)]
enum ScanMode {
    Full,
    Meta,
}

impl ScanMode {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "full" => Ok(Self::Full),
            "meta" => Ok(Self::Meta),
            _ => Err(format!(
                "invalid scan mode {value:?}; expected full or meta"
            )),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Meta => "meta",
        }
    }
}

fn measure(root: &Path, mode: ScanMode, expected_docs: usize) -> Result<(), String> {
    let started = Instant::now();
    let (docs, elapsed) = match mode {
        ScanMode::Full => {
            let scanned = black_box(scan(root).map_err(|error| error.to_string())?);
            let elapsed = started.elapsed();
            (scanned.len(), elapsed)
        }
        ScanMode::Meta => {
            let scanned = black_box(scan_meta(root).map_err(|error| error.to_string())?);
            let elapsed = started.elapsed();
            (scanned.len(), elapsed)
        }
    };

    if docs != expected_docs {
        return Err(format!(
            "scan returned {docs} docs, expected {expected_docs}"
        ));
    }

    let elapsed_ms = elapsed.as_secs_f64() * 1000.0;
    println!(
        "{}",
        serde_json::json!({
            "mode": mode.as_str(),
            "docs": docs,
            "elapsedMs": elapsed_ms,
        })
    );
    Ok(())
}
