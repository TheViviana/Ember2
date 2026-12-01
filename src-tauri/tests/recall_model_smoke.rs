//! 手动冒烟：真实 BGE 中文模型（默认 `#[ignore]`，需 `src-tauri/resources/recall/` 三个文件）。
//!
//! ```text
//! pnpm recall:model
//! cd src-tauri && cargo test --test recall_model_smoke -- --ignored
//! ```
//!
//! 普通 `cargo test` 不加载模型、不访问网络。

use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use ember_lib::recall::embed::{CandleEmbedder, Embedder};
use ember_lib::recall::{pipeline, store};

fn cosine(left: &[f32], right: &[f32]) -> f32 {
    left.iter().zip(right).map(|(a, b)| a * b).sum()
}

#[test]
#[ignore = "需要本地 resources/recall 模型文件；手动执行 --ignored"]
fn bge_ranks_related_text_above_unrelated() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("recall");
    let embedder = CandleEmbedder::load(&dir).expect("加载 BGE 中文模型");
    let texts = vec![
        "如何备份知识库里的文档".to_string(),
        "数据库备份与恢复策略".to_string(),
        "今天中午吃什么比较好".to_string(),
    ];
    let vectors = embedder.embed(&texts).expect("生成向量");
    assert_eq!(vectors[0].len(), 512, "BGE-small-zh 应为 512 维");
    let norm = vectors[0].iter().map(|value| value * value).sum::<f32>();
    assert!(
        (norm - 1.0).abs() < 1e-3,
        "向量应做 L2 归一化，实际范数平方 {norm}"
    );

    let related = cosine(&vectors[0], &vectors[1]);
    let unrelated = cosine(&vectors[0], &vectors[2]);
    let background = cosine(&vectors[1], &vectors[2]);
    println!(
        "cos(查询,相关)={related:.6} cos(查询,无关)={unrelated:.6} cos(相关,无关)={background:.6}"
    );
    assert!(
        related > unrelated,
        "相关文本相似度 {related} 应高于无关文本 {unrelated}"
    );
}

/// 真实库冒烟：需要显式传入库根与索引目录，避免误写默认位置。
///
/// ```text
/// EMBER_RECALL_VAULT=<vault root> EMBER_RECALL_INDEX=<index dir> \
///   cargo test --test recall_model_smoke builds_index_for_env_vault -- --ignored --nocapture
/// ```
#[test]
#[ignore = "需要显式设置 EMBER_RECALL_VAULT / EMBER_RECALL_INDEX"]
fn builds_index_for_env_vault() {
    let (Ok(root), Ok(index)) = (
        std::env::var("EMBER_RECALL_VAULT"),
        std::env::var("EMBER_RECALL_INDEX"),
    ) else {
        return;
    };
    let model_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("recall");
    let embedder = CandleEmbedder::load(&model_dir).expect("加载 BGE 中文模型");
    let cancel = AtomicBool::new(false);
    let progress = Mutex::new(pipeline::Progress::default());
    let report = pipeline::build(
        Path::new(&root),
        Path::new(&index),
        &embedder,
        &cancel,
        &progress,
    )
    .expect("构建真实库索引");
    println!(
        "真实库索引：docs={} chunks={} errors={}",
        report.docs_indexed,
        report.chunks,
        report.errors.len()
    );

    let loaded = store::load(Path::new(&index))
        .expect("读取索引")
        .expect("索引应存在");
    let query = embedder
        .embed_query("画布节点的执行状态机如何设计")
        .expect("查询向量");
    let mut ranked: Vec<_> = loaded
        .chunks
        .iter()
        .zip(loaded.vectors.iter())
        .map(|(chunk, vector)| (cosine(&query, vector), chunk))
        .collect();
    ranked.sort_by(|left, right| right.0.partial_cmp(&left.0).expect("可比较"));
    for (score, chunk) in ranked.iter().take(3) {
        println!("top {score:.4} {} / {}", chunk.doc_path, chunk.heading);
    }
}

#[test]
#[ignore = "需要本地 resources/recall 模型文件；手动执行 --ignored"]
fn builds_index_and_retrieves_expected_doc() {
    let model_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("recall");
    let embedder = CandleEmbedder::load(&model_dir).expect("加载 BGE 中文模型");

    let vault = tempfile::tempdir().expect("临时库");
    let docs = [
        (
            "backup.md",
            "# 数据库备份\n\n每天凌晨三点执行全量备份，备份文件存放在外部磁盘。恢复时先校验备份完整性，再停止写入服务。\n",
        ),
        (
            "cooking.md",
            "# 红烧肉做法\n\n五花肉切块焯水，加冰糖炒糖色，倒入酱油和料酒，小火炖四十分钟。\n",
        ),
        (
            "travel.md",
            "# 京都旅行\n\n清水寺的清晨人最少，沿着二年坂走到八坂神社，傍晚可以在鸭川散步。\n",
        ),
        (
            "rust.md",
            "# Rust 所有权\n\n借用检查器在编译期验证引用生命周期，避免数据竞争和悬垂指针。\n",
        ),
    ];
    for (name, content) in docs {
        fs::write(vault.path().join(name), content).expect("写测试文档");
    }

    let index = tempfile::tempdir().expect("临时索引目录");
    let cancel = AtomicBool::new(false);
    let progress = Mutex::new(pipeline::Progress::default());
    let report = pipeline::build(vault.path(), index.path(), &embedder, &cancel, &progress)
        .expect("构建索引");
    assert_eq!(report.docs_total, docs.len());
    assert_eq!(report.docs_indexed, docs.len());
    assert!(report.chunks >= docs.len(), "每篇至少一个切片");

    let loaded = store::load(index.path())
        .expect("读取索引")
        .expect("索引应存在");
    assert_eq!(loaded.manifest.engine, "bge-zh");
    assert_eq!(loaded.chunks.len(), loaded.vectors.len());

    let query = embedder
        .embed_query("数据库怎么备份和恢复")
        .expect("查询向量");
    let best = loaded
        .chunks
        .iter()
        .zip(loaded.vectors.iter())
        .max_by(|left, right| {
            cosine(&query, left.1)
                .partial_cmp(&cosine(&query, right.1))
                .expect("相似度可比较")
        })
        .expect("至少一个切片");
    println!(
        "top 命中：{}（{:.6}）",
        best.0.doc_path,
        cosine(&query, best.1)
    );
    assert!(
        best.0.doc_path.contains("backup"),
        "检索应命中备份文档，实际 {}",
        best.0.doc_path
    );
}
