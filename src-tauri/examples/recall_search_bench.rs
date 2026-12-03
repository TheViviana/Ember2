//! P1-03 前的检索核心路径基准（独立 example，不启动 Tauri）。
//!
//! 用法：
//! - `recall_search_bench prepare <index_dir> <chunks>`
//! - `recall_search_bench measure <index_dir> <chunks> <round>`
//!
//! 索引由 `store::save` 写入，向量是确定性的合成数据；查询编码使用真实
//! BGE 模型。每次查询都重新 `store::load`，同一进程内复用一个 embedder，
//! 对应 `RecallState` 当前的缓存语义。不测量 Tauri IPC、session_ctx 或序列化。

use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::hint::black_box;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use ember_lib::recall::commands::RecallEvidenceDto;
use ember_lib::recall::embed::{
    model_available, CandleEmbedder, Embedder, ENGINE_LOCAL, LOCAL_DIM, MODEL_FILES,
};
use ember_lib::recall::store::{self, DocMeta, Manifest, SCHEMA_VERSION};

const QUERY: &str = "数据库备份与恢复策略";
const LIMIT: usize = 12;
const QUERIES_PER_PROCESS: usize = 7;
const CHUNK_TEXT_CHARS: usize = 480;
const CHUNKS_PER_DOC: usize = 10;

fn main() {
    if let Err(error) = run() {
        eprintln!("recall_search_bench: {error}");
        std::process::exit(2);
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("prepare") if args.len() == 3 => {
            let index_dir = PathBuf::from(&args[1]);
            let chunks = parse_usize(&args[2], "chunks")?;
            prepare(&index_dir, chunks)
        }
        Some("measure") if args.len() == 4 => {
            let index_dir = PathBuf::from(&args[1]);
            let chunks = parse_usize(&args[2], "chunks")?;
            let round = args[3]
                .parse::<usize>()
                .map_err(|error| format!("invalid round {:?}: {error}", args[3]))?;
            measure(&index_dir, chunks, round)
        }
        _ => Err("usage: recall_search_bench prepare <index_dir> <chunks> | \
             measure <index_dir> <chunks> <round>"
            .to_string()),
    }
}

fn parse_usize(value: &str, label: &str) -> Result<usize, String> {
    let parsed = value
        .parse::<usize>()
        .map_err(|error| format!("invalid {label} {value:?}: {error}"))?;
    if parsed == 0 {
        return Err(format!("{label} must be greater than zero"));
    }
    Ok(parsed)
}

fn prepare(index_dir: &Path, chunks: usize) -> Result<(), String> {
    let manifest_path = index_dir.join("manifest.json");
    if manifest_path.exists() {
        return Err(format!(
            "refusing to overwrite existing benchmark index: {}",
            index_dir.display()
        ));
    }
    fs::create_dir_all(index_dir)
        .map_err(|error| format!("create {}: {error}", index_dir.display()))?;

    let docs_count = chunks.div_ceil(CHUNKS_PER_DOC);
    let mut docs = BTreeMap::new();
    let mut all_chunks = Vec::with_capacity(chunks);
    let mut all_vectors = Vec::with_capacity(chunks);
    let mut row = 0usize;

    for doc_index in 0..docs_count {
        let remaining = chunks - row;
        let chunk_count = remaining.min(CHUNKS_PER_DOC);
        let doc_path = format!("documents/doc-{doc_index:05}.md");
        let title = format!("合成文档 {doc_index:05}");
        for within_doc in 0..chunk_count {
            let text = synthetic_text(row);
            all_chunks.push(ember_lib::recall::chunk::Chunk {
                id: format!("{row:016x}"),
                doc_path: doc_path.clone(),
                title: title.clone(),
                heading: format!("章节 {}", within_doc + 1),
                text,
                start_line: (within_doc * 20 + 1) as u32,
                end_line: (within_doc * 20 + 19) as u32,
            });
            all_vectors.push(synthetic_vector(row));
            row += 1;
        }
        docs.insert(
            doc_path,
            DocMeta {
                sha256: "0".repeat(64),
                bytes: 4096,
                modified_ms: 1_700_000_000_000 + doc_index as u64,
                chunk_count,
                title,
            },
        );
    }
    if row != chunks {
        return Err(format!("generated {row} chunks, expected {chunks}"));
    }

    let manifest = Manifest {
        schema_version: SCHEMA_VERSION,
        engine: ENGINE_LOCAL.to_string(),
        dim: LOCAL_DIM,
        model_id: format!("{ENGINE_LOCAL}:{LOCAL_DIM}"),
        built_at_ms: 0,
        docs,
    };
    store::save(index_dir, &manifest, &all_chunks, &all_vectors)
        .map_err(|error| format!("save benchmark index: {error}"))?;

    let vectors_bytes = file_len(&index_dir.join("vectors.bin"))?;
    let expected_vectors_bytes = (chunks * LOCAL_DIM * 4) as u64;
    if vectors_bytes != expected_vectors_bytes {
        return Err(format!(
            "vectors.bin is {vectors_bytes} bytes, expected {expected_vectors_bytes}"
        ));
    }
    println!(
        "{}",
        serde_json::json!({
            "prepared": chunks,
            "docs_count": docs_count,
            "chunk_text_chars": CHUNK_TEXT_CHARS,
            "vector_dim": LOCAL_DIM,
            "vectors_bytes": vectors_bytes,
            "chunks_jsonl_bytes": file_len(&index_dir.join("chunks.jsonl"))?,
            "manifest_bytes": file_len(&manifest_path)?,
            "index_bytes": index_size(index_dir)?,
            "index_dir": index_dir.to_string_lossy(),
        })
    );
    Ok(())
}

