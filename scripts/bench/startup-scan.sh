#!/usr/bin/env bash
#
# Rust 扫描阶段基准：vault_scan（读全文 + SHA-256）对比 vault_scan_meta。
# 不接入 pnpm test / gate / CI。结果默认写 /tmp，不进入 git。
#
# 口径：热缓存；每档每模式 1 次 warm-up（不计入），随后 3 个独立子进程
# 样本，耗时和 RSS 分别取中位数。不是端到端 core:ready，也不是冷启动。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CARGO_ENV="$HOME/.cargo/env"
if [[ -f "$CARGO_ENV" ]]; then
  # rustup 安装的 cargo 可能尚未进入非交互 shell 的 PATH。
  # shellcheck disable=SC1090
  source "$CARGO_ENV"
fi

TIME_BIN="/usr/bin/time"
if [[ ! -x "$TIME_BIN" ]]; then
  echo "missing $TIME_BIN; this benchmark currently requires macOS /usr/bin/time -l" >&2
  exit 2
fi
if ! "$TIME_BIN" -l /usr/bin/true 2>&1 | grep -q 'maximum resident set size'; then
  echo "$TIME_BIN -l does not report 'maximum resident set size'" >&2
  exit 2
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/ember-startup-scan-bench.XXXXXX")"
FIXTURES="$WORK/fixtures"
LOG_DIR="$WORK/time"
SAMPLE_DIR="$WORK/samples"
mkdir -p "$FIXTURES" "$LOG_DIR" "$SAMPLE_DIR"

cleanup() {
  rm -rf "$FIXTURES"
}
trap cleanup EXIT INT TERM

cd "$ROOT/src-tauri"
echo "== cargo build --release --example startup_scan_bench ==" >&2
cargo build --release --example startup_scan_bench

BIN="$ROOT/src-tauri/target/release/examples/startup_scan_bench"
if [[ ! -x "$BIN" ]]; then
  echo "benchmark binary not found: $BIN" >&2
  exit 2
fi

RESULT_JSON="${RESULT_JSON:-/tmp/ember-startup-scan-result.json}"
DOC_SIZES=(1000 10000)
MODES=(meta full)

SAMPLE_ELAPSED=""
SAMPLE_RSS=""

