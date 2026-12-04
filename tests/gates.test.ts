import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 注意：本文件会被 gate:bans 扫描（不在自排除名单）。
// 夹具中的禁用模式字面量一律用字符串拼接构造，保证本文件自身永不命中禁用模式。
const BANNED_LINE = `const a: an${'y'} = 1; // ${'TO'}${'DO'} 修`;
const PATTERN_ANY = new RegExp(': an' + 'y');
const PATTERN_TODO = new RegExp('TO' + 'DO');

const GATES = fileURLToPath(new URL('../scripts/gates/', import.meta.url));

function makeFixture(): string {
  return mkdtempSync(join(tmpdir(), 'ember-gate-'));
}

type GateName =
  | 'bans.mjs'
  | 'layers.mjs'
  | 'app-features-deps.mjs'
  | 'mutable-exports.mjs'
  | 'cycles.mjs'
  | 'ipc-chokepoint.mjs'
  | 'command-registry.mjs'
  | 'rust-module-deps.mjs';

function runGate(script: GateName, root: string): SpawnSyncReturns<string> {
  return spawnSync('node', [join(GATES, script), root], { encoding: 'utf8' });
}

// 夹具：写入文件树 + 白名单后跑门禁，返回已捕获的结果（断言前清理）。
function runFixture(
  gate: GateName,
  files: Record<string, string>,
  allowlistName: string,
  allowlist: unknown,
): SpawnSyncReturns<string> {
  const root = makeFixture();
  try {
    writeFixturePackageJson(root);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(root, dirname(path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    mkdirSync(join(root, 'scripts', 'gates'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'gates', allowlistName), JSON.stringify(allowlist));
    return runGate(gate, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}


// 六轮修复：layers 从 package.json imports 动态读取别名，fixture 根须带同名 imports
function writeFixturePackageJson(root: string): void {
  // 七轮修复：夹具从权威源（仓库根 package.json）复制 imports，不再手写副本（会与 *.ts 映射漂移）
  const real = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as {
    imports: Record<string, string>;
  };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ imports: real.imports }));
}

void test('gate:bans：干净 fixture 通过', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'ok.ts'), 'const answer = 42;\n');
    const r = runGate('bans.mjs', root);
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:bans：命中禁用模式必须失败', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'bad.ts'), `${BANNED_LINE}\n`);
    const r = runGate('bans.mjs', root);
    assert.equal(r.status, 1);
    assert.match(r.stderr, PATTERN_ANY);
    assert.match(r.stderr, PATTERN_TODO);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:bans：根不可读（chmod 000 目录）必须失败而不是静默跳过', {
  // Windows 没有 POSIX 权限位，chmod 000 不会让目录不可读；该用例只在 POSIX 上有意义。
  skip: process.platform === 'win32' ? 'Windows 无 POSIX 权限位' : false,
}, () => {
  const root = makeFixture();
  const locked = join(root, 'packages');
  try {
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, 'bad.ts'), `${BANNED_LINE}\n`);
    chmodSync(locked, 0o000); // 目录不可读：readdirSync 抛 EACCES，这棵树没查就是没查
    const r = runGate('bans.mjs', root);
    assert.equal(r.status, 1, '不可读的树必须显式失败');
    assert.match(r.stderr, /未被扫描/);
  } finally {
    chmodSync(locked, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：首轮六类漏检写法全部命中', () => {
  const root = makeFixture();
  try {
    writeFixturePackageJson(root);
    mkdirSync(join(root, 'src', 'features'), { recursive: true });
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    mkdirSync(join(root, 'src', 'app'), { recursive: true });
    mkdirSync(join(root, 'src', 'data'), { recursive: true });
    mkdirSync(join(root, 'packages', 'p1', 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'features', 'a.ts'), "import { x } from '../app/boot';\n");
    writeFileSync(join(root, 'src', 'features', 'b.ts'), "export { y } from '../app/boot';\n");
    writeFileSync(join(root, 'src', 'core', 'c.ts'), "const m = await import('react');\n");
    writeFileSync(join(root, 'src', 'app', 'd.ts'), "import { invoke } from '@tauri-apps/api/core';\n");
    writeFileSync(join(root, 'packages', 'p1', 'src', 'index.ts'), "import { z } from '#doc-model';\n");
    writeFileSync(join(root, 'src', 'data', 'ok.ts'), "import { invoke } from '@tauri-apps/api/core';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /features 禁引 src\/app/);
    assert.match(r.stderr, /react/);
    assert.match(r.stderr, /@tauri-apps\/api\/core/);
    assert.match(r.stderr, /跨包引用/);
    const okLines = r.stderr.split('\n').filter((l) => l.includes('data/ok.ts'));
    assert.equal(okLines.length, 0, 'data 层 @tauri-apps 不应误报');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：二轮修复——前缀误报与重复报告不再出现', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'app'), { recursive: true });
    mkdirSync(join(root, 'src', 'data'), { recursive: true });
    // 'reactflow' 不是 react（前缀匹配误报回归）
    writeFileSync(join(root, 'src', 'app', 'rf.ts'), "import { flow } from 'reactflow';\n");
    // 'react-dom/client' 在 data 层只应报一次（react 与 react-dom 各匹配一次的重复报告回归）
    writeFileSync(join(root, 'src', 'data', 'dom.ts'), "import { createRoot } from 'react-dom/client';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    const domLines = r.stderr.split('\n').filter((l) => l.includes('data/dom.ts'));
    assert.equal(domLines.length, 1, `react-dom/client 应恰好报一次，实际 ${domLines.length}`);
    const rfLines = r.stderr.split('\n').filter((l) => l.includes('reactflow'));
    assert.equal(rfLines.length, 0, 'reactflow 不得被判为 react');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：二轮修复——四类漏检写法全部命中', () => {
  const root = makeFixture();
  try {
    writeFixturePackageJson(root);
    mkdirSync(join(root, 'src', 'features'), { recursive: true });
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    // 1. require() 形式：core → zustand
    writeFileSync(join(root, 'src', 'core', 'r.ts'), "const z = require('zustand');\n");
    // 2. 带选项的动态 import：features → app
    writeFileSync(join(root, 'src', 'features', 'd.ts'), "const m = import('../app/boot', { with: { type: 'json' } });\n");
    // 3. '@/ 别名：core → app
    writeFileSync(join(root, 'src', 'core', 'a.ts'), "import { x } from '@/app/boot';\n");
    // 4. features 越层直引 packages（须经 core）
    writeFileSync(join(root, 'src', 'features', 'p.ts'), "import { y } from '#doc-model';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /zustand/);
    assert.match(r.stderr, /features 禁引 src\/app/);
    assert.match(r.stderr, /@\/app\/boot/);
    assert.match(r.stderr, /越层直引 packages/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：注释与普通字符串里的 import 字样永不误报（三轮修复回归）', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    mkdirSync(join(root, 'src', 'features'), { recursive: true });
    // 以下三份文件在 core/features 层，若按文本扫描必然误报——分词后必须全部通过
    writeFileSync(join(root, 'src', 'core', 'comment.ts'), "// import { x } from 'react'\n");
    writeFileSync(join(root, 'src', 'core', 'block.ts'), "/* import('react') — 文档示例 */\n");
    writeFileSync(join(root, 'src', 'features', 'str.ts'), "const doc = \"import { y } from 'react'\";\n");
    // 同文件同引用被重叠规则命中时只报一次
    writeFileSync(join(root, 'src', 'core', 'alias.ts'), "import { x } from '@/app/boot';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    const lines = r.stderr.split('\n').filter((l) => l.includes('src/'));
    assert.equal(lines.length, 1, `只应报 alias.ts 一条，实际 ${lines.length}：\n${r.stderr}`);
    assert.match(r.stderr, /@\/app\/boot/);
    assert.ok(!r.stderr.includes('comment.ts'), '行注释不得误报');
    assert.ok(!r.stderr.includes('block.ts'), '块注释不得误报');
    assert.ok(!r.stderr.includes('str.ts'), '字符串内容不得误报');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：四轮修复——三种真实引用不再漏检（先红后绿的失败用例）', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    // 1. 模板串插值内的动态 import（真引用，此前被模板串吞掉）
    writeFileSync(join(root, 'src', 'core', 'tpl.ts'), "const m = `pre ${await import('zustand')} post`;\n");
    // 2. 模板串插值内的 require（真引用，此前同被吞掉）
    writeFileSync(join(root, 'src', 'core', 'tpl-req.ts'), "const z = `${require('zustand')}`;\n");
    // 3. `}` 后跟 `/`（除法）——此前整段被当正则吞掉，其后的真 import 漏检
    writeFileSync(
      join(root, 'src', 'core', 'div.ts'),
      "const x = {} / 2;\nimport { q } from 'zustand';\n",
    );
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, `三种真引用必须全部命中，实际：\n${r.stdout}`);
    const hit = (name: string): number => r.stderr.split('\n').filter((l) => l.includes(name)).length;
    assert.equal(hit('tpl.ts'), 1, '模板串插值 import 必须命中');
    assert.equal(hit('tpl-req.ts'), 1, '模板串插值 require 必须命中');
    assert.equal(hit('div.ts'), 1, '除法后的真 import 必须命中');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：合规 fixture 通过（features/data 层合规引用）', () => {
  const root = makeFixture();
  try {
    writeFixturePackageJson(root);
    mkdirSync(join(root, 'src', 'features'), { recursive: true });
    mkdirSync(join(root, 'src', 'data'), { recursive: true });
    writeFileSync(join(root, 'src', 'features', 'ok.ts'), "import { x } from '../core/store';\n");
    writeFileSync(join(root, 'src', 'data', 'ok.ts'), "import { invoke } from '@tauri-apps/api/core';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /通过/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:bans：五轮补漏——TS 宽松逃逸形态 / Rust 属性宏 / 根级配置文件', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'bad.ts'), `const m: Record<string, an${'y'}> = {}; @ts-${'nocheck'}\n`);
    writeFileSync(join(root, 'src', 'lib.rs'), `#![al${'low'}(dead_code)]\n#[ex${'pect'}(dead_code)]\n`);
    // 根级单文件此前从不被扫描（B4）
    writeFileSync(join(root, 'vite.config.ts'), `const x: an${'y'}[] = [];\n`);
    const r = runGate('bans.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /Record<string, an/, '宽松类型注解形态必须命中');
    assert.match(r.stderr, /nocheck/, 'TS 文件级检查抑制必须命中');
    assert.match(r.stderr, /crate 级/, 'Rust 内层属性宏必须命中');
    assert.match(r.stderr, /vite\.config\.ts/, '根级单文件必须被扫描');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：五轮补漏——data 反向依赖 / data 引 zustand / windows 包禁引', () => {
  const root = makeFixture();
  try {
    writeFixturePackageJson(root);
    mkdirSync(join(root, 'src', 'data'), { recursive: true });
    mkdirSync(join(root, 'src', 'windows'), { recursive: true });
    writeFileSync(join(root, 'src', 'data', 'up.ts'), "import { x } from '../features/store';\n");
    writeFileSync(join(root, 'src', 'data', 'z.ts'), "import { create } from 'zustand';\n");
    writeFileSync(join(root, 'src', 'windows', 'p.ts'), "import { y } from '#doc-model';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /data 禁引 src\/features/);
    assert.match(r.stderr, /zustand/);
    const winLines = r.stderr.split('\n').filter((l) => l.includes('windows/p.ts'));
    assert.equal(winLines.length, 1, 'windows 直引 packages 应恰好一条');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：六轮修复——未登记 # 别名必须 fail-closed（防新增包静默绕过）', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'features'), { recursive: true });
    writeFileSync(join(root, 'src', 'features', 'bypass.ts'), "import { x } from '#ai-format/foo';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, `未登记别名必须报违规，实际：\n${r.stdout}`);
    assert.match(r.stderr, /未登记/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：六轮修复——.mjs/.mts/.cts 也在扫描口径内', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'data'), { recursive: true });
    writeFileSync(join(root, 'src', 'data', 'probe.mts'), "import { x } from '../features/store';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, `非 .ts 扩展名也必须被扫描，实际：\n${r.stdout}`);
    assert.match(r.stderr, /data 禁引 src\/features/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:bans：六轮修复——crate 级内层 expect 属性也必须命中', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src-tauri', 'src'), { recursive: true });
    writeFileSync(join(root, 'src-tauri', 'src', 'lib.rs'), `#!${'[ex'}pect(dead_code)]\nfn f() {}\n`);
    const r = runGate('bans.mjs', root);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /expect/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('css-root-tokens：七轮修复——@layer 下探 / 组合选择器 / 字符串花括号', async () => {
  const { definedTokensInRootScope } = await import('../scripts/gates/css-root-tokens.mjs');
  const layer = definedTokensInRootScope('@layer tokens { :root { --in-layer: 1px; } }');
  assert.ok(layer.has('--in-layer'), '@layer 是透明容器，内部 :root 是全局定义');
  const combo = definedTokensInRootScope(':root, [data-theme=light] { --combo: 2px; }');
  assert.ok(!combo.has('--combo'), '组合选择器是条件定义，不得计入全局');
  const exact = definedTokensInRootScope(':root { --global-ok: 3px; }');
  assert.ok(exact.has('--global-ok'), '纯 :root 正常收集');
  const strBrace = definedTokensInRootScope(':root { --a: 1px; content: "}"; --b: 2px; }');
  assert.ok(strBrace.has('--a') && strBrace.has('--b'), `字符串中的花括号不得打断配对：${[...strBrace].join(', ')}`);
});

void test('gate:bans：七轮修复——.mts/.cts 也在禁用模式扫描口径内', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.mts'), `const x: an${'y'} = 1;\n`);
    writeFileSync(join(root, 'src', 'b.cts'), `const y: an${'y'} = 1;\n`);
    const r = runGate('bans.mjs', root);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /a\.mts/);
    assert.match(r.stderr, /b\.cts/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('css-root-tokens：@media 内的条件 :root 定义不算全局（六轮修复回归）', async () => {
  const { definedTokensInRootScope } = await import('../scripts/gates/css-root-tokens.mjs');
  const css = [
    ':root { --a: 1px; }',
    '@media (prefers-reduced-transparency: reduce) { :root { --b: 2px; --c: 3px; } }',
    ':root { --d: var(--a); }',
  ].join('\n');
  const defined = definedTokensInRootScope(css);
  assert.ok(defined.has('--a') && defined.has('--d'), `顶层定义必须命中：${[...defined].join(", ")}`);
  assert.ok(!defined.has('--b') && !defined.has('--c'), `@media 内条件定义不得计入全局：${[...defined].join(", ")}`);
  assert.equal(defined.size, 2);
});

void test('css-root-tokens：八轮修复——块内字符串与嵌套规则不得充当 token 定义', async () => {
  const { definedTokensInRootScope } = await import('../scripts/gates/css-root-tokens.mjs');
  // 1. 字符串内容里的 token 形态（A1 复活路径：UI token 点名断言会被它假绿）
  const str = definedTokensInRootScope(':root { content: "--hitzone-min: 44px"; }');
  assert.ok(!str.has('--hitzone-min'), `字符串里的 token 形态不得算定义：${[...str].join(", ")}`);
  // 2. CSS Nesting 嵌套条件规则（与「组合选择器」同类问题）
  const nested = definedTokensInRootScope(':root { &[data-theme=light] { --nested: 1px; } }');
  assert.ok(!nested.has('--nested'), `嵌套条件规则不得算全局定义：${[...nested].join(", ")}`);
  // 3. url() 内字符串
  const url = definedTokensInRootScope(':root { --a: 1px; background: url("--fake: 1"); }');
  assert.ok(url.has('--a') && !url.has('--fake'), `url 字符串不得算定义：${[...url].join(", ")}`);
});

void test('css-root-tokens：九轮修复——无引号 url() 内容不得充当 token 定义', async () => {
  const { definedTokensInRootScope } = await import('../scripts/gates/css-root-tokens.mjs');
  const url = definedTokensInRootScope(':root { --a: 1px; background-image: url(--missing:scheme); }');
  assert.ok(url.has('--a'), `正常声明必须收集：${[...url].join(', ')}`);
  assert.ok(!url.has('--missing'), `无引号 url() 内容不得算定义：${[...url].join(', ')}`);
});

void test('gate:mutable-exports：export let/var/可变容器拦截，freeze/函数/纯常量放行', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    writeFileSync(join(root, 'src', 'core', 'bad.ts'), "export let counter = 0;\nexport const m = new Map();\nexport const arr = [];\n");
    writeFileSync(join(root, 'src', 'core', 'ok.ts'), "export const N = 1;\nexport const FROZEN = Object.freeze({ a: 1 });\nexport const fn = () => N;\nexport function helper(): number { return N; }\n");
    writeFileSync(join(root, 'src', 'core', 'parse.ts'), "export const = ;\n");
    const r = runGate('mutable-exports.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    const lines = (name: string): number => r.stderr.split('\n').filter((l) => l.includes(name)).length;
    assert.equal(lines('bad.ts'), 3, 'let/Map/数组三处必须全报');
    assert.equal(lines('ok.ts'), 0, '冻结/函数/纯常量不得误报');
    assert.match(r.stderr, /解析失败/, '坏语法必须 fail-closed');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：A1 补齐——canvas/windows/editor 引 zustand 必须命中（D12）', () => {
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'canvas'), { recursive: true });
    mkdirSync(join(root, 'src', 'windows'), { recursive: true });
    writeFileSync(join(root, 'src', 'canvas', 'z.ts'), "import { create } from 'zustand';\n");
    writeFileSync(join(root, 'src', 'windows', 'z.ts'), "import { create } from 'zustand';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    const lines = (name: string): number => r.stderr.split('\n').filter((l) => l.includes(name)).length;
    assert.equal(lines('canvas/z.ts'), 1);
    assert.equal(lines('windows/z.ts'), 1);
    assert.match(r.stderr, /D12/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:layers：A3 补齐——@ember/* 包名直引形式与 #别名 同语义', () => {
  const root = makeFixture();
  try {
    writeFixturePackageJson(root);
    mkdirSync(join(root, 'src', 'features'), { recursive: true });
    writeFileSync(join(root, 'src', 'features', 'e.ts'), "import { x } from '@ember/doc-model';\n");
    const r = runGate('layers.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /越层直引 packages/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('css-root-tokens：A4/A5 补齐——@supports/@container 条件块与 :root 伪类变体', async () => {
  const { definedTokensInRootScope } = await import('../scripts/gates/css-root-tokens.mjs');
  const supports = definedTokensInRootScope('@supports (backdrop-filter: blur(1px)) { :root { --cond: 1px; } } :root { --ok: 2px; }');
  assert.ok(supports.has('--ok') && !supports.has('--cond'), `@supports 条件定义不得计入全局：${[...supports].join(', ')}`);
  const container = definedTokensInRootScope('@container (width > 10px) { :root { --c: 1px; } }');
  assert.ok(!container.has('--c'), '@container 条件定义不得计入全局');
  const layer = definedTokensInRootScope('@layer tokens { :root { --l: 1px; } }');
  assert.ok(layer.has('--l'), '@layer 透明容器继续下探（七轮回归）');
  const pseudo = definedTokensInRootScope(':root:has(input) { --pseudo: 1px; }');
  assert.ok(!pseudo.has('--pseudo'), ':root 伪类变体按 fail-closed 处理（漏收由未定义测试兜底）');
});

void test('gate:cycles：干净 fixture 通过', () => {
  const r = runFixture(
    'cycles.mjs',
    { 'src/a.ts': "import './b.ts';\n", 'src/b.ts': 'export const b = 1;\n' },
    'cycles-allowlist.json',
    { ceiling: 0, cycles: [] },
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
});

void test('gate:cycles：注入新环必红', () => {
  const r = runFixture(
    'cycles.mjs',
    { 'src/a.ts': "import './b.ts';\n", 'src/b.ts': "import './a.ts';\n" },
    'cycles-allowlist.json',
    { ceiling: 0, cycles: [] },
  );
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /新增环/);
});

void test('gate:cycles：白名单扩容必红（登记不存在的环）', () => {
  const r = runFixture(
    'cycles.mjs',
    { 'src/a.ts': "import './b.ts';\n", 'src/b.ts': "import './a.ts';\n" },
    'cycles-allowlist.json',
    { ceiling: 2, cycles: [['src/a.ts', 'src/b.ts'], ['src/x.ts', 'src/y.ts']] },
  );
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /白名单过期/);
});

void test('gate:ipc-chokepoint：干净 fixture 通过（src/data 不在口径内）', () => {
  const r = runFixture(
    'ipc-chokepoint.mjs',
    {
      'src/app/a.ts': "void ipcClient.invoke('vault_read');\n",
      'src/data/port.ts': "void ipcClient.invoke('vault_write');\n",
    },
    'ipc-allowlist.json',
    { ceiling: 1, sites: [{ file: 'src/app/a.ts', callee: 'invoke', command: 'vault_read', ordinal: 1 }] },
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
});

void test('gate:ipc-chokepoint：白名单外调用必红（含跨行写法）', () => {
  const r = runFixture(
    'ipc-chokepoint.mjs',
    { 'src/app/m.ts': "void ipcClient\n  .invoke('vault_write');\n" },
    'ipc-allowlist.json',
    { ceiling: 0, sites: [] },
  );
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /vault_write/);
});

void test('gate:ipc-chokepoint：白名单扩容必红（登记不存在的调用点）', () => {
  const r = runFixture(
    'ipc-chokepoint.mjs',
    { 'src/app/a.ts': "void ipcClient.invoke('vault_read');\n" },
    'ipc-allowlist.json',
    {
      ceiling: 2,
      sites: [
        { file: 'src/app/a.ts', callee: 'invoke', command: 'vault_read', ordinal: 1 },
        { file: 'src/app/ghost.ts', callee: 'invoke', command: 'vault_read', ordinal: 1 },
      ],
    },
  );
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /白名单过期/);
});

void test('gate:ipc-chokepoint：AST 计数——注释/字符串里的字样不算，真实与跨行调用算', () => {
  const source = [
    "// 文档示例：ipcClient.invoke('vault_write') 不应计数",
    "/* ipcClient.chatStream('x') 也不应计数 */",
    "const s = \"ipcClient.invoke('vault_remove')\";",
    "void ipcClient.invoke('vault_read');",
    "void ipcClient\n  .invoke('vault_stat');",
    '',
  ].join('\n');
  const r = runFixture(
    'ipc-chokepoint.mjs',
    { 'src/app/a.ts': source },
    'ipc-allowlist.json',
    {
      ceiling: 2,
      sites: [
        { file: 'src/app/a.ts', callee: 'invoke', command: 'vault_read', ordinal: 1 },
        { file: 'src/app/a.ts', callee: 'invoke', command: 'vault_stat', ordinal: 1 },
      ],
    },
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /调用点 2 处/);
});

void test('gate:ipc-chokepoint：AST 计数——注释里的字样不计入，白名单按真实调用数核对', () => {
  // 若把注释里的 ipcClient.invoke 误算成第 2 个 vault_read，ceiling/sites=1 会因「未登记」变红；
  // AST 口径下注释不算，仅 1 处真实调用，应通过。
  const r = runFixture(
    'ipc-chokepoint.mjs',
    { 'src/app/b.ts': "// ipcClient.invoke('vault_read')\nvoid ipcClient.invoke('vault_read');\n" },
    'ipc-allowlist.json',
    {
      ceiling: 1,
      sites: [{ file: 'src/app/b.ts', callee: 'invoke', command: 'vault_read', ordinal: 1 }],
    },
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /调用点 1 处/);
});

// 夹具：按给定数量构造「命令实现文件 + lib.rs 注册表 + TS 命令映射」，不依赖真实仓库。
function runRegistryFixture(
  implemented: number,
  registered: number,
  mapped: readonly string[] = Array.from({ length: registered }, (_, i) => `c${i}`),
): SpawnSyncReturns<string> {
  const root = makeFixture();
  try {
    const src = join(root, 'src-tauri', 'src');
    mkdirSync(src, { recursive: true });
    const commands = Array.from(
      { length: implemented },
      (_, i) => `#[tauri::command]\npub fn c${i}() {}\n`,
    ).join('');
    writeFileSync(join(src, 'commands.rs'), commands);
    const entries = Array.from(
      { length: registered },
      (_, i) => `        crate::commands::c${i},`,
    ).join('\n');
    writeFileSync(
      join(src, 'lib.rs'),
      `pub fn run() {\n    tauri::Builder::default().invoke_handler(tauri::generate_handler![\n${entries}\n    ]);\n}\n`,
    );
    const data = join(root, 'src', 'data');
    mkdirSync(data, { recursive: true });
    const properties = mapped
      .map((name) => `  ${name}: { args: undefined; result: null };`)
      .join('\n');
    writeFileSync(
      join(data, 'ipc-client.ts'),
      `export interface IpcCommandMap {\n${properties}\n}\n`,
    );
    return runGate('command-registry.mjs', root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void test('gate:command-registry：漏注册（实现数 > 注册数）必红', () => {
  const r = runRegistryFixture(2, 1);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /命令实现 2 个/);
  assert.match(r.stderr, /注册 1 个/);
});

void test('gate:command-registry：多注册（注册数 > 实现数）必红', () => {
  const r = runRegistryFixture(1, 2);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /命令实现 1 个/);
  assert.match(r.stderr, /注册 2 个/);
});

void test('gate:command-registry：实现数与注册数一致时通过', () => {
  const r = runRegistryFixture(2, 2);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /通过/);
  assert.match(r.stdout, /名称一致/);
});

void test('gate:command-registry：数量相同但 TS 命令名错位必红', () => {
  const r = runRegistryFixture(2, 2, ['c0', 'ghost']);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /IpcCommandMap 缺少：c1/);
  assert.match(r.stderr, /IpcCommandMap 多余：ghost/);
});

interface RustRule {
  from: string;
  reason: string;
  targets: string[];
}

function rustAllowlist(groups: RustRule[]): { groups: RustRule[] } {
  return { groups };
}

function runRustDepsFixture(
  files: Record<string, string>,
  groups: RustRule[],
): SpawnSyncReturns<string> {
  return runFixture(
    'rust-module-deps.mjs',
    files,
    'rust-module-deps-allowlist.json',
    rustAllowlist(groups),
  );
}

const RUST_RULES = {
  recallIpc: { from: 'recall', reason: '现有 IPC 错误转换', targets: ['ipc'] },
  recallVaultScan: {
    from: 'recall',
    reason: '现有扫描耦合',
    targets: ['vault::scan', 'vault::VaultState'],
  },
  aiVaultPaths: { from: 'ai', reason: '复用应用支持目录', targets: ['vault::paths'] },
  rootAi: {
    from: 'crate-root',
    reason: '应用装配与窗口生命周期',
    targets: ['ai::client::AiTransport', 'ai::commands::ChatRegistry'],
  },
  rootRecall: {
    from: 'crate-root',
    reason: '只允许引擎状态',
    targets: ['recall::state::RecallState'],
  },
} satisfies Record<string, RustRule>;

void test('gate:rust-module-deps：同域、域级方向与已登记窄目标通过', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': 'pub fn run() {}\n',
      'src-tauri/src/vault/mod.rs': 'pub mod atomic;\npub mod scan;\n',
      'src-tauri/src/vault/atomic.rs': 'use crate::ipc::VaultResult;\npub fn write() {}\n',
      'src-tauri/src/vault/scan.rs': 'pub fn scan_meta() {}\n',
      'src-tauri/src/ipc/mod.rs': 'pub struct VaultError;\n',
      'src-tauri/src/recall/commands.rs': [
        'use crate::recall::pipeline;',
        'use crate::vault::scan;',
        'use crate::vault::VaultState;',
        'use crate::ipc::VaultError;',
        'fn f() { let _ = scan::scan_meta(); let _ = pipeline::build(); }',
      ].join('\n'),
      'src-tauri/src/recall/pipeline.rs': 'pub fn build() {}\n',
    },
    [RUST_RULES.recallIpc, RUST_RULES.recallVaultScan, {
      from: 'vault', reason: '复用 IPC 错误', targets: ['ipc'],
    }],
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /通过/);
});

void test('gate:rust-module-deps：未登记新方向与窄目标越权必红', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands.rs': [
        'use crate::ai::client::AiTransport;',
        'use crate::vault::VaultState;',
      ].join('\n'),
      'src-tauri/src/ai/client.rs': 'pub struct AiTransport;\n',
      'src-tauri/src/vault/mod.rs': 'pub struct VaultState;\n',
    },
    [RUST_RULES.recallVaultScan],
  );
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /未登记跨域依赖 recall → ai::client::AiTransport/);
  assert.doesNotMatch(r.stderr, /recall → vault::VaultState/);
});

void test('gate:rust-module-deps：ai 已有 vault::paths 不放行 VaultState，路径段不可前缀混淆', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/ai/keychain.rs': [
        'use crate::vault::paths;',
        'use crate::vault::VaultState;',
        'use crate::vault::scan_extra;',
        'fn f() { let _ = paths::app_support_dir(); }',
      ].join('\n'),
      'src-tauri/src/vault/mod.rs': 'pub mod paths;\npub mod scan_extra;\npub struct VaultState;\n',
      'src-tauri/src/vault/paths.rs': 'pub fn app_support_dir() {}\n',
      'src-tauri/src/vault/scan_extra.rs': 'pub fn bypass() {}\n',
    },
    [RUST_RULES.aiVaultPaths],
  );
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /ai → vault::VaultState/);
  assert.match(r.stderr, /ai → vault::scan_extra/);
  assert.doesNotMatch(r.stderr, /ai → vault::paths：/);
});

void test('gate:rust-module-deps：use 分组、表达式和 super 跨域路径均受检', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands.rs': [
        'use crate::vault::{atomic, paths};',
        'fn f() { let _ = crate::vault::scan::scan_meta(); let _ = atomic::hex_sha256(); }',
      ].join('\n'),
      'src-tauri/src/recall/pipeline.rs': 'fn g() { let _ = super::super::vault::paths::app_support_dir(); }\n',
      'src-tauri/src/vault/mod.rs': 'pub mod atomic;\npub mod paths;\npub mod scan;\n',
      'src-tauri/src/vault/atomic.rs': 'pub fn hex_sha256() {}\n',
      'src-tauri/src/vault/paths.rs': 'pub fn app_support_dir() {}\n',
      'src-tauri/src/vault/scan.rs': 'pub fn scan_meta() {}\n',
    },
    [{ from: 'recall', reason: '只允许扫描', targets: ['vault::scan'] }],
  );
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /recall → vault::atomic/);
  assert.match(r.stderr, /recall → vault::paths/);
});

