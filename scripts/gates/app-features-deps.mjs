// gate:app-features-deps —— app → features 公共出口与深引存量棘轮。
//
// public.ts（以及显式登记的 legacy public entry）可被 app 直接引用；其余目标
// 必须按「具体 app 文件 → 具体 feature 模块」登记。允许规则无匹配即过期并失败，
// 不支持目录 / feature 通配，也不提供自动放宽。strictScopes 中的 app 目录禁止
// 登记任何内部目标，用于 canvas/stores 的最终零深引约束。
//
// 用法：node scripts/gates/app-features-deps.mjs [根目录]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parse } from '@typescript-eslint/parser';

const BASE = resolve(process.argv[2] ?? '.');
const APP = 'src/app';
const FEATURES = 'src/features';
const ALLOWLIST = join(BASE, 'scripts/gates/app-features-deps-allowlist.json');
const CODE_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.mjs']);
const MODULE_EXTS = ['', '.ts', '.tsx', '.mts', '.cts', '.mjs', '.js', '.jsx'];

const problems = [];

function posix(path) {
  return path.split(sep).join('/');
}

function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return;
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
    else yield absolute;
  }
}

function isFile(absolute) {
  try {
    return statSync(absolute).isFile();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function normalizeSpecifier(spec, importer) {
  const clean = spec.split(/[?#]/, 1)[0];
  if (clean.startsWith('.')) {
    return posix(relative(BASE, resolve(dirname(join(BASE, importer)), clean)));
  }
  if (clean.startsWith('@/')) return `src/${clean.slice(2)}`;
  return null;
}

function resolveModule(normalized) {
  if (!normalized.startsWith(`${FEATURES}/`)) return null;
  const candidates = [];
  for (const extension of MODULE_EXTS) candidates.push(`${normalized}${extension}`);
  for (const extension of MODULE_EXTS.slice(1)) {
    candidates.push(`${normalized}/index${extension}`);
  }
  for (const candidate of candidates) {
    if (isFile(join(BASE, ...candidate.split('/')))) return candidate;
  }
  return { unresolved: normalized };
}

function collectSpecifiers(node, specs) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectSpecifiers(item, specs);
    return;
  }
  switch (node.type) {
    case 'ImportDeclaration':
    case 'ExportAllDeclaration':
    case 'ExportNamedDeclaration': {
      if (node.source?.type === 'Literal' && typeof node.source.value === 'string') {
        specs.push({ spec: node.source.value, line: node.loc?.start.line ?? 0 });
      }
      break;
    }
    case 'ImportExpression': {
      if (node.source?.type === 'Literal' && typeof node.source.value === 'string') {
        specs.push({ spec: node.source.value, line: node.loc?.start.line ?? 0 });
      }
      break;
    }
    case 'CallExpression': {
      if (node.callee?.type === 'Identifier' && node.callee.name === 'require') {
        const first = node.arguments?.[0];
        if (first?.type === 'Literal' && typeof first.value === 'string') {
          specs.push({ spec: first.value, line: node.loc?.start.line ?? 0 });
        }
      }
      break;
    }
    default:
      break;
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    collectSpecifiers(node[key], specs);
  }
}

const appFiles = new Set();
const featureFiles = new Set();
const edges = [];
let appReferences = 0;

try {
  for (const absolute of walk(join(BASE, FEATURES))) {
    featureFiles.add(posix(relative(BASE, absolute)));
  }
} catch (error) {
  problems.push(`${FEATURES}/ 扫描失败：${error.message}`);
}
if (featureFiles.size === 0) {
  problems.push('未扫描到任何 features 文件——依赖图不能按空目录放行（fail-closed）');
}

let appSourceFiles = [];
try {
  appSourceFiles = [...walk(join(BASE, APP))];
} catch (error) {
  problems.push(`${APP}/ 扫描失败：${error.message}`);
}
for (const absolute of appSourceFiles) {
  const rel = posix(relative(BASE, absolute));
  if (!CODE_EXTS.has(rel.slice(rel.lastIndexOf('.')))) continue;
  appFiles.add(rel);
  let source;
  try {
    source = readFileSync(absolute, 'utf8');
  } catch (error) {
    problems.push(`${rel}: 读取失败（${error.code ?? String(error)}）`);
    continue;
  }
  let ast;
  try {
    ast = parse(source, {
      filePath: absolute,
      ecmaFeatures: { jsx: true },
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowReturnOutsideFunction: true,
      allowImportExportEverywhere: true,
      loc: true,
    });
  } catch (error) {
    problems.push(`${rel}: 解析失败（fail-closed）：${error.message}`);
    continue;
  }
  const specs = [];
  collectSpecifiers(ast, specs);
  for (const { spec, line } of specs) {
    const normalized = normalizeSpecifier(spec, rel);
    if (normalized === null || !normalized.startsWith(`${FEATURES}/`)) continue;
    const resolved = resolveModule(normalized);
    if (resolved === null) continue;
    if (typeof resolved === 'object') {
      problems.push(`${rel}:${line}: 无法解析 feature 模块 '${spec}'（${resolved.unresolved}）`);
      continue;
    }
    appReferences += 1;
    edges.push({ from: rel, target: resolved, line });
  }
}
if (appFiles.size === 0) {
  problems.push('未扫描到任何 app 源文件——依赖图不能按空目录放行（fail-closed）');
}

let config = null;
try {
  config = JSON.parse(readFileSync(ALLOWLIST, 'utf8'));
} catch (error) {
  problems.push(`允许表不可读或损坏（${error.message}）——fail-closed`);
}

const rules = new Map();
const publicEntries = new Set([`${FEATURES}/backup/index.ts`]);
const strictScopes = [];

function validExactPath(value, prefix) {
  return (
    typeof value === 'string' &&
    value.startsWith(prefix) &&
    !value.includes('*') &&
    !value.includes('..') &&
    !value.startsWith('/') &&
    !value.includes('\\')
  );
}

if (config !== null) {
  if (!Array.isArray(config.groups)) {
    problems.push('允许表缺少 groups 数组');
  } else {
    const seenFrom = new Set();
    const seenRule = new Set();
    for (const [groupIndex, group] of config.groups.entries()) {
      if (group === null || typeof group !== 'object' || Array.isArray(group)) {
        problems.push(`groups[${groupIndex}] 必须是对象`);
        continue;
      }
      const from = group.from;
      if (!validExactPath(from, `${APP}/`)) {
        problems.push(`groups[${groupIndex}].from 非法：${JSON.stringify(from)}（必须是具体 app 文件）`);
      } else if (!appFiles.has(from)) {
        problems.push(`${from}: 允许规则的来源文件不存在或不是 app 代码（改名/删除须同步允许表）`);
      }
      if (seenFrom.has(from)) problems.push(`允许规则重复的 from：${from}`);
      seenFrom.add(from);
      if (typeof group.reason !== 'string' || group.reason.trim() === '') {
        problems.push(`${from ?? `groups[${groupIndex}]`} 缺少非空 reason`);
      }
      if (!Array.isArray(group.targets) || group.targets.length === 0) {
        problems.push(`${from ?? `groups[${groupIndex}]`} 的 targets 必须是非空数组`);
        continue;
      }
      for (const target of group.targets) {
        if (!validExactPath(target, `${FEATURES}/`)) {
          problems.push(`${from}: 非法 target ${JSON.stringify(target)}（必须是具体 feature 文件，不支持通配）`);
          continue;
        }
        if (!featureFiles.has(target)) {
          problems.push(`${from}: target '${target}' 不存在（拼写错误、省略扩展名或文件已删除）`);
          continue;
        }
        if (target === `${FEATURES}/${target.split('/')[2]}/public.ts` || publicEntries.has(target)) {
          problems.push(`${from}: '${target}' 是公共出口，无需登记为存量深引`);
          continue;
        }
        const key = `${from}|${target}`;
        if (seenRule.has(key)) problems.push(`允许规则重复：${from} → ${target}`);
        seenRule.add(key);
        rules.set(key, { from, target });
      }
    }
  }

  if (!Array.isArray(config.publicEntries)) {
    problems.push('允许表缺少 publicEntries 数组（无额外出口时可为空数组）');
  } else {
    for (const entry of config.publicEntries) {
      if (!validExactPath(entry, `${FEATURES}/`)) {
        problems.push(`publicEntries 非法：${JSON.stringify(entry)}`);
      } else if (!featureFiles.has(entry)) {
        problems.push(`public entry 不存在：${entry}`);
      } else {
        publicEntries.add(entry);
      }
    }
  }

  if (!Array.isArray(config.strictScopes)) {
    problems.push('允许表缺少 strictScopes 数组（尚未启用时可为空数组）');
  } else {
    const seenScopes = new Set();
    for (const scope of config.strictScopes) {
      if (
        typeof scope !== 'string' ||
        !scope.startsWith(`${APP}/`) ||
        !scope.endsWith('/') ||
        scope.includes('*') ||
        scope.includes('..')
      ) {
        problems.push(`strictScope 非法：${JSON.stringify(scope)}（应为 src/app 下的具体目录前缀）`);
        continue;
      }
      if (seenScopes.has(scope)) problems.push(`strictScope 重复：${scope}`);
      seenScopes.add(scope);
      strictScopes.push(scope);
    }
  }
}

function isPublic(target) {
  const parts = target.split('/');
  return target === `${FEATURES}/${parts[2]}/public.ts` || publicEntries.has(target);
}

function isStrict(from) {
  return strictScopes.some((scope) => from.startsWith(scope));
}

const usedRules = new Set();
const unmatched = new Map();
for (const edge of edges) {
  if (isPublic(edge.target)) continue;
  const key = `${edge.from}|${edge.target}`;
  if (isStrict(edge.from)) {
    problems.push(
      `${edge.from}:${edge.line}: strict scope '${strictScopes.find((scope) => edge.from.startsWith(scope))}' 禁止深引 '${edge.target}'；请改用 features/*/public.ts`,
    );
    continue;
  }
  if (rules.has(key)) {
    usedRules.add(key);
    continue;
  }
  if (!unmatched.has(key)) unmatched.set(key, []);
  unmatched.get(key).push(edge);
}

for (const [key, locations] of [...unmatched.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  const [from, target] = key.split('|');
  const first = locations[0];
  const more = locations.length > 1 ? `（${locations.length} 条引用）` : '';
  problems.push(`未登记深引 ${from}:${first.line} → ${target}${more}`);
}

for (const [key, rule] of [...rules.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  if (!usedRules.has(key)) problems.push(`过期允许规则：${rule.from} → ${rule.target}；当前已无匹配引用，请删除`);
}

for (const scope of strictScopes) {
  for (const rule of rules.values()) {
    if (rule.from.startsWith(scope)) {
      problems.push(`strict scope '${scope}' 不允许存量深引规则：${rule.from} → ${rule.target}`);
    }
  }
}

if (problems.length > 0) {
  console.error(`gate:app-features-deps 失败（${problems.length} 个问题）：`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(
  `gate:app-features-deps 通过（扫描 ${appFiles.size} 个 app 文件，feature 引用 ${appReferences} 条，冻结规则 ${rules.size} 条，strict scopes ${strictScopes.length} 个）`,
);