fn synthetic_text(row: usize) -> String {
    let prefix = format!("合成切片 {row:06}：");
    let mut text = prefix;
    text.push_str(&"数据库备份恢复与全局检索性能基准测试。".repeat(40));
    text.chars().take(CHUNK_TEXT_CHARS).collect()
}

fn synthetic_vector(row: usize) -> Vec<f32> {
    let mut vector: Vec<f32> = (0..LOCAL_DIM)
        .map(|col| {
            let value = (row
                .wrapping_mul(131)
                .wrapping_add(col.wrapping_mul(17))
                .wrapping_add(row / 97)
                % 2001) as f32
                / 1000.0
                - 1.0;
            value
        })
        .collect();
    let norm = vector.iter().map(|value| value * value).sum::<f32>().sqrt();
    if norm > 0.0 {
        for value in &mut vector {
            *value /= norm;
        }
    }
    vector
}

fn measure(index_dir: &Path, chunks: usize, round: usize) -> Result<(), String> {
    let model_dir = model_dir();
    if !model_available(&model_dir) {
        return Err(format!(
            "real BGE model is incomplete in {}; required: {}. refusing lexical fallback",
            model_dir.display(),
            MODEL_FILES.join(", ")
        ));
    }

    let vectors_bytes = file_len(&index_dir.join("vectors.bin"))?;
    let expected_vectors_bytes = (chunks * LOCAL_DIM * 4) as u64;
    if vectors_bytes != expected_vectors_bytes {
        return Err(format!(
            "vectors.bin is {vectors_bytes} bytes, expected {expected_vectors_bytes}"
        ));
    }

    let after_p1_03 =
        env::var_os("BENCH_AFTER_P1_03").as_deref() == Some(std::ffi::OsStr::new("1"));
    let mut embedder: Option<Arc<CandleEmbedder>> = None;
    let mut index_cache: Option<(String, store::LoadedIndex)> = None;
    let mut runs = Vec::with_capacity(QUERIES_PER_PROCESS);
    for query_index in 1..=QUERIES_PER_PROCESS {
        let first_run = query_index == 1;
        let embedder_loaded_before = embedder.is_some();
        let unexpected_load = !first_run && !embedder_loaded_before;

        let total_started = Instant::now();

        // 基线：store::load 包含 manifest 读取+解析。复核：manifest 字节读取和
        // SHA-256 单列；store_load_ms 仍只包完整 store::load，命中时不执行。
        let mut store_load_ms = 0.0;
        let mut manifest_read_ms = None;
        let mut clone_ms = None;
        let mut cache_hit = false;
        let (loaded, cache_fill_clone_ms) = if after_p1_03 {
            let manifest_started = Instant::now();
            let manifest_bytes = fs::read(index_dir.join("manifest.json"))
                .map_err(|error| format!("read manifest for fingerprint: {error}"))?;
            let fingerprint = sha256_hex(&manifest_bytes);
            manifest_read_ms = Some(elapsed_ms(manifest_started.elapsed()));

            if let Some((cached_fingerprint, cached_index)) = index_cache.as_ref() {
                if cached_fingerprint == &fingerprint {
                    cache_hit = true;
                    let clone_started = Instant::now();
                    let cloned = cached_index.clone();
                    clone_ms = Some(elapsed_ms(clone_started.elapsed()));
                    (cloned, None)
                } else {
                    let loaded = load_for_bench(index_dir, &mut store_load_ms)?;
                    let clone_started = Instant::now();
                    index_cache = Some((fingerprint, loaded.clone()));
                    let fill_ms = elapsed_ms(clone_started.elapsed());
                    (loaded, Some(fill_ms))
                }
            } else {
                let loaded = load_for_bench(index_dir, &mut store_load_ms)?;
                let clone_started = Instant::now();
                index_cache = Some((fingerprint, loaded.clone()));
                let fill_ms = elapsed_ms(clone_started.elapsed());
                (loaded, Some(fill_ms))
            }
        } else {
            (load_for_bench(index_dir, &mut store_load_ms)?, None)
        };

        let engine_started = Instant::now();
        if loaded.manifest.engine != ENGINE_LOCAL || loaded.manifest.dim != LOCAL_DIM {
            return Err(format!(
                "index engine/dim mismatch: {} / {} (expected {} / {})",
                loaded.manifest.engine, loaded.manifest.dim, ENGINE_LOCAL, LOCAL_DIM
            ));
        }
        let engine_check_ms = elapsed_ms(engine_started.elapsed());

        // 对应 commands.rs 中 engine mismatch 检查之后的 started。
        let command_started = Instant::now();
        let acquire_started = Instant::now();
        let (used_embedder, model_load_ms) = if let Some(existing) = &embedder {
            (existing.clone(), None)
        } else {
            let load_started = Instant::now();
            let created = Arc::new(
                CandleEmbedder::load(&model_dir)
                    .map_err(|error| format!("load real BGE model: {error}"))?,
            );
            let load_ms = elapsed_ms(load_started.elapsed());
            embedder = Some(created.clone());
            (created, Some(load_ms))
        };
        let embedder_acquire_ms = elapsed_ms(acquire_started.elapsed());
        let embedder_loaded_after = embedder.is_some();

        let embed_started = Instant::now();
        let query_vector = used_embedder
            .embed_query(QUERY)
            .map_err(|error| format!("embed query: {error}"))?;
        let embed_query_ms = elapsed_ms(embed_started.elapsed());

        let query_dim_started = Instant::now();
        if query_vector.len() != loaded.manifest.dim {
            return Err(format!(
                "query dim {} != index dim {}",
                query_vector.len(),
                loaded.manifest.dim
            ));
        }
        let query_dim_check_ms = elapsed_ms(query_dim_started.elapsed());

        let scored_started = Instant::now();
        let mut scored: Vec<(usize, f32)> = loaded
            .vectors
            .iter()
            .enumerate()
            .map(|(row, vector)| (row, dot(&query_vector, vector)))
            .collect();
        let scored_construct_ms = elapsed_ms(scored_started.elapsed());

        let sort_started = Instant::now();
        scored.sort_by(|left, right| right.1.total_cmp(&left.1));
        let sort_ms = elapsed_ms(sort_started.elapsed());

        let result_map_started = Instant::now();
        let results: Vec<RecallEvidenceDto> = scored
            .into_iter()
            .take(LIMIT)
            .map(|(row, score)| evidence(&loaded.chunks[row], score))
            .collect();
        let result_count = results.len();
        let top_score = results.first().map(|item| item.score).unwrap_or(0.0);
        let response = ember_lib::recall::commands::RecallSearchDto {
            results,
            took_ms: command_started.elapsed().as_millis() as u64,
            engine: loaded.manifest.engine.clone(),
        };
        black_box(&response);
        let result_map_ms = elapsed_ms(result_map_started.elapsed());

        let total_ms = elapsed_ms(total_started.elapsed());
        // 按指定口径：model_load 不单独从 overhead 扣除，它已包含在 acquire 中。
        let overhead_ms = total_ms - store_load_ms - embed_query_ms - sort_ms;
        // 基线公式保持不变；新增探针后的残差另记，避免改变 unlisted_ms 口径。
        let unlisted_ms = overhead_ms
            - engine_check_ms
            - embedder_acquire_ms
            - query_dim_check_ms
            - scored_construct_ms
            - result_map_ms;
        let unlisted_after_probes_ms = unlisted_ms
            - manifest_read_ms.unwrap_or(0.0)
            - clone_ms.unwrap_or(0.0)
            - cache_fill_clone_ms.unwrap_or(0.0);

        runs.push(RunSample {
            round,
            query_index,
            first_run,
            chunks_count: chunks,
            limit: LIMIT,
            embedder_loaded_before,
            embedder_loaded_after,
            unexpected_load,
            unexpected_load_on_run2: query_index == 2 && unexpected_load,
            model_load_ms,
            embedder_acquire_ms,
            store_load_ms,
            cache_hit,
            manifest_read_ms,
            clone_ms,
            cache_fill_clone_ms,
            engine_check_ms,
            embed_query_ms,
            query_dim_check_ms,
            scored_construct_ms,
            sort_ms,
            result_map_ms,
            total_ms,
            overhead_ms,
            unlisted_ms,
            unlisted_after_probes_ms,
            error_payload_constructed: 0,
            result_count,
            top_score,
        });
    }

    let steady = steady_summary(&runs);
    let unexpected_load_on_run2 = runs.iter().any(|run| run.unexpected_load_on_run2);
    let first_run = runs.first().expect("seven runs");
    let output = serde_json::json!({
        "scope": if after_p1_03 { "after_p1_03" } else { "baseline_before_p1_03" },
        "bench_adaptation": if after_p1_03 {
            serde_json::json!({
                "mode": "after_p1_03_cache_replay_in_untracked_benchmark_only",
                "product_code_changed": false,
                "async_signature_adaptation": "None: example calls production store::load and embedding/scoring functions, not recall_search; the fn→async fn command signature does not affect this harness",
                "cache_seam": "The benchmark reproduces load_index_for_search semantics: read manifest bytes + SHA-256 each query, reuse parsed LoadedIndex on same fingerprint, full store::load on miss. Private production seam is not callable from this example.",
                "timing_changes": "None to total/store_load/embed_query/sort/overhead definitions. Added manifest_read_ms and clone_ms as subsets of overhead. unlisted_ms keeps the baseline formula and therefore contains those new items; unlisted_after_probes_ms subtracts them for the residual. Baseline mode remains the original direct store::load path.",
                "comparability": "Core segmentation and query/fixture/process protocol remain comparable. Cache replay is a harness-level equivalent of the production cache, not a direct invocation of the async IPC command."
            })
        } else { serde_json::Value::Null },
        "index_source": "synthetic",
        "query_encoder": "real_bge",
        "os_page_cache": "warm",
        "profile": "release",
        "vector_dim": LOCAL_DIM,
        "chunks_count": chunks,
        "vectors_bytes": vectors_bytes,
        "docs_count": chunks.div_ceil(CHUNKS_PER_DOC),
        "chunk_text_chars": CHUNK_TEXT_CHARS,
        "chunks_jsonl_bytes": file_len(&index_dir.join("chunks.jsonl"))?,
        "manifest_bytes": file_len(&index_dir.join("manifest.json"))?,
        "index_bytes": index_size(index_dir)?,
        "round": round,
        "query": QUERY,
        "query_vector_cache": "none; embed_query runs on every query",
        "index_cache": if after_p1_03 {
            "benchmark-local parsed LoadedIndex replay keyed by manifest SHA-256; no Tauri state"
        } else {
            "none; store::load runs on every query"
        },
        "embedder_cache": "one Arc<CandleEmbedder> retained by this process after first run",
        "model_dir": model_dir.to_string_lossy(),
        "model_safetensors_bytes": file_len(&model_dir.join("model.safetensors"))?,
        "first_run": first_run,
        "unexpected_load_on_run2": unexpected_load_on_run2,
        "runs": runs,
        "steady_median": steady,
        "timing_boundaries": timing_boundaries(after_p1_03),
        "interpretation": {
            "measurement": "recall_search 核心路径分段计时，不是完整 Tauri IPC 耗时",
            "excluded": ["session_ctx/VaultState 访问", "index_dir 计算", "RecallState::engine_info 锁快照", "IPC 参数反序列化", "DTO JSON 序列化", "Tauri 传输与前端渲染"],
            "synthetic_vectors": "仅用于加载、查询编码与排序计时，不代表检索质量",
            "store_load_ms": "OS 热文件缓存下的读文件、JSONL 解析和 vectors.bin 逐 f32 解码，不是冷盘 IO",
        }
    });
    let json = serde_json::to_string_pretty(&output)
        .map_err(|error| format!("serialize benchmark output: {error}"))?;
    println!("{json}");
    Ok(())
}