void test('gate:rust-module-deps：宏内命令注册不产生普通依赖，宏外 ChatRegistry/AiTransport 仍受检', () => {
  const files = {
    'src-tauri/src/lib.rs': [
      'fn run() {',
      '  tauri::generate_handler![',
      '    ai::commands::ai_chat_stream,',
      '    vault::commands::vault_read,',
      '    recall::commands::recall_search',
      '  ];',
      '  let _ = ai::client::AiTransport::new();',
      '  let _ = ai::commands::ChatRegistry::new();',
      '}',
    ].join('\n'),
    'src-tauri/src/ai/mod.rs': 'pub mod client;\npub mod commands;\n',
    'src-tauri/src/ai/client.rs': 'pub struct AiTransport;\nimpl AiTransport { pub fn new() -> Self { Self } }\n',
    'src-tauri/src/ai/commands.rs': 'pub struct ChatRegistry;\nimpl ChatRegistry { pub fn new() -> Self { Self } }\n',
    'src-tauri/src/vault/mod.rs': 'pub mod commands;\n',
    'src-tauri/src/vault/commands.rs': 'pub fn vault_read() {}\n',
    'src-tauri/src/recall/mod.rs': 'pub mod commands;\n',
    'src-tauri/src/recall/commands.rs': 'pub fn recall_search() {}\n',
  };
  const allowed = runRustDepsFixture(files, [RUST_RULES.rootAi]);
  assert.equal(allowed.status, 0, allowed.stderr + allowed.stdout);
  assert.doesNotMatch(allowed.stderr, /vault::commands/);
  assert.doesNotMatch(allowed.stderr, /recall::commands/);

  const blocked = runRustDepsFixture(files, []);
  assert.equal(blocked.status, 1, blocked.stderr + blocked.stdout);
  assert.match(blocked.stderr, /crate-root → ai::client::AiTransport/);
  assert.match(blocked.stderr, /crate-root → ai::commands::ChatRegistry/);
  assert.doesNotMatch(blocked.stderr, /crate-root → vault::commands/);
  assert.doesNotMatch(blocked.stderr, /crate-root → recall::commands/);
});

