#!/usr/bin/env bash
#
# P1-03 前的检索核心路径基线：store::load / 真实 BGE embed_query / sort 分段。
# 不接入 pnpm test / gate / CI。索引与全部样本均在 /tmp，不进入 git。
#
# 口径：release；2,000 与 10,000 synthetic chunks；真实 BGE；OS 热文件缓存；
# 每档 1 个 warmup 进程（不计入）+ 3 个测量进程；每进程连续同一查询 7 次，
# 第 1 次含模型加载，steady 只取第 2–7 次且 embedder 已缓存的有效样本。
# 不是完整 Tauri IPC / 端到端耗时。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CARGO_ENV="$HOME/.cargo/env"
if [[ -f "$CARGO_ENV" ]]; then
  # shellcheck disable=SC1090
  source "$CARGO_ENV"
fi

AFTER_P1_03="${AFTER_P1_03:-0}"
if [[ "$AFTER_P1_03" == "1" ]]; then
  export BENCH_AFTER_P1_03=1
  RESULT_JSON="${RESULT_JSON:-/tmp/ember-recall-search-after-p1-03.json}"
else
  RESULT_JSON="${RESULT_JSON:-/tmp/ember-recall-search-result.json}"
fi
WORK="$(mktemp -d "/tmp/ember-recall-search-bench.XXXXXX")"
RAW_DIR="$WORK/raw"
INDEX_ROOT="$WORK/indexes"
mkdir -p "$RAW_DIR" "$INDEX_ROOT"

cd "$ROOT/src-tauri"
echo "== cargo build --release --example recall_search_bench ==" >&2
cargo build --release --example recall_search_bench

BIN="$ROOT/src-tauri/target/release/examples/recall_search_bench"
if [[ ! -x "$BIN" ]]; then
  echo "benchmark binary not found: $BIN" >&2
  exit 2
fi

run_measure() {
  local chunks="$1"
  local round="$2"
  local label="$3"
  local index_dir="$INDEX_ROOT/chunks-$chunks"
  local output="$RAW_DIR/measure-$chunks-round-$round.json"
  local stderr="$RAW_DIR/measure-$chunks-round-$round.stderr"

  echo "[measure] chunks=$chunks round=$round label=$label" >&2
  if ! "$BIN" measure "$index_dir" "$chunks" "$round" >"$output" 2>"$stderr"; then
    echo "benchmark failed: chunks=$chunks round=$round label=$label" >&2
    cat "$output" >&2 || true
    cat "$stderr" >&2 || true
    return 1
  fi
}

echo "== prepare synthetic indexes ==" >&2
for chunks in 2000 10000; do
  "$BIN" prepare "$INDEX_ROOT/chunks-$chunks" "$chunks" \
    >"$RAW_DIR/prepare-$chunks.json"
  cat "$RAW_DIR/prepare-$chunks.json" >&2
done

# 每档先跑一个完整进程：加载模型、读取全部索引，明确形成热缓存；不进样本。
for chunks in 2000 10000; do
  run_measure "$chunks" "0" "warmup-excluded"
done

for round in 1 2 3; do
  if [[ $((round % 2)) -eq 1 ]]; then
    SIZES=(2000 10000)
  else
    SIZES=(10000 2000)
  fi
  for chunks in "${SIZES[@]}"; do
    run_measure "$chunks" "$round" "sample"
  done
done

