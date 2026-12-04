// gate:rust-module-deps —— Rust 跨顶层模块依赖门禁。
//
// 只检查 src-tauri/src 的顶层域之间，不限制同域内部模块。允许表采用
// 「域级方向 + 关键路径窄化」：target 不含 :: 时仍按路径前缀匹配该域，
// 含 :: 时只放行对应模块 / 类型及其子路径。未登记边和过期规则均失败。
// 用法：node scripts/gates/rust-module-deps.mjs [根目录]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--update')) {
  console.error('gate:rust-module-deps 不支持 --update；新增依赖必须人工审查并修改允许表。');
  process.exit(1);
}
const BASE = resolve(args.find((arg) => !arg.startsWith('-')) ?? '.');
const SRC = join(BASE, 'src-tauri', 'src');
const ALLOWLIST = join(BASE, 'scripts', 'gates', 'rust-module-deps-allowlist.json');
const ROOT = 'crate-root';

const problems = [];

function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') {
      problems.push('src-tauri/src 不存在——Rust 依赖树未被扫描（fail-closed）');
      return;
    }
    throw error;
  }
  for (const name of entries) {
    const absolute = join(dir, name);
    let stat;
    try {
      stat = statSync(absolute);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (stat.isDirectory()) yield* walk(absolute);
    else if (name.endsWith('.rs')) yield absolute;
  }
}

function lineStartsOf(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= offset) low = mid + 1;
    else high = mid - 1;
  }
  return Math.max(1, low);
}

// 轻量 Rust 词法层：只保留标识符、标点和字符串 token 的位置，注释与字符串
// 内容不进入路径提取。它不是完整 parser；无法配对的结构由调用方 fail-closed。
function tokenize(source) {
  const tokens = [];
  const starts = lineStartsOf(source);
  const push = (text, start) => tokens.push({ text, start, line: lineAt(starts, start) });
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < source.length && depth > 0) {
        if (source[j] === '/' && source[j + 1] === '*') {
          depth += 1;
          j += 2;
        } else if (source[j] === '*' && source[j + 1] === '/') {
          depth -= 1;
          j += 2;
        } else j += 1;
      }
      if (depth !== 0) throw new Error('块注释未闭合');
      i = j;
      continue;
    }
    // raw string：r"..." / r#"..."#，以及 br / cr 前缀。
    const rawStart = ((ch === 'b' || ch === 'c') && source[i + 1] === 'r') ? i + 1 : i;
    if (source[rawStart] === 'r') {
      let j = rawStart + 1;
      let hashes = 0;
      while (source[j] === '#') {
        hashes += 1;
        j += 1;
      }
      if (source[j] === '"') {
        const terminator = `"${'#'.repeat(hashes)}`;
        const end = source.indexOf(terminator, j + 1);
        if (end === -1) throw new Error('raw string 未闭合');
        i = end + terminator.length;
        continue;
      }
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < source.length) {
        if (source[j] === '\\') j += 2;
        else if (source[j] === '"') {
          j += 1;
          break;
        } else j += 1;
      }
      if (j > source.length || source[j - 1] !== '"') throw new Error('字符串未闭合');
      push(source.slice(i, j), i);
      i = j;
      continue;
    }
    if (ch === "'") {
      // 字符字面量（含转义）整体跳过；生命周期只跳过引号，保留后面的标识符。
      if (source[i + 1] === '\\') {
        const end = source.indexOf("'", i + 2);
        if (end !== -1) {
          i = end + 1;
          continue;
        }
      } else if (source[i + 2] === "'") {
        i += 3;
        continue;
      }
      push("'", i);
      i += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < source.length && /[A-Za-z0-9_]/.test(source[j])) j += 1;
      push(source.slice(i, j), i);
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < source.length && /[A-Za-z0-9_.]/.test(source[j])) j += 1;
      i = j;
      continue;
    }
    if (ch === ':' && source[i + 1] === ':') {
      push('::', i);
      i += 2;
      continue;
    }
    push(ch, i);
    i += 1;
  }
  return tokens;
}

function isIdent(text) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text);
}