void test('gate:rust-module-deps：crate-root 不是自动放行域，recall 仅允许 RecallState', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': [
        'fn run() {',
        '  let _ = recall::state::RecallState::new();',
        '  let _ = recall::state::Job::default();',
        '}',
      ].join('\n'),
      'src-tauri/src/recall/mod.rs': 'pub mod state;\n',
      'src-tauri/src/recall/state.rs': [
        'pub struct RecallState;',
        'impl RecallState { pub fn new() -> Self { Self } }',
        'pub struct Job;',
      ].join('\n'),
    },
    [RUST_RULES.rootRecall],
  );
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /crate-root → recall::state::Job/);
  assert.doesNotMatch(r.stderr, /RecallState/);
});

void test('gate:rust-module-deps：私有 vault 别名按后续实际调用归一化', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands_tests.rs': [
        'use crate::vault;',
        'fn f() { let _ = vault::test_state(); }',
      ].join('\n'),
      'src-tauri/src/vault/mod.rs': 'pub fn test_state() {}\npub fn bootstrap() {}\n',
    },
    [{ from: 'recall', reason: '仅测试状态', targets: ['vault::test_state'] }],
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);

  const blocked = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands_tests.rs': [
        'use crate::vault;',
        'fn f() { let _ = vault::bootstrap(); }',
      ].join('\n'),
      'src-tauri/src/vault/mod.rs': 'pub fn test_state() {}\npub fn bootstrap() {}\n',
    },
    [{ from: 'recall', reason: '仅测试状态', targets: ['vault::test_state'] }],
  );
  assert.equal(blocked.status, 1, blocked.stderr + blocked.stdout);
  assert.match(blocked.stderr, /recall → vault::bootstrap/);
});