export RESULT_JSON WORK RAW_DIR ROOT AFTER_P1_03
node <<'NODE'
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const resultPath = process.env.RESULT_JSON;
const work = process.env.WORK;
const rawDir = process.env.RAW_DIR;
const root = process.env.ROOT;
const sizes = [2000, 10000];
const metrics = [
  'store_load_ms',
  'manifest_read_ms',
  'clone_ms',
  'cache_fill_clone_ms',
  'embed_query_ms',
  'sort_ms',
  'total_ms',
  'overhead_ms',
  'unlisted_ms',
  'unlisted_after_probes_ms',
  'embedder_acquire_ms',
  'scored_construct_ms',
  'result_map_ms',
];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function round(value, digits = 6) {
  if (value === null || value === undefined) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function command(command, args) {
  try {
    return execFileSync(command, args, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function summarizeRuns(runs, totalMedian) {
  const medians = {};
  for (const metric of metrics) {
    const values = runs.map((run) => run[metric]).filter((value) => value !== null && value !== undefined);
    medians[metric] = values.length ? round(median(values)) : null;
  }
  const shares = {};
  const medianRunShares = {};
  const total = totalMedian ?? medians.total_ms;
  for (const metric of ['store_load_ms', 'embed_query_ms', 'sort_ms', 'overhead_ms', 'unlisted_ms']) {
    const shareName = metric.replace('_ms', '_pct');
    shares[shareName] = total
      ? round((medians[metric] / total) * 100, 4)
      : null;
    medianRunShares[shareName] = round(median(
      runs.map((run) => run.total_ms ? (run[metric] / run.total_ms) * 100 : null)
        .filter((value) => value !== null),
    ), 4);
  }
  return { medians, shares, medianRunShares };
}

function dispersion(roundSummaries, overallMedian) {
  const output = {};
  for (const metric of ['store_load_ms', 'embed_query_ms', 'sort_ms', 'total_ms']) {
    const values = roundSummaries
      .map((entry) => entry.medians[metric])
      .filter((value) => value !== null);
    const min = values.length ? Math.min(...values) : null;
    const max = values.length ? Math.max(...values) : null;
    const mean = values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
    const variance = values.length
      ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
      : null;
    const stddev = variance === null ? null : Math.sqrt(variance);
    output[metric] = {
      round_medians_ms: values,
      min_ms: round(min),
      max_ms: round(max),
      range_ms: round(max === null ? null : max - min),
      range_pct_of_overall_median: overallMedian?.[metric]
        ? round(((max - min) / overallMedian[metric]) * 100, 4)
        : null,
      population_cv_pct: mean ? round((stddev / mean) * 100, 4) : null,
    };
  }
  return output;
}

const profiles = {};
for (const chunks of sizes) {
  const prepare = readJson(path.join(rawDir, `prepare-${chunks}.json`));
  const processes = [];
  const runs = [];
  for (let roundIndex = 1; roundIndex <= 3; roundIndex += 1) {
    const sample = readJson(
      path.join(rawDir, `measure-${chunks}-round-${roundIndex}.json`),
    );
    if (sample.chunks_count !== chunks) {
      throw new Error(`chunks mismatch in ${chunks} round ${roundIndex}`);
    }
    if (sample.runs.length !== 7) {
      throw new Error(`expected 7 runs, got ${sample.runs.length}`);
    }
    processes.push(sample);
    runs.push(...sample.runs);
  }

  for (const run of runs) {
    if (run.manifest_read_ms !== undefined && run.unlisted_after_probes_ms === undefined) {
      // 首轮 after raw 曾把新增探针直接从 unlisted 扣除。保留该值为
      // unlisted_after_probes_ms，并加回探针以重建基线公式的 unlisted_ms。
      run.unlisted_after_probes_ms = run.unlisted_ms;
      run.unlisted_ms += (run.manifest_read_ms || 0)
        + (run.clone_ms || 0)
        + (run.cache_fill_clone_ms || 0);
    }
  }

  const steadyRuns = runs.filter(
    (run) =>
      run.query_index >= 2 &&
      run.embedder_loaded_before === true &&
      run.embedder_loaded_after === true &&
      run.unexpected_load === false,
  );
  const overall = summarizeRuns(steadyRuns);
  const roundSummaries = [];
  for (let roundIndex = 1; roundIndex <= 3; roundIndex += 1) {
    const roundRuns = steadyRuns.filter((run) => run.round === roundIndex);
    const summary = summarizeRuns(roundRuns);
    roundSummaries.push({
      round: roundIndex,
      valid_n: roundRuns.length,
      ...summary,
    });
  }

  const unexpected = runs.filter((run) => run.unexpected_load);
  const unexpectedRun2 = runs.filter((run) => run.unexpected_load_on_run2);
  const firstRuns = runs.filter((run) => run.query_index === 1);
  const steadyMedian = {
    valid_n: steadyRuns.length,
    expected_n: 18,
    excluded_n: runs.filter((run) => run.query_index >= 2).length - steadyRuns.length,
    selection: 'query_index 2-7 in each of 3 new processes; before=true, after=true, unexpected_load=false',
    ...overall.medians,
    cache_hits: steadyRuns.filter((run) => run.cache_hit === true).length,
    shares_pct: overall.shares,
    median_run_shares_pct: overall.medianRunShares,
    share_method: 'shares_pct = 100 * metric median_ms / steady total_ms median; median_run_shares_pct = median of per-run 100 * metric/total. Segment medians may come from different runs and need not sum to total.',
    between_round_dispersion: dispersion(roundSummaries, overall.medians),
    round_medians: roundSummaries,
  };

  profiles[String(chunks)] = {
    chunks_count: chunks,
    vectors_bytes: prepare.vectors_bytes,
    docs_count: prepare.docs_count,
    chunk_text_chars: prepare.chunk_text_chars,
    chunks_jsonl_bytes: prepare.chunks_jsonl_bytes,
    manifest_bytes: prepare.manifest_bytes,
    index_bytes: prepare.index_bytes,
    index_dir: prepare.index_dir,
    runs,
    first_runs: firstRuns,
    steady_median: steadyMedian,
    unexpected_load: unexpected.length > 0,
    unexpected_load_runs: unexpected.map((run) => ({
      round: run.round,
      query_index: run.query_index,
      before: run.embedder_loaded_before,
      after: run.embedder_loaded_after,
    })),
    unexpected_load_on_run2: unexpectedRun2.length > 0,
    unexpected_load_on_run2_rounds: unexpectedRun2.map((run) => run.round),
    model_load_ms_first_runs: firstRuns.map((run) => ({
      round: run.round,
      model_load_ms: run.model_load_ms,
      embedder_acquire_ms: run.embedder_acquire_ms,
    })),
  };
}

const primary = profiles['10000'];
const sampleOutput = readJson(path.join(rawDir, 'measure-10000-round-1.json'));
const hardware = {
  model: command('sysctl', ['-n', 'machdep.cpu.brand_string']),
  arch: command('uname', ['-m']) || os.arch(),
  macos: command('sw_vers', ['-productVersion']),
  memory_bytes: Number(command('sysctl', ['-n', 'hw.memsize'])) || os.totalmem(),
  cargo: command('cargo', ['--version']),
  host: os.hostname(),
};

const after = process.env.AFTER_P1_03 === '1';
const baseline = after ? readJson('/tmp/ember-recall-search-result.json') : null;
const result = {
  scope: after ? 'after_p1_03' : 'baseline_before_p1_03',
  baseline_ref: after ? '/tmp/ember-recall-search-result.json' : null,
  bench_adaptation: after ? sampleOutput.bench_adaptation : null,
  index_source: 'synthetic',
  query_encoder: 'real_bge',
  os_page_cache: 'warm',
  profile: 'release',
  vector_dim: 512,
  chunks_count: primary.chunks_count,
  vectors_bytes: primary.vectors_bytes,
  rounds: 3,
  new_process_per_round: true,
  queries_per_process: 7,
  measured_runs_per_size: 21,
  steady_expected_per_size: 18,
  warmup: 'one excluded process per size before measured rounds; warms BGE model and index page cache',
  query: sampleOutput.query,
  limit: 12,
  hardware,
  fixture: {
    layout: '10 Markdown chunks per synthetic doc; chunks.jsonl + vectors.bin generated by store::save',
    chunk_text_chars: 480,
    vectors: 'deterministic normalized f32 rows; no retrieval-quality claim',
    sizes,
    bytes_formula: 'chunks_count * 512 * 4; actual vectors.bin length recorded per profile',
  },
  model: {
    engine: 'bge-zh',
    path: sampleOutput.model_dir,
    safetensors_bytes: sampleOutput.model_safetensors_bytes,
    fallback_to_lexical: false,
  },
  runs: primary.runs,
  steady_median: primary.steady_median,
  unexpected_load_on_run2: primary.unexpected_load_on_run2,
  timing_boundaries: sampleOutput.timing_boundaries,
  profiles,
  raw_dir: rawDir,
  generated_at: new Date().toISOString(),
  repository: root,
  interpretation: {
    ...sampleOutput.interpretation,
    cache_wording: '第二次不再执行完整 store::load（chunks 解析 + vectors 逐 f32 解码）；剩余为 manifest 读取/哈希与缓存命中克隆 clone_ms，不能写成“索引加载耗时为 0”。',
    ipc_scope: '核心路径分段，不含 IPC 传输；mock IPC 的 dispatch_return_ms / vault_identity 不是真实 p95。',
    ...(baseline ? { baseline_generated_at: baseline.generated_at } : {}),
  },
};

fs.writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({
  result_json: resultPath,
  raw_dir: rawDir,
  hardware,
  primary_10k: {
    chunks_count: primary.chunks_count,
    vectors_bytes: primary.vectors_bytes,
    valid_n: primary.steady_median.valid_n,
    medians_ms: primary.steady_median.medians || {
      store_load_ms: primary.steady_median.store_load_ms,
      embed_query_ms: primary.steady_median.embed_query_ms,
      sort_ms: primary.steady_median.sort_ms,
      total_ms: primary.steady_median.total_ms,
    },
    shares_pct: primary.steady_median.shares_pct,
    unexpected_load_on_run2: primary.unexpected_load_on_run2,
  },
}, null, 2));
NODE

echo "== JSON saved to $RESULT_JSON ==" >&2
echo "== raw samples retained in $RAW_DIR ==" >&2