function naturalDepth(rel) {
  if (rel === 'lib.rs' || rel === 'main.rs') return 0;
  const parts = rel.split('/');
  // foo/mod.rs 的模块路径是 foo（depth 1）；foo/bar.rs 是 foo::bar（depth 2）。
  return parts.at(-1) === 'mod.rs' ? parts.length - 1 : parts.length;
}

function sourceDomain(rel) {
  if (rel === 'lib.rs' || rel === 'main.rs') return ROOT;
  const parts = rel.split('/');
  return parts.length === 1 ? parts[0].replace(/\.rs$/, '') : parts[0];
}

function matchingBracket(tokens, openIndex, open = '[', close = ']') {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i += 1) {
    if (tokens[i].text === open) depth += 1;
    else if (tokens[i].text === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function markCommandRegistrations(tokens) {
  const skipped = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].text !== 'generate_handler!' && tokens[i].text !== 'generate_handler') continue;
    let open = i + 1;
    if (tokens[i].text === 'generate_handler') {
      if (tokens[open]?.text !== '!') continue;
      open += 1;
    }
    if (tokens[open]?.text !== '[') continue;
    const end = matchingBracket(tokens, open);
    if (end === -1) throw new Error('generate_handler! 参数列表未闭合');
    for (let j = open; j <= end; j += 1) skipped.add(j);
    i = end;
  }
  return skipped;
}

// 每个 token 所在的内联 mod 层数。普通 fn/impl/mod 以外的 brace 不增加模块深度。
function inlineModuleDepths(tokens) {
  const depths = new Array(tokens.length).fill(0);
  const braces = [];
  let active = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    depths[i] = active;
    if (tokens[i].text === '{') {
      const isModule = i >= 2 && tokens[i - 1].text !== '::' && tokens[i - 2].text === 'mod';
      braces.push(isModule);
      if (isModule) active += 1;
    } else if (tokens[i].text === '}') {
      const isModule = braces.pop();
      if (isModule) active -= 1;
    }
  }
  if (braces.length !== 0) throw new Error('花括号未闭合，无法判定 mod 深度');
  return depths;
}

function isPubUse(tokens, useIndex) {
  let i = useIndex - 1;
  if (tokens[i]?.text === 'pub') return true;
  if (tokens[i]?.text !== ')') return false;
  let depth = 0;
  for (; i >= 0; i -= 1) {
    if (tokens[i].text === ')') depth += 1;
    else if (tokens[i].text === '(') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return i > 0 && tokens[i - 1]?.text === 'pub';
}

function parseUseTree(tokens, end, start) {
  const leaves = [];

  function parseOne(index, prefix) {
    let i = index;
    const path = [...prefix];
    while (i < end) {
      const text = tokens[i].text;
      if (text === 'as' || text === '*' || text === '{' || text === '}' || text === ',' || text === ';') break;
      if (text === '::') {
        i += 1;
        continue;
      }
      if (!isIdent(text)) break;
      path.push(text);
      i += 1;
    }

    if (tokens[i]?.text === '{') {
      i += 1;
      if (tokens[i]?.text === '}') {
        i += 1;
        return i;
      }
      while (i < end) {
        i = parseOne(i, path);
        if (tokens[i]?.text === ',') {
          i += 1;
          if (tokens[i]?.text === '}') break;
          continue;
        }
        if (tokens[i]?.text === '}') break;
        throw new Error(`use 分组在 ${tokens[i]?.line ?? '?'} 行附近无法解析`);
      }
      if (tokens[i]?.text !== '}') throw new Error('use 分组缺少 }');
      i += 1;
      return i;
    }

    let wildcard = false;
    if (tokens[i]?.text === '*') {
      wildcard = true;
      path.push('*');
      i += 1;
    }
    let alias = null;
    if (tokens[i]?.text === 'as') {
      i += 1;
      if (!isIdent(tokens[i]?.text ?? '')) throw new Error('use as 缺少别名');
      alias = tokens[i].text;
      i += 1;
    }
    if (path.length === 0) throw new Error('use 树缺少路径');
    const lastRaw = path.at(-1);
    leaves.push({
      path,
      alias,
      wildcard,
      selfLeaf: lastRaw === 'self',
      line: tokens[start].line,
      tokenIndex: start,
    });
    return i;
  }

  const finalIndex = parseOne(start, []);
  if (tokens[finalIndex]?.text !== ';') throw new Error('use 语句缺少分号或存在无法解析的后缀');
  return leaves;
}

function collectPathOverrides(tokens, rel, natural, depths) {
  const overrides = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].text !== 'mod' || !isIdent(tokens[i + 1]?.text ?? '') || tokens[i + 2]?.text !== ';') continue;
    if (tokens[i - 1]?.text !== ']') continue;
    const end = i - 1;
    let depth = 0;
    let open = -1;
    for (let j = end; j >= 0; j -= 1) {
      if (tokens[j].text === ']') depth += 1;
      else if (tokens[j].text === '[') {
        depth -= 1;
        if (depth === 0) {
          open = j;
          break;
        }
      }
    }
    if (open < 0) continue;
    let pathValue = null;
    for (let j = open; j < end; j += 1) {
      if (tokens[j].text === 'path' && tokens[j + 1]?.text === '=') {
        const raw = tokens[j + 2]?.text;
        if (raw?.startsWith('"')) {
          try {
            pathValue = JSON.parse(raw);
          } catch {
            pathValue = raw.slice(1, -1);
          }
        }
      }
    }
    if (pathValue === null) continue;
    overrides.push({
      path: resolve(sourceRoot, dirname(rel), pathValue).split(sep).join('/'),
      depth: natural + depths[i] + 1,
    });
  }
  return overrides;
}