void test('gate:rust-module-deps：注释、字符串和原始字符串中的路径不误报', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands.rs': [
        '// use crate::ai::client::AiTransport;',
        '/* crate::vault::VaultState */',
        'const A: &str = "crate::ai::commands::ChatRegistry";',
        'const B: &str = r#"crate::vault::paths"#;',
        'use crate::ipc::VaultError;',
        'fn f() {}',
      ].join('\n'),
      'src-tauri/src/ipc/mod.rs': 'pub struct VaultError;\n',
    },
    [RUST_RULES.recallIpc],
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
});

void test('gate:rust-module-deps：过期规则、重复规则和损坏配置均失败', () => {
  const stale = runRustDepsFixture(
    { 'src-tauri/src/lib.rs': '', 'src-tauri/src/recall/commands.rs': 'fn f() {}\n' },
    [RUST_RULES.recallIpc],
  );
  assert.equal(stale.status, 1, stale.stderr + stale.stdout);
  assert.match(stale.stderr, /过期允许规则 recall → ipc/);

  const duplicate = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands.rs': 'use crate::ipc::VaultError;\n',
      'src-tauri/src/ipc/mod.rs': 'pub struct VaultError;\n',
    },
    [RUST_RULES.recallIpc, RUST_RULES.recallIpc],
  );
  assert.equal(duplicate.status, 1, duplicate.stderr + duplicate.stdout);
  assert.match(duplicate.stderr, /允许规则重复：recall → ipc/);

  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src-tauri', 'src'), { recursive: true });
    writeFileSync(join(root, 'src-tauri', 'src', 'lib.rs'), '');
    mkdirSync(join(root, 'scripts', 'gates'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'gates', 'rust-module-deps-allowlist.json'), '{ broken');
    const damaged = runGate('rust-module-deps.mjs', root);
    assert.equal(damaged.status, 1, damaged.stderr + damaged.stdout);
    assert.match(damaged.stderr, /允许表不可读或损坏/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('gate:rust-module-deps：#[path] 测试文件的 super 按真实模块深度解析', () => {
  const r = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands.rs': [
        '#[cfg(test)]',
        '#[path = "commands_tests.rs"]',
        'mod tests;',
      ].join('\n'),
      'src-tauri/src/recall/commands_tests.rs': [
        'fn f() { let _ = super::super::super::vault::paths::app_support_dir(); }',
      ].join('\n'),
      'src-tauri/src/vault/mod.rs': 'pub mod paths;\n',
      'src-tauri/src/vault/paths.rs': 'pub fn app_support_dir() {}\n',
    },
    [{ from: 'recall', reason: '仅路径工具', targets: ['vault::paths'] }],
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
});

