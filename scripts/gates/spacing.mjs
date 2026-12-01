// gate:spacing —— 组件 CSS 间距只允许阶梯令牌（PLAN.md §4.1）。
// 允许：0 / 1px / auto / 百分比 / var(--space-*) / 含 var() 的 calc()；
// 其余裸值先记入 spacing-baseline.json 作为存量，默认只对“新增违规”报错。
// 用法：
//   node scripts/gates/spacing.mjs            # 对比 baseline，只报新增
//   node scripts/gates/spacing.mjs --update   # 重建 baseline
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const args = process.argv.slice(2);
const UPDATE = args.includes('--update');
const BASE = args.find((arg) => !arg.startsWith('--')) ?? '.';
const ROOT = join(BASE, 'src');
const BASELINE = join(BASE, 'scripts', 'gates', 'spacing-baseline.json');
const DECLARATION =
  /^(margin|padding|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?\s*:\s*([^;{}]+);/;

function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return;
    throw err;
  }
  for (const name of entries) {
    const path = join(dir, name);
    let stat;
    try {
      stat = statSync(path);
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err;
      continue;
    }
    if (stat.isDirectory()) yield* walk(path);
    else if (name.endsWith('.module.css')) yield path;
  }
}

/** 拆出顶层空白分隔的 token（calc(...) 内的空格不拆）。 */
function tokens(value) {
  const out = [];
  let depth = 0;
  let current = '';
  for (const char of value.trim()) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      if (current !== '') out.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current !== '') out.push(current);
  return out;
}

function isAllowed(token) {
  if (token === '0' || token === '1px' || token === 'auto') return true;
  if (token.endsWith('%')) return true;
  if (/^var\(--space-[a-z0-9-]+\)$/.test(token)) return true;
  if (token.startsWith('calc(') && token.includes('var(')) return true;
  if (token.startsWith('var(--space-')) return true;
  return false;
}

function collect() {
  /** @type {Map<string, string[]>} */
  const result = new Map();
  for (const file of walk(ROOT)) {
    const key = relative(BASE, file).split('\\').join('/');
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const line of lines) {
      const match = DECLARATION.exec(line.trim());
      if (match === null) continue;
      const value = match[2].trim();
      if (tokens(value).every(isAllowed)) continue;
      const declaration = `${match[1]}: ${value};`;
      const list = result.get(key) ?? [];
      list.push(declaration);
      result.set(key, list);
    }
  }
  return result;
}

const current = collect();
const currentCounts = new Map();
for (const [file, list] of current) currentCounts.set(file, [...list].sort());

if (UPDATE) {
  const files = {};
  for (const [file, list] of [...currentCounts].sort(([a], [b]) => a.localeCompare(b))) {
    files[file] = list;
  }
  writeFileSync(BASELINE, `${JSON.stringify({ files }, null, 2)}\n`);
  const total = [...current.values()].reduce((sum, list) => sum + list.length, 0);
  console.log(`gate:spacing baseline 已更新：${total} 处存量`);
  process.exit(0);
}

let baseline = { files: {} };
try {
  baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
} catch (err) {
  if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err;
}

const violations = [];
for (const [file, list] of currentCounts) {
  const allowed = new Map();
  for (const declaration of baseline.files[file] ?? []) {
    allowed.set(declaration, (allowed.get(declaration) ?? 0) + 1);
  }
  for (const declaration of list) {
    const remaining = allowed.get(declaration) ?? 0;
    if (remaining > 0) allowed.set(declaration, remaining - 1);
    else violations.push(`${file}  ${declaration}`);
  }
}

if (violations.length > 0) {
  console.error(`gate:spacing 失败，${violations.length} 处新增裸间距：`);
  for (const violation of violations) console.error(`  ${violation}`);
  console.error('  改用 var(--space-*)；确属特殊几何时写注释并运行 --update 记录存量。');
  process.exit(1);
}
console.log('gate:spacing 通过');