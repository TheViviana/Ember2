import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = fileURLToPath(new URL('../scripts/gates/docs-consistency.mjs', import.meta.url));

interface FixtureOptions {
  readonly packageVersion?: string;
  readonly tauriVersion?: string;
  readonly cargoVersion?: string;
  readonly changelog?: string;
  readonly extraDocs?: Record<string, string>;
  readonly omitDocs?: readonly string[];
}

function runDocsGate(options: FixtureOptions = {}): { status: number | null; stdout: string; stderr: string } {
  const root = mkdtempSync(join(tmpdir(), 'ember-docs-gate-'));
  try {
    const version = options.packageVersion ?? '1.2.3';
    const files: Record<string, string> = {
      'package.json': JSON.stringify({ name: 'fixture', version }),
      'src-tauri/tauri.conf.json': JSON.stringify({ version: options.tauriVersion ?? version }),
      'src-tauri/Cargo.toml': `[package]\nname = "fixture"\nversion = "${options.cargoVersion ?? version}"\n`,
      'CHANGELOG.md': options.changelog ?? `# Changelog\n\n## [Unreleased]\n\n## [${version}] - 2026-01-01\n\n### Added\n\n- 条目\n`,
      'README.md': '# README\n\n见 [契约](docs/contract.md)。\n',
      'AGENTS.md': '# AGENTS\n',
      'docs/contract.md': '# 契约\n',
      'docs/roadmap.md': '# 路线\n',
      'docs/doc-code-map.md': '# 追踪\n',
    };
    for (const doc of options.omitDocs ?? []) delete files[doc];
    for (const [path, content] of Object.entries(options.extraDocs ?? {})) files[path] = content;
    for (const [path, content] of Object.entries(files)) {
      const full = join(root, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    const r = spawnSync('node', [GATE, root], { encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void test('gate:docs-consistency：干净的 fixture 通过', () => {
  const r = runDocsGate();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /通过/);
});

void test('gate:docs-consistency：三处版本号不一致必须失败', () => {
  const r = runDocsGate({ tauriVersion: '1.2.4' });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /版本号不一致/);
  assert.match(r.stderr, /tauri\.conf\.json=1\.2\.4/);
});

void test('gate:docs-consistency：Cargo.toml 缺 [package] version 必须失败', () => {
  const r = runDocsGate({ cargoVersion: '' });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /Cargo\.toml 的 \[package\] 缺少 version/);
});

void test('gate:docs-consistency：CHANGELOG 缺少当前版本条目必须失败', () => {
  const r = runDocsGate({ changelog: '# Changelog\n\n## [Unreleased]\n\n## [0.9.0] - 2026-01-01\n\n- 旧条目\n' });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /缺少当前版本 \[1\.2\.3\] 的条目/);
});

void test('gate:docs-consistency：CHANGELOG 当前版本空条目必须失败', () => {
  const r = runDocsGate({ changelog: '# Changelog\n\n## [1.2.3] - 2026-01-01\n\n## [1.2.2] - 2026-01-01\n\n- 旧条目\n' });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /\[1\.2\.3\] 条目为空/);
});

void test('gate:docs-consistency：相对链接目标缺失必须失败，外部链接与代码块内链接忽略', () => {
  const r = runDocsGate({
    extraDocs: {
      'docs/broken.md': [
        '# 断链',
        '',
        '- 正常外部：[站点](https://example.com/none) 与 [锚点](#x)',
        '- 围栏代码块忽略：',
        '',
        '```markdown',
        '[示例](missing-in-fence.md)',
        '```',
        '',
        '行内代码忽略：`[示例](missing-inline.md)`',
        '',
        '真实断链：[不存在](./nope.md)',
        '',
      ].join('\n'),
    },
  });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /docs\/broken\.md:\d+ 相对链接目标不存在：\.\/nope\.md/);
  assert.doesNotMatch(r.stderr, /missing-in-fence/);
  assert.doesNotMatch(r.stderr, /missing-inline/);
  assert.doesNotMatch(r.stderr, /example\.com/);
});

void test('gate:docs-consistency：入口文档缺失必须失败', () => {
  const r = runDocsGate({ omitDocs: ['docs/doc-code-map.md'] });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /缺少入口\/治理文档：docs\/doc-code-map\.md/);
});