void test('gate:rust-module-deps：空源码树、空规则表与缺失理由 fail-closed', () => {
  const empty = runRustDepsFixture({}, []);
  assert.equal(empty.status, 1, empty.stderr + empty.stdout);
  assert.match(empty.stderr, /未扫描到任何 Rust 源文件/);

  const noRules = runRustDepsFixture(
    { 'src-tauri/src/lib.rs': '', 'src-tauri/src/recall/commands.rs': 'fn f() {}\n' },
    [],
  );
  assert.equal(noRules.status, 1, noRules.stderr + noRules.stdout);
  assert.match(noRules.stderr, /groups 为空/);

  const noReason = runRustDepsFixture(
    {
      'src-tauri/src/lib.rs': '',
      'src-tauri/src/recall/commands.rs': 'use crate::ipc::VaultError;\n',
      'src-tauri/src/ipc/mod.rs': 'pub struct VaultError;\n',
    },
    [{ from: 'recall', reason: '   ', targets: ['ipc'] }],
  );
  assert.equal(noReason.status, 1, noReason.stderr + noReason.stdout);
  assert.match(noReason.stderr, /缺少非空 reason/);
});

void test('gate:rust-module-deps：Rust 源码树不可读必须失败而不是跳过', {
  skip: process.platform === 'win32' ? 'Windows 无 POSIX 目录权限位' : false,
}, () => {
  const root = makeFixture();
  const src = join(root, 'src-tauri', 'src');
  try {
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'lib.rs'), '');
    chmodSync(src, 0o000);
    const r = runGate('rust-module-deps.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /src-tauri\/src 扫描失败/);
  } finally {
    chmodSync(src, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- gate:app-features-deps ----

interface AppFeaturesRule {
  from: string;
  reason: string;
  targets: string[];
}

function appFeaturesAllowlist(groups: AppFeaturesRule[], extra?: Partial<Record<string, unknown>>): Record<string, unknown> {
  return { publicEntries: [], strictScopes: [], groups, ...extra };
}

function runAppFeaturesFixture(
  files: Record<string, string>,
  groups: AppFeaturesRule[],
  extra?: Partial<Record<string, unknown>>,
): SpawnSyncReturns<string> {
  return runFixture('app-features-deps.mjs', files, 'app-features-deps-allowlist.json', appFeaturesAllowlist(groups, extra));
}

// 一个最小的「合规」fixture：app 文件经 public.ts 使用 feature，另有一处内部深引被冻结。
const APP_FEATURES_FILES = {
  'src/app/App.tsx': "import { useSpatial } from '../features/spatial/public.ts';\n",
  'src/app/shell/Shell.tsx': "import { readRecord } from '../../features/media/reading-record.ts';\n",
  'src/features/spatial/public.ts': 'export const useSpatial = () => {};\n',
  'src/features/media/reading-record.ts': 'export const readRecord = () => {};\n',
};

const APP_FEATURES_RULES: AppFeaturesRule[] = [
  { from: 'src/app/shell/Shell.tsx', reason: '宿主冻结', targets: ['src/features/media/reading-record.ts'] },
];

void test('gate:app-features-deps：public 出口放行 + 已登记内部深引通过', () => {
  const r = runAppFeaturesFixture(APP_FEATURES_FILES, APP_FEATURES_RULES);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /通过/);
});

void test('gate:app-features-deps：未登记新边必红', () => {
  const r = runAppFeaturesFixture(
    {
      'src/app/App.tsx': "import { bad } from '../features/media/secret.ts';\n",
      'src/features/media/secret.ts': 'export const bad = 1;\n',
    },
    [],
  );
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /未登记深引 src\/app\/App\.tsx/);
  assert.match(r.stderr, /src\/features\/media\/secret\.ts/);
});

void test('gate:app-features-deps：同边新增符号不改变放行（边粒度）', () => {
  // 已登记 media/reading-record.ts 的边，再多 import 一个符号仍放行。
  const r = runAppFeaturesFixture(
    {
      'src/app/shell/Shell.tsx': "import { readRecord, readRecordMeta } from '../../features/media/reading-record.ts';\n",
      'src/features/media/reading-record.ts': 'export const readRecord = () => {};\nexport const readRecordMeta = () => {};\n',
    },
    APP_FEATURES_RULES,
  );
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /通过/);
});

