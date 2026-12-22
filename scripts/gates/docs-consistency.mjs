// gate:docs-consistency —— 文档-代码一致性门禁（见 AGENTS.md 交付标准 / docs/doc-code-map.md §1）。
// 校验三类事实，任一项失败即退出码 1：
// 1) 版本号三处一致：package.json / src-tauri/Cargo.toml / src-tauri/tauri.conf.json；
// 2) 当前版本在 CHANGELOG.md 有非空条目（标题形如 `## [x.y.z]`，与 Keep a Changelog 一致）；
// 3) 入口文档齐全，且 README.md / AGENTS.md / PRODUCT.md / CHANGELOG.md 与 docs/**/*.md 中的
//    相对链接目标存在（跳过外部 URL、纯页内锚点、围栏代码块与行内代码）。
// 用法：node scripts/gates/docs-consistency.mjs [根目录]（默认当前目录，测试可注入 fixture 根）。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const BASE = process.argv[2] ?? '.';
const ROOT_DOCS = ['README.md', 'AGENTS.md', 'PRODUCT.md', 'CHANGELOG.md'];
const REQUIRED_DOCS = [
  'README.md',
  'AGENTS.md',
  'CHANGELOG.md',
  'docs/contract.md',
  'docs/roadmap.md',
  'docs/doc-code-map.md',
];
const LINK_SKIP = /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i;

const violations = [];

/** 诊断信息里的路径一律用 POSIX 分隔符：Windows 下 relative() 会给反斜杠，
 * 与 README/测试里的 `docs/xxx.md` 写法不一致（2026-12-22 修 windows-latest 红）。 */
function relPath(path) {
  return relative(BASE, path).split(sep).join('/');
}

function fail(message) {
  violations.push(message);
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    fail(`无法读取 ${relPath(path)}：${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function readJson(path) {
  const text = readText(path);
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch (err) {
    fail(`${relPath(path)} 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

function cargoPackageVersion(tomlText) {
  let section = '';
  for (const raw of tomlText.split('\n')) {
    const line = raw.trim();
    const head = /^\[([^\]]+)\]$/.exec(line);
    if (head !== null) {
      section = head[1].trim();
      continue;
    }
    if (section !== 'package') continue;
    const value = /^version\s*=\s*"([^"]+)"/.exec(line);
    if (value !== null) return value[1];
  }
  return '';
}

// ---- 1. 版本三处一致 ----
const packageJson = readJson(join(BASE, 'package.json'));
const tauriConf = readJson(join(BASE, 'src-tauri', 'tauri.conf.json'));
const cargoToml = readText(join(BASE, 'src-tauri', 'Cargo.toml'));
const packageVersion = packageJson !== undefined && typeof packageJson.version === 'string' ? packageJson.version : '';
const tauriVersion = tauriConf !== undefined && typeof tauriConf.version === 'string' ? tauriConf.version : '';
const cargoVersion = cargoToml === null ? '' : cargoPackageVersion(cargoToml);

if (packageVersion === '') fail('package.json 缺少 version 字段');
if (tauriVersion === '') fail('src-tauri/tauri.conf.json 缺少 version 字段');
if (cargoVersion === '') fail('src-tauri/Cargo.toml 的 [package] 缺少 version');
const versions = [
  ['package.json', packageVersion],
  ['src-tauri/tauri.conf.json', tauriVersion],
  ['src-tauri/Cargo.toml', cargoVersion],
].filter(([, value]) => value !== '');
const distinct = new Set(versions.map(([, value]) => value));
if (versions.length > 0 && distinct.size > 1) {
  fail(`版本号不一致：${versions.map(([name, value]) => `${name}=${value}`).join('，')}`);
}

// ---- 2. 当前版本在 CHANGELOG.md 有非空条目 ----
const changelogPath = join(BASE, 'CHANGELOG.md');
if (!existsSync(changelogPath)) {
  fail('缺少 CHANGELOG.md');
} else if (packageVersion !== '') {
  const lines = (readText(changelogPath) ?? '').split('\n');
  const heading = new RegExp(`^##\\s+\\[${packageVersion.replace(/\./g, '\\.')}\\](?:\\s|$)`);
  const start = lines.findIndex((line) => heading.test(line.trim()));
  if (start === -1) {
    fail(`CHANGELOG.md 缺少当前版本 [${packageVersion}] 的条目（应有 \`## [${packageVersion}] - YYYY-MM-DD\`）`);
  } else {
    const body = [];
    for (let i = start + 1; i < lines.length; i += 1) {
      if (/^##\s+\[/.test(lines[i].trim()) || /^##\s/.test(lines[i].trim())) break;
      body.push(lines[i]);
    }
    if (body.every((line) => line.trim() === '')) {
      fail(`CHANGELOG.md 的 [${packageVersion}] 条目为空，请补写变更内容`);
    }
  }
}

// ---- 3. 入口文档齐全 + 相对链接可解析 ----
for (const doc of REQUIRED_DOCS) {
  if (!existsSync(join(BASE, doc))) fail(`缺少入口/治理文档：${doc}`);
}

function collectMarkdown(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (err) {
    fail(`无法读取目录 ${relPath(dir)}：${err instanceof Error ? err.message : String(err)}`);
    return out;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name === '.git') continue;
    const path = join(dir, name);
    let stat;
    try {
      stat = statSync(path);
    } catch (err) {
      fail(`无法读取 ${relPath(path)}：${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (stat.isDirectory()) collectMarkdown(path, out);
    else if (name.endsWith('.md')) out.push(path);
  }
  return out;
}

const markdownFiles = [];
for (const doc of ROOT_DOCS) {
  const path = join(BASE, doc);
  if (existsSync(path)) markdownFiles.push(path);
}
const docsDir = join(BASE, 'docs');
if (existsSync(docsDir)) collectMarkdown(docsDir, markdownFiles);

function blankOut(text, pattern) {
  return text.replace(pattern, (match) => match.replace(/[^\n]/g, ' '));
}

let linkCount = 0;
for (const file of markdownFiles) {
  const raw = readText(file);
  if (raw === null) continue;
  const fencedBlank = blankOut(raw, /```[\s\S]*?```|~~~[\s\S]*?~~~/g);
  const lines = fencedBlank.split('\n');
  lines.forEach((line, index) => {
    const cleaned = line.replace(/`+[^`]*`+/g, '');
    const linkPattern = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let match;
    while ((match = linkPattern.exec(cleaned)) !== null) {
      const target = match[1].trim();
      if (target === '' || LINK_SKIP.test(target)) continue;
      let decoded = target;
      try {
        decoded = decodeURIComponent(target);
      } catch {
        // 非法编码按原文处理，交给存在性检查报错
      }
      const clean = decoded.split('#')[0].split('?')[0];
      if (clean === '') continue;
      linkCount += 1;
      const resolved = resolve(dirname(file), clean);
      if (!existsSync(resolved)) {
        fail(`${relPath(file)}:${index + 1} 相对链接目标不存在：${target}`);
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`gate:docs-consistency 失败，${violations.length} 处：`);
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}
console.log(`gate:docs-consistency 通过（版本 ${packageVersion}，扫描 Markdown ${markdownFiles.length} 个，相对链接 ${linkCount} 条）`);