const files = [];
const sourceRoot = resolve(SRC);
let discovered;
try {
  discovered = [...walk(SRC)];
} catch (error) {
  problems.push(`src-tauri/src 扫描失败：${error.message}`);
  discovered = [];
}

for (const absolute of discovered) {
  const rel = relative(BASE, absolute).split(sep).join('/');
  if (!rel.startsWith('src-tauri/src/')) continue;
  const sourceRel = rel.slice('src-tauri/src/'.length);
  // src/bin 是独立可执行目标；集成测试、examples 也不参与 lib 内部依赖图。
  if (sourceRel.startsWith('bin/')) continue;
  let source;
  try {
    source = readFileSync(absolute, 'utf8');
  } catch (error) {
    problems.push(`${rel}: 读取失败（${error.code ?? String(error)}）`);
    continue;
  }
  try {
    const tokens = tokenize(source);
    const natural = naturalDepth(sourceRel);
    const depths = inlineModuleDepths(tokens);
    const overrides = collectPathOverrides(tokens, sourceRel, natural, depths);
    files.push({ absolute, rel, sourceRel, tokens, natural, depths, overrides });
  } catch (error) {
    problems.push(`${rel}: 词法 / 模块结构解析失败（${error.message}）——fail-closed`);
  }
}

const overrideByFile = new Map();
for (const file of files) {
  for (const override of file.overrides) {
    const normalized = relative(sourceRoot, resolve(sourceRoot, override.path)).split(sep).join('/');
    overrideByFile.set(normalized, override.depth);
  }
}

const knownDomains = new Set();
for (const file of files) {
  const domain = sourceDomain(file.sourceRel);
  if (domain !== ROOT) knownDomains.add(domain);
}
if (files.length === 0) problems.push('未扫描到任何 Rust 源文件——不能按空依赖图放行');

const occurrences = [];

function normalizePath(raw, file, tokenIndex) {
  const first = raw[0];
  const moduleDepth = (overrideByFile.get(file.sourceRel) ?? file.natural) + file.depths[tokenIndex];
  let rest;
  if (first === 'crate') {
    rest = raw.slice(1);
    if (rest.length === 0) throw new Error('crate 根导入无法确定目标域');
  } else if (first === 'super') {
    let count = 0;
    while (raw[count] === 'super') count += 1;
    if (count > moduleDepth) {
      throw new Error(`super 层数 ${count} 超过当前模块深度 ${moduleDepth}`);
    }
    if (count < moduleDepth) return null; // 仍在当前顶层域内，不可能形成跨域边。
    rest = raw.slice(count);
    if (rest.includes('*')) {
      throw new Error('super 通配导入到达 crate 根，无法确定目标域');
    }
    if (rest.length === 0) {
      if (count === moduleDepth) throw new Error('super 到达 crate 根，无法确定后续目标域');
      return null;
    }
  } else if (first === 'self') {
    return null;
  } else if (knownDomains.has(first)) {
    // 已由本文件的 crate/super 顶层域 use 别名还原为完整目标。
    rest = raw;
  } else {
    return null;
  }
  // use tree 的 self 只是回到当前前缀，不是额外模块段。
  rest = rest.filter((segment) => segment !== 'self');
  if (rest.length === 0) return null;
  if (rest[0] === '*') throw new Error('通配导入无法确定目标域');
  return rest.join('::');
}