void test('gate:app-features-deps：strictScope 内禁止深引，public 仍放行', () => {
  // canvas 在 strictScopes 内：内部深引必红，public 放行。
  const files = {
    'src/app/canvas/Canvas.tsx': [
      "import { draw } from '../../features/media/media-playback.ts';",
      "import { useSpatial } from '../../features/spatial/public.ts';",
    ].join('\n'),
    'src/features/media/media-playback.ts': 'export const draw = () => {};\n',
    'src/features/spatial/public.ts': 'export const useSpatial = () => {};\n',
  };
  const r = runAppFeaturesFixture(files, [], { strictScopes: ['src/app/canvas/'] });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /strict scope 'src\/app\/canvas\/' 禁止深引/);
  assert.match(r.stderr, /media-playback\.ts/);
  // public 引用不得作为深引被报错（只报 media-playback 这一处）
  assert.doesNotMatch(r.stderr, /spatial\/public\.ts/);
});

void test('gate:app-features-deps：strictScope 内不允许存量深引规则', () => {
  const files = {
    'src/app/canvas/Canvas.tsx': "import { draw } from '../../features/media/media-playback.ts';\n",
    'src/features/media/media-playback.ts': 'export const draw = () => {};\n',
  };
  const r = runAppFeaturesFixture(
    files,
    [{ from: 'src/app/canvas/Canvas.tsx', reason: '冻结', targets: ['src/features/media/media-playback.ts'] }],
    { strictScopes: ['src/app/canvas/'] },
  );
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /不允许存量深引规则/);
});