run_one() {
  local docs="$1"
  local mode="$2"
  local label="$3"
  local root="$FIXTURES/docs-$docs"
  local base="$LOG_DIR/docs-$docs-$mode-$label"
  local stdout_log="${base}.stdout"
  local stderr_log="${base}.stderr"
  local status=0

  if "$TIME_BIN" -l "$BIN" measure "$root" "$mode" "$docs" \
      >"$stdout_log" 2>"$stderr_log"; then
    status=0
  else
    status=$?
  fi

  if [[ "$status" -ne 0 ]]; then
    echo "benchmark failed: docs=$docs mode=$mode label=$label exit=$status" >&2
    cat "$stdout_log" >&2 || true
    cat "$stderr_log" >&2 || true
    return "$status"
  fi

  SAMPLE_ELAPSED="$(sed -n 's/.*"elapsedMs":\([0-9][0-9.eE+-]*\).*/\1/p' "$stdout_log")"
  SAMPLE_RSS="$(awk '/^[[:space:]]*[0-9]+[[:space:]]+maximum resident set size[[:space:]]*$/ { print $1 }' "$stderr_log")"

  if [[ ! "$SAMPLE_ELAPSED" =~ ^[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$ ]]; then
    echo "could not parse elapsedMs from $stdout_log" >&2
    cat "$stdout_log" >&2 || true
    return 2
  fi
  if [[ ! "$SAMPLE_RSS" =~ ^[0-9]+$ ]]; then
    echo "could not parse maximum resident set size from $stderr_log" >&2
    cat "$stderr_log" >&2 || true
    return 2
  fi

  {
    echo "----- docs=$docs mode=$mode label=$label: /usr/bin/time -l stderr -----"
    cat "$stderr_log"
  } >&2
  echo "[sample] docs=$docs mode=$mode label=$label elapsedMs=$SAMPLE_ELAPSED peakRssBytes=$SAMPLE_RSS" >&2
}

median_value() {
  local file="$1"
  local column="$2"
  local count
  count="$(wc -l <"$file" | tr -d '[:space:]')"
  if [[ "$count" -ne 3 ]]; then
    echo "expected 3 samples in $file, got $count" >&2
    return 2
  fi
  awk -F '\t' -v column="$column" '{ print $column }' "$file" \
    | sort -n \
    | sed -n '2p'
}

samples_json() {
  local file="$1"
  awk -F '\t' '
    BEGIN { separator = "" }
    {
      printf "%s{\"round\":%s,\"elapsedMs\":%s,\"peakRssBytes\":%s}", \
        separator, $1, $2, $3
      separator = ","
    }
  ' "$file"
}

echo "== prepare fixtures ==" >&2
for docs in "${DOC_SIZES[@]}"; do
  "$BIN" prepare "$FIXTURES/docs-$docs" "$docs" >"$LOG_DIR/prepare-$docs.stdout"
  cat "$LOG_DIR/prepare-$docs.stdout" >&2
done

for docs in "${DOC_SIZES[@]}"; do
  # 先各预热一次，不计入样本；本轮明确是热缓存。
  for mode in full meta; do
    run_one "$docs" "$mode" "warmup"
  done

  # 交替先后顺序，降低 page cache / 系统噪声的方向性偏差。
  for round in 1 2 3; do
    if [[ $((round % 2)) -eq 1 ]]; then
      MODES=(meta full)
    else
      MODES=(full meta)
    fi
    for mode in "${MODES[@]}"; do
      run_one "$docs" "$mode" "round-$round"
      printf '%s\t%s\t%s\n' \
        "$round" "$SAMPLE_ELAPSED" "$SAMPLE_RSS" \
        >>"$SAMPLE_DIR/docs-$docs-$mode.tsv"
    done
  done
done

RESULTS_JSON=""
for docs in "${DOC_SIZES[@]}"; do
  for mode in full meta; do
    sample_file="$SAMPLE_DIR/docs-$docs-$mode.tsv"
    median_elapsed="$(median_value "$sample_file" 2)"
    median_rss="$(median_value "$sample_file" 3)"
    samples="$(samples_json "$sample_file")"
    entry="{\"docs\":$docs,\"mode\":\"$mode\",\"medianElapsedMs\":$median_elapsed,\"medianPeakRssBytes\":$median_rss,\"samples\":[$samples]}"
    if [[ -z "$RESULTS_JSON" ]]; then
      RESULTS_JSON="$entry"
    else
      RESULTS_JSON="$RESULTS_JSON,$entry"
    fi
  done
done

JSON="{
  \"scope\":\"scan_stage\",
  \"stage\":\"scan_stage\",
  \"endToEndCoreReady\":false,
  \"cache\":\"warm\",
  \"profile\":\"release\",
  \"docsBytes\":4096,
  \"iterations\":3,
  \"warmupIterationsPerMode\":1,
  \"elapsedSource\":\"std::time::Instant around scan() or scan_meta(); includes traversal, metadata, sorting and Vec construction; full also reads every file and computes SHA-256\",
  \"rssSource\":\"/usr/bin/time -l maximum resident set size in bytes for the whole benchmark process; not Tauri app RSS\",
  \"fixture\":{\"layout\":\"documents/doc-0001.md through doc-N.md\",\"content\":\"4096 ASCII a bytes per file\"},
  \"timeLogDir\":\"$LOG_DIR\",
  \"results\":[$RESULTS_JSON]
}"

printf '%s\n' "$JSON" >"$RESULT_JSON"
printf '%s\n' "$JSON"
echo "== JSON saved to $RESULT_JSON ==" >&2
echo "== raw time logs retained in $LOG_DIR ==" >&2