function parsePathAt(tokens, start, limit) {
  const raw = [];
  let i = start;
  let expectSegment = true;
  while (i < limit) {
    const text = tokens[i].text;
    if (expectSegment) {
      if (text === '::') {
        i += 1;
        continue;
      }
      if (!(isIdent(text) || text === '*')) break;
      raw.push(text);
      expectSegment = false;
      i += 1;
    } else if (text === '::') {
      raw.push('::');
      expectSegment = true;
      i += 1;
    } else break;
  }
  if (expectSegment && raw.length > 0 && raw.at(-1) === '::') {
    // 路径末尾的 :: 只可能是分组 / turbofish 前缀；保留已读到的前缀即可。
    raw.pop();
  }
  const segments = raw.filter((part) => part !== '::');
  return { segments, end: i };
}

for (const file of files) {
  const { tokens } = file;
  let handlers;
  try {
    handlers = markCommandRegistrations(tokens);
  } catch (error) {
    problems.push(`${file.rel}: ${error.message}`);
    continue;
  }
  const inUse = new Set();
  const rootAliases = new Map();

  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].text !== 'use') continue;
    let semicolon = i + 1;
    while (semicolon < tokens.length && tokens[semicolon].text !== ';') semicolon += 1;
    if (semicolon >= tokens.length) {
      problems.push(`${file.rel}:${tokens[i].line}: use 语句未闭合`);
      continue;
    }
    for (let j = i; j <= semicolon; j += 1) inUse.add(j);
    try {
      const leaves = parseUseTree(tokens, semicolon, i + 1);
      const pub = isPubUse(tokens, i);
      for (const leaf of leaves) {
        if (leaf.path[0] !== 'crate' && leaf.path[0] !== 'super') continue;
        const normalized = normalizePath(leaf.path, file, leaf.tokenIndex);
        if (normalized === null) continue;
        const alias = leaf.alias ?? (leaf.selfLeaf ? leaf.path[1] : leaf.path.at(-1));
        const isDomainAlias = knownDomains.has(normalized);
        if (isDomainAlias && isIdent(alias)) {
          const previous = rootAliases.get(alias);
          if (previous !== undefined && previous !== normalized) {
            problems.push(`${file.rel}:${leaf.line}: 顶层域别名 ${alias} 在同一文件指向 ${previous} 与 ${normalized}，无法可靠还原调用`);
          }
          rootAliases.set(alias, normalized);
        }
        // 私有 `use crate::vault;` 只是建立本地别名；真正依赖由后续 vault::... 使用点记录。
        if (!pub && isDomainAlias) continue;
        occurrences.push({ from: sourceDomain(file.sourceRel), target: normalized, file: file.rel, line: leaf.line });
      }
    } catch (error) {
      problems.push(`${file.rel}:${tokens[i].line}: ${error.message}`);
    }
    i = semicolon;
  }

  for (let i = 0; i < tokens.length; i += 1) {
    if (inUse.has(i) || handlers.has(i)) continue;
    const text = tokens[i].text;
    let start = -1;
    if (text === 'crate' || text === 'super') start = i;
    else if (tokens[i + 1]?.text === '::' && tokens[i - 1]?.text !== '::') {
      if (sourceDomain(file.sourceRel) === ROOT && knownDomains.has(text)) start = i;
      else if (rootAliases.has(text)) start = i;
    }
    if (start < 0) continue;
    const { segments, end } = parsePathAt(tokens, i, tokens.length);
    if (segments.length < 2) continue;
    let canonicalSegments = segments;
    if (text !== 'crate' && text !== 'super' && rootAliases.has(text)) {
      canonicalSegments = [rootAliases.get(text), ...segments.slice(1)];
    }
    try {
      const normalized = normalizePath(canonicalSegments, file, i);
      if (normalized !== null) {
        occurrences.push({ from: sourceDomain(file.sourceRel), target: normalized, file: file.rel, line: tokens[i].line });
      }
    } catch (error) {
      problems.push(`${file.rel}:${tokens[i].line}: ${error.message}`);
    }
    i = Math.max(i, end - 1);
  }
}