void test('gate:app-features-deps：动态 import / export / require 均受检', () => {
  const files = {
    'src/app/App.tsx': [
      "const m = await import('../features/media/secret-a.ts');",
      "export { x } from '../features/media/secret-b.ts';",
      "const y = require('../features/media/secret-c.ts');",
    ].join('\n'),
    'src/features/media/secret-a.ts': 'export const a = 1;\n',
    'src/features/media/secret-b.ts': 'export const x = 1;\n',
    'src/features/media/secret-c.ts': 'export const c = 1;\n',
  };
  const r = runAppFeaturesFixture(files, []);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /secret-a\.ts/);
  assert.match(r.stderr, /secret-b\.ts/);
  assert.match(r.stderr, /secret-c\.ts/);
});

void test('gate:app-features-deps：扩展名省略与 index.ts 规范化，同一模块不重复计边', () => {
  // 三种写法归一为同一真实文件，登记一次即放行。
  const files = {
    'src/app/App.tsx': [
      "import { a } from '../features/ai/model';",
      "import { b } from '../features/ai/model.ts';",
      "import { c } from '../features/ai/sub';",
    ].join('\n'),
    'src/features/ai/model.ts': 'export const a = 1;\nexport const b = 2;\n',
    'src/features/ai/sub/index.ts': 'export const c = 3;\n',
  };
  const r = runAppFeaturesFixture(files, [
    { from: 'src/app/App.tsx', reason: '冻结', targets: ['src/features/ai/model.ts', 'src/features/ai/sub/index.ts'] },
  ]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /通过/);
});

