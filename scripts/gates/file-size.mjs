// gate:file-size —— 单文件行数上限 + 既有超标 baseline 棘轮。
//
// 阈值：src/**/*.tsx ≤500；src/**/*.ts 与 packages/**/*.ts ≤600；
//       src-tauri/src/**/*.rs ≤600。
// baseline：scripts/gates/file-size-baseline.json，只允许下调；删除/改名条目 fail-closed。
// 用法：node scripts/gates/file-size.mjs [根目录] [--update]
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const UPDATE = args.includes('--update');
const BASE = resolve(args.find((arg) => !arg.startsWith('--')) ?? '.');
const BASELINE = join(BASE, 'scripts', 'gates', 'file-size-baseline.json');
const DEFAULT_TS = 600;
const DEFAULT_TSX = 500;
const DEFAULT_RS = 600;

function countLines(text) {
  if (text.length === 0) return 0;
  const lines = text.split('\n').length;
  return text.endsWith('\n') ? lines - 1 : lines;
}

function* walk(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const name of names) {
    const absolute = join(dir, name);
    let stat;
    try {
      stat = statSync(absolute);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (stat.isDirectory()) yield* walk(absolute);
    else yield absolute;
  }
}

function thresholdFor(rel) {
  if (rel.startsWith('src-tauri/src/') && rel.endsWith('.rs')) return DEFAULT_RS;
  if (rel.startsWith('src/') && rel.endsWith('.tsx')) return DEFAULT_TSX;
  if ((rel.startsWith('src/') || rel.startsWith('packages/')) && rel.endsWith('.ts')) {
    return DEFAULT_TS;
  }
  return null;
}

const problems = [];
const scanned = new Map();
for (const root of ['src', 'packages', 'src-tauri/src']) {
  try {
    for (const absolute of walk(join(BASE, root))) {
      const rel = relative(BASE, absolute).split(sep).join('/');
      const threshold = thresholdFor(rel);
      if (threshold === null) continue;
      scanned.set(rel, { absolute, threshold });
    }
  } catch (error) {
    problems.push(`${root}/ 目录不可读（${error.code ?? String(error)}）——该树未被扫描`);
  }
}

let baseline = new Map();
let baselineValid = true;
let baselineMissing = false;
try {
  const raw = JSON.parse(readFileSync(BASELINE, 'utf8'));
  if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.files)) {
    throw new Error('缺少 files 数组');
  }
  const seen = new Set();
  for (const entry of raw.files) {
    const validPath =
      entry !== null &&
      typeof entry === 'object' &&
      typeof entry.path === 'string' &&
      entry.path.length > 0 &&
      !entry.path.startsWith('/') &&
      !entry.path.split('/').includes('..');
    if (!validPath) {
      problems.push(`baseline 条目 path 非法：${JSON.stringify(entry)}`);
      baselineValid = false;
      continue;
    }
    if (!Number.isInteger(entry.budget) || entry.budget <= 0) {
      problems.push(`baseline 条目 budget 必须是正整数：${entry.path}`);
      baselineValid = false;
      continue;
    }
    if (seen.has(entry.path)) {
      problems.push(`baseline 条目重复：${entry.path}`);
      baselineValid = false;
      continue;
    }
    seen.add(entry.path);
    baseline.set(entry.path, entry.budget);
  }
} catch (error) {
  if (UPDATE && error.code === 'ENOENT') {
    // --update 可以从空 baseline 初始化；常规模式缺失仍 fail-closed。
    baselineMissing = true;
  } else {
    baselineValid = false;
    problems.push(`baseline 不可读或损坏（${error.message}）——fail-closed，不能按空 baseline 放行`);
  }
}

if (baselineValid) {
  for (const path of baseline.keys()) {
    if (!scanned.has(path)) {
      problems.push(
        `${path} 不存在或不再属于扫描范围；文件被删除/改名时，请显式同步删除/更新 baseline 条目`,
      );
      // --update 也不得自动移除失效条目或在报错后继续写 baseline。
      baselineValid = false;
    }
  }
}

const additions = [];
if (UPDATE && baselineValid) {
  for (const [path, info] of scanned) {
    if (baseline.has(path)) continue;
    let actual;
    try {
      actual = countLines(readFileSync(info.absolute, 'utf8'));
    } catch (error) {
      problems.push(`${path} 读取失败（${error.code ?? String(error)}）`);
      continue;
    }
    if (actual > info.threshold) {
      baseline.set(path, actual);
      additions.push({ path, budget: actual });
    }
  }
  if (additions.length > 0 || baselineMissing) {
    const files = [...baseline.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, budget]) => ({ path, budget }));
    try {
      writeFileSync(
        BASELINE,
        `${JSON.stringify(
          {
            _note:
              '行数棘轮 baseline：默认阈值之外的既有超标项；只允许下调，删除/改名必须显式同步。',
            files,
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
    } catch (error) {
      problems.push(`baseline 写入失败（${error.code ?? String(error)}）`);
    }
  }
} else if (!UPDATE && baselineValid) {
  for (const [path, info] of scanned) {
    let actual;
    try {
      actual = countLines(readFileSync(info.absolute, 'utf8'));
    } catch (error) {
      problems.push(`${path} 读取失败（${error.code ?? String(error)}）`);
      continue;
    }
    const budget = baseline.get(path) ?? info.threshold;
    if (actual > budget) {
      const source = baseline.has(path) ? 'baseline' : `默认阈值 ${info.threshold}`;
      problems.push(
        `${path} 已增长到 ${actual} 行（预算 ${budget}，来源 ${source}，超出 ${actual - budget} 行）；` +
          '请拆分/压缩，或在 PR 中显式下调/上调 budget 并说明理由',
      );
    }
  }
}

if (problems.length > 0) {
  console.error(`gate:file-size 失败（${problems.length} 个问题）\n${problems.join('\n')}`);
  process.exit(1);
}

if (UPDATE) {
  console.log(`gate:file-size --update 通过：新增 ${additions.length} 条 baseline`);
} else {
  console.log(
    `gate:file-size 通过（扫描 ${scanned.size} 个文件，baseline ${baseline.size} 条）`,
  );
}