let allow = null;
try {
  allow = JSON.parse(readFileSync(ALLOWLIST, 'utf8'));
} catch (error) {
  problems.push(`允许表不可读或损坏（${error.message}）——fail-closed`);
}

const rules = [];
const ruleKeys = new Set();
if (allow !== null) {
  if (!Array.isArray(allow.groups)) {
    problems.push('允许表缺少 groups 数组');
  } else {
    if (allow.groups.length === 0) problems.push('允许表 groups 为空——没有任何已审查规则，不能按空表放行');
    for (const [groupIndex, group] of allow.groups.entries()) {
      if (group === null || typeof group !== 'object' || Array.isArray(group)) {
        problems.push(`groups[${groupIndex}] 必须是对象`);
        continue;
      }
      const from = group.from;
      if (typeof from !== 'string' || (from !== ROOT && !knownDomains.has(from))) {
        problems.push(`groups[${groupIndex}].from 非法或不是当前顶层域：${JSON.stringify(from)}`);
      }
      if (typeof group.reason !== 'string' || group.reason.trim().length === 0) {
        problems.push(`${from ?? `groups[${groupIndex}]`} 缺少非空 reason`);
      }
      if (!Array.isArray(group.targets) || group.targets.length === 0) {
        problems.push(`${from ?? `groups[${groupIndex}]`} 的 targets 必须是非空数组`);
        continue;
      }
      for (const target of group.targets) {
        if (typeof target !== 'string' || !target.split('::').every(isIdent)) {
          problems.push(`${from}: 非法 target ${JSON.stringify(target)}（应为 crate 内路径，不含 crate:: 前缀或通配符）`);
          continue;
        }
        if (!knownDomains.has(target.split('::')[0])) {
          problems.push(`${from}: target '${target}' 的顶层域不存在（拼写错误或已删除模块）`);
        }
        const key = `${from}|${target}`;
        if (ruleKeys.has(key)) problems.push(`允许规则重复：${from} → ${target}`);
        ruleKeys.add(key);
        rules.push({ from, target, reason: group.reason });
      }
    }
  }
}

function targetMatches(actual, allowed) {
  return actual === allowed || actual.startsWith(`${allowed}::`);
}

const relevant = occurrences.filter((edge) => {
  const top = edge.target.split('::')[0];
  return top !== edge.from;
});
const usedRules = new Set();
const unmatched = new Map();
for (const edge of relevant) {
  const matches = rules.filter((rule) => rule.from === edge.from && targetMatches(edge.target, rule.target));
  if (matches.length === 0) {
    const key = `${edge.from}|${edge.target}`;
    if (!unmatched.has(key)) unmatched.set(key, []);
    unmatched.get(key).push(edge);
  } else {
    for (const rule of matches) usedRules.add(`${rule.from}|${rule.target}`);
  }
}

for (const [key, edges] of [...unmatched.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  const [from, target] = key.split('|');
  const locations = edges
    .slice(0, 3)
    .map((edge) => `${edge.file}:${edge.line}`)
    .join(', ');
  const more = edges.length > 3 ? ` 等 ${edges.length} 处` : `（${edges.length} 处）`;
  problems.push(`未登记跨域依赖 ${from} → ${target}：${locations}${more}`);
}
for (const rule of rules) {
  const key = `${rule.from}|${rule.target}`;
  if (!usedRules.has(key)) {
    problems.push(`过期允许规则 ${rule.from} → ${rule.target}：当前无匹配依赖；请删除该条或恢复真实引用`);
  }
}

if (problems.length > 0) {
  console.error(`gate:rust-module-deps 失败（${problems.length} 个问题）：`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(
  `gate:rust-module-deps 通过（扫描 ${files.length} 个 Rust 文件，跨域引用 ${relevant.length} 处，允许规则 ${rules.length} 条）`,
);