#[derive(serde::Serialize)]
struct RunSample {
    round: usize,
    query_index: usize,
    first_run: bool,
    chunks_count: usize,
    limit: usize,
    embedder_loaded_before: bool,
    embedder_loaded_after: bool,
    unexpected_load: bool,
    unexpected_load_on_run2: bool,
    model_load_ms: Option<f64>,
    embedder_acquire_ms: f64,
    store_load_ms: f64,
    cache_hit: bool,
    manifest_read_ms: Option<f64>,
    clone_ms: Option<f64>,
    cache_fill_clone_ms: Option<f64>,
    engine_check_ms: f64,
    embed_query_ms: f64,
    query_dim_check_ms: f64,
    scored_construct_ms: f64,
    sort_ms: f64,
    result_map_ms: f64,
    total_ms: f64,
    overhead_ms: f64,
    unlisted_ms: f64,
    unlisted_after_probes_ms: f64,
    error_payload_constructed: usize,
    result_count: usize,
    top_score: f32,
}

fn steady_summary(runs: &[RunSample]) -> serde_json::Value {
    let valid: Vec<&RunSample> = runs
        .iter()
        .filter(|run| {
            run.query_index >= 2
                && run.embedder_loaded_before
                && run.embedder_loaded_after
                && !run.unexpected_load
        })
        .collect();
    let valid_n = valid.len();
    if valid_n == 0 {
        return serde_json::json!({
            "valid_n": 0,
            "expected_n": 6,
            "excluded_n": 6,
            "selection": "query_index 2-7; before=true, after=true, unexpected_load=false",
            "store_load_ms": null,
            "embed_query_ms": null,
            "sort_ms": null,
            "total_ms": null,
            "overhead_ms": null,
            "unlisted_ms": null,
        });
    }

    let mut summary = serde_json::Map::new();
    for (name, selector) in metric_selectors() {
        let mut values: Vec<f64> = valid.iter().map(|run| selector(run)).collect();
        summary.insert(
            name.to_string(),
            serde_json::Value::from(median(&mut values)),
        );
    }
    serde_json::json!({
        "valid_n": valid_n,
        "expected_n": QUERIES_PER_PROCESS - 1,
        "excluded_n": QUERIES_PER_PROCESS - 1 - valid_n,
        "selection": "query_index 2-7; before=true, after=true, unexpected_load=false",
        "store_load_ms": summary["store_load_ms"],
        "embed_query_ms": summary["embed_query_ms"],
        "sort_ms": summary["sort_ms"],
        "total_ms": summary["total_ms"],
        "overhead_ms": summary["overhead_ms"],
        "unlisted_ms": summary["unlisted_ms"],
        "unlisted_after_probes_ms": summary["unlisted_after_probes_ms"],
        "embedder_acquire_ms": summary["embedder_acquire_ms"],
        "scored_construct_ms": summary["scored_construct_ms"],
        "result_map_ms": summary["result_map_ms"],
        "manifest_read_ms": median_optional(&valid, |run| run.manifest_read_ms),
        "clone_ms": median_optional(&valid, |run| run.clone_ms),
        "cache_hits": valid.iter().filter(|run| run.cache_hit).count(),
        "valid_n": valid_n,
    })
}