void test('gate:app-features-deps：过期规则、重复规则与损坏配置均失败', () => {
  // 过期规则：登记了真实存在的内部 target，但当前无任何引用。
  const stale = runAppFeaturesFixture(
    {
      'src/app/App.tsx': "import { a } from '../features/ai/public.ts';\n",
      'src/features/ai/public.ts': 'export const a = 1;\n',
      'src/features/media/reading-record.ts': 'export const readRecord = () => {};\n',
    },
    [{ from: 'src/app/App.tsx', reason: '过期', targets: ['src/features/media/reading-record.ts'] }],
  );
  assert.equal(stale.status, 1, stale.stderr + stale.stdout);
  assert.match(stale.stderr, /过期允许规则/);
  assert.match(stale.stderr, /reading-record\.ts/);

  // 重复规则：同 from 出现两次。
  const shellRule = APP_FEATURES_RULES[0];
  assert.ok(shellRule, '夹具规则存在');
  const duplicate = runAppFeaturesFixture(
    APP_FEATURES_FILES,
    [shellRule, shellRule],
  );
  assert.equal(duplicate.status, 1, duplicate.stderr + duplicate.stdout);
  assert.match(duplicate.stderr, /重复的 from/);

  // 损坏配置。
  const root = makeFixture();
  try {
    mkdirSync(join(root, 'src', 'app'), { recursive: true });
    writeFileSync(join(root, 'src', 'app', 'App.tsx'), 'export const a = 1;\n');
    mkdirSync(join(root, 'scripts', 'gates'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'gates', 'app-features-deps-allowlist.json'), '{ broken');
    const damaged = runGate('app-features-deps.mjs', root);
    assert.equal(damaged.status, 1, damaged.stderr + damaged.stdout);
    assert.match(damaged.stderr, /允许表不可读或损坏/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // 只有 public 引用时，空 groups 是合法终态，不应为了凑规则而失败。
  const empty = runAppFeaturesFixture(
    {
      'src/app/App.tsx': "import { a } from '../features/ai/public.ts';\n",
      'src/features/ai/public.ts': 'export const a = 1;\n',
    },
    [],
  );
  assert.equal(empty.status, 0, empty.stderr + empty.stdout);
});

void test('gate:app-features-deps：public.ts 与 backup/index.ts 是公共出口，无需登记', () => {
  const files = {
    'src/app/App.tsx': [
      "import { a } from '../features/ai/public.ts';",
      "import { backup } from '../features/backup/index.ts';",
    ].join('\n'),
    'src/features/ai/public.ts': 'export const a = 1;\n',
    'src/features/backup/index.ts': 'export const backup = () => {};\n',
  };
  const r = runAppFeaturesFixture(files, []);
  assert.equal(r.status, 0, r.stderr + r.stdout);
});

void test('gate:app-features-deps：features 目录不可读必须失败而不是跳过', {
  skip: process.platform === 'win32' ? 'Windows 无 POSIX 目录权限位' : false,
}, () => {
  const root = makeFixture();
  const features = join(root, 'src', 'features');
  try {
    mkdirSync(features, { recursive: true });
    writeFileSync(join(features, 'public.ts'), 'export const a = 1;\n');
    mkdirSync(join(root, 'src', 'app'), { recursive: true });
    writeFileSync(join(root, 'src', 'app', 'App.tsx'), 'export const a = 1;\n');
    mkdirSync(join(root, 'scripts', 'gates'), { recursive: true });
    writeFileSync(
      join(root, 'scripts', 'gates', 'app-features-deps-allowlist.json'),
      JSON.stringify({ publicEntries: [], strictScopes: [], groups: [{ from: 'src/app/App.tsx', reason: 'x', targets: ['src/features/ghost.ts'] }] }),
    );
    chmodSync(features, 0o000);
    const r = runGate('app-features-deps.mjs', root);
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /src\/features\/ 扫描失败/);
  } finally {
    chmodSync(features, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});
