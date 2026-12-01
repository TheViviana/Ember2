// gate:z-index —— 组件 CSS 禁止裸 z-index（PLAN.md §4.2）。
// 只允许 var(--z-*)、0、auto；命中其它值即失败，输出 文件:行。
// 用法：node scripts/gates/z-index.mjs [根目录]（默认当前目录，测试可注入 fixture 根）。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const BASE = process.argv[2] ?? '.';
const ROOT = join(BASE, 'src');
const ALLOWED = /^(?:var\(--z-[a-z0-9-]+\)|0|auto)$/;

/** calc() 内只允许引用 --z-*，避免用裸数字绕过层级令牌。 */
function isAllowed(value) {
  if (ALLOWED.test(value)) return true;
  return value.startsWith('calc(') && value.includes('var(--z-');
}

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
    else if (name.endsWith('.css')) yield path;
  }
}

const violations = [];
for (const file of walk(ROOT)) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    const match = /z-index\s*:\s*([^;}]+)/.exec(line);
    if (match === null) return;
    const value = match[1].trim();
    if (!isAllowed(value)) {
      violations.push(`${relative(BASE, file)}:${index + 1}  z-index: ${value}`);
    }
  });
}

if (violations.length > 0) {
  console.error(`gate:z-index 失败，${violations.length} 处裸值：`);
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}
console.log('gate:z-index 通过');