fn median_optional(
    runs: &[&RunSample],
    selector: impl Fn(&RunSample) -> Option<f64>,
) -> Option<f64> {
    let mut values: Vec<f64> = runs.iter().filter_map(|run| selector(run)).collect();
    if values.is_empty() {
        None
    } else {
        Some(median(&mut values))
    }
}

fn metric_selectors() -> [(&'static str, fn(&RunSample) -> f64); 10] {
    [
        ("store_load_ms", |run| run.store_load_ms),
        ("embed_query_ms", |run| run.embed_query_ms),
        ("sort_ms", |run| run.sort_ms),
        ("total_ms", |run| run.total_ms),
        ("overhead_ms", |run| run.overhead_ms),
        ("unlisted_ms", |run| run.unlisted_ms),
        ("unlisted_after_probes_ms", |run| {
            run.unlisted_after_probes_ms
        }),
        ("embedder_acquire_ms", |run| run.embedder_acquire_ms),
        ("scored_construct_ms", |run| run.scored_construct_ms),
        ("result_map_ms", |run| run.result_map_ms),
    ]
}

fn timing_boundaries(after_p1_03: bool) -> serde_json::Value {
    let mut value = serde_json::json!({
        "total_ms": "Instant immediately before store::load through RecallSearchDto construction and black_box; excludes session_ctx, index_dir construction, RecallState::engine_info lock snapshot, IPC deserialization/serialization and Tauri transport",
        "store_load_ms": "Instant starts on the line before store::load(&index_dir), ends immediately after it returns and before any loaded field access; includes manifest.json parse, chunks.jsonl read+JSON parse and vectors.bin read+per-f32 decode",
        "model_load_ms": "CandleEmbedder::load only; null when the embedder was already cached; nested inside embedder_acquire_ms and therefore inside overhead_ms on first_run",
        "embed_query_ms": "wraps embed_query exactly; includes query instruction prefix, Unicode normalization/tokenization, BERT forward, pooling and L2 normalization",
        "sort_ms": "Instant immediately before scored.sort_by through its return; does not include scored Vec construction",
        "non_overlap": ["store_load_ms", "embed_query_ms", "sort_ms"],
        "overhead_ms": "total_ms - store_load_ms - embed_query_ms - sort_ms; includes engine/dim checks, embedder acquisition/model load, query dim check, scored construction+dot, take/evidence/snippet/DTO mapping, response took_ms and residual",
        "overhead_expected_includes": [
            "query 归一化/预处理：实际位于 embed_query_ms 内，不重复计入 overhead",
            "scored: Vec<(usize,f32)> 构造与全量点积：计入 scored_construct_ms",
            "take(limit) 切片：计入 result_map_ms",
            "结果到 RecallEvidenceDto / RecallSearchDto 映射、snippet 压缩：计入 result_map_ms",
            "ErrorPayload 正常路径：0 次构造、0 ms；本轮无错误返回",
            "embedder 获取与首次 BGE 模型加载：计入 embedder_acquire_ms；model_load_ms 是其子集",
            "manifest 引擎/维度检查与查询向量维度检查：分别计入 engine_check_ms / query_dim_check_ms",
            "after 复核新增：manifest 字节读取+SHA-256 计入 manifest_read_ms；缓存命中的 LoadedIndex 克隆计入 clone_ms；首次回填克隆计入 cache_fill_clone_ms；三者均属 overhead，不属于 store_load_ms"
        ],
        "unlisted_ms": "overhead_ms - engine_check_ms - embedder_acquire_ms - query_dim_check_ms - scored_construct_ms - result_map_ms; residual for unlisted small operations and clock/timer overhead, normally near zero; it is not evidence of missing BGE or index-load time",
        "excluded_from_core_path": ["session_ctx/VaultState read lock", "store::index_dir", "RecallState::engine_info", "IPC argument deserialization", "serde JSON response serialization", "Tauri IPC transport", "frontend rendering"],
        "reported_took_ms": "RecallSearchDto.took_ms uses an Instant after engine/dim checks, matching production semantics: it excludes store_load_ms and engine_check_ms"
    });
    if after_p1_03 {
        value["manifest_read_ms"] = serde_json::json!("wraps manifest.json byte read + SHA-256 fingerprint; runs on every query, including cache hits; subset of overhead_ms");
        value["clone_ms"] = serde_json::json!("cache-hit Clone::clone of parsed LoadedIndex to preserve the owned search_loaded parameter; null on miss; subset of overhead_ms, not store_load_ms");
        value["cache_fill_clone_ms"] = serde_json::json!("extra clone used to populate benchmark-local cache after a miss; null on hits; subset of overhead_ms on first/miss runs");
        value["store_load_ms"] = serde_json::json!("same full store::load boundary as baseline; 0 when manifest fingerprint hits cache. Does not include manifest_read_ms or clone_ms");
        value["unlisted_after_probes_ms"] = serde_json::json!("unlisted_ms - manifest_read_ms - clone_ms - cache_fill_clone_ms; residual after separately explaining the new cache probes, near zero");
        value["unlisted_ms"] = serde_json::json!("unchanged baseline formula: overhead_ms - engine_check_ms - embedder_acquire_ms - query_dim_check_ms - scored_construct_ms - result_map_ms. After cache replay it includes manifest_read_ms and clone_ms; use unlisted_after_probes_ms for the residual after those added probes");
    }
    value
}

fn evidence(chunk: &ember_lib::recall::chunk::Chunk, score: f32) -> RecallEvidenceDto {
    RecallEvidenceDto {
        chunk_id: chunk.id.clone(),
        doc_path: chunk.doc_path.clone(),
        title: chunk.title.clone(),
        heading: if chunk.heading.is_empty() {
            None
        } else {
            Some(chunk.heading.clone())
        },
        snippet: snippet(&chunk.text),
        score,
    }
}

/// 与 commands.rs 的生产 snippet 保持一致；基准需要覆盖这部分 DTO 映射成本。
fn snippet(text: &str) -> String {
    let mut out = String::new();
    let mut last_space = false;
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !out.is_empty() && !last_space {
                out.push(' ');
                last_space = true;
            }
        } else {
            out.push(ch);
            last_space = false;
        }
        if out.chars().count() >= 160 {
            break;
        }
    }
    out.trim_end().to_string()
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn load_for_bench(index_dir: &Path, store_load_ms: &mut f64) -> Result<store::LoadedIndex, String> {
    let store_started = Instant::now();
    let loaded = store::load(index_dir)
        .map_err(|error| format!("load index: {error}"))?
        .ok_or_else(|| format!("missing benchmark index: {}", index_dir.display()))?;
    *store_load_ms = elapsed_ms(store_started.elapsed());
    Ok(loaded)
}

fn dot(left: &[f32], right: &[f32]) -> f32 {
    left.iter().zip(right.iter()).map(|(a, b)| a * b).sum()
}

fn model_dir() -> PathBuf {
    if let Some(value) = env::var_os("EMBER_RECALL_MODEL_DIR") {
        if !value.is_empty() {
            return PathBuf::from(value);
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("recall")
}

fn elapsed_ms(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

fn median(values: &mut [f64]) -> f64 {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    if values.len() % 2 == 1 {
        values[middle]
    } else {
        (values[middle - 1] + values[middle]) / 2.0
    }
}

fn file_len(path: &Path) -> Result<u64, String> {
    fs::metadata(path)
        .map(|metadata| metadata.len())
        .map_err(|error| format!("stat {}: {error}", path.display()))
}

fn index_size(dir: &Path) -> Result<u64, String> {
    let mut total = 0u64;
    for name in ["manifest.json", "chunks.jsonl", "vectors.bin"] {
        total += file_len(&dir.join(name))?;
    }
    Ok(total)
}
