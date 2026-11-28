/**
 * 真实文件读取回归（R2）：磁盘上的 v1 画布只报 E_UNSUPPORTED_VERSION，
 * 且解析过程不改写任何字节。
 *
 * 仓库内尚未定义 v1 信封字段名，故同时覆盖 { version: 1 } 与 { schemaVersion: 1 }
 * 两种候选；两者都必须被拒绝，不能靠猜字段静默升级。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  CanvasFormatError,
  parseCanvasDocument,
  serializeCanvasDocument,
} from '../../../src/app/canvas/format.ts';

const fixtures = [
  { file: 'legacy-v1-version.canvas.json', label: 'v1 { version: 1 }' },
  { file: 'legacy-v1-schema-version.canvas.json', label: 'v1 { schemaVersion: 1 }' },
] as const;

for (const fixture of fixtures) {
  void test(`真实文件：${fixture.label} → E_UNSUPPORTED_VERSION 且字节不变`, async () => {
    const url = new URL(`./fixtures/${fixture.file}`, import.meta.url);
    const before = await readFile(url);

    assert.throws(
      () => parseCanvasDocument(before.toString('utf8')),
      (error: unknown) =>
        error instanceof CanvasFormatError && error.code === 'E_UNSUPPORTED_VERSION',
    );

    const after = await readFile(url);
    assert.deepEqual(after, before);
  });
}

void test('真实文件：v3 + edge style + meta.aiContext 读入升 v4 且字段不丢', async () => {
  const url = new URL('./fixtures/legacy-v3-style-ai-context.canvas.json', import.meta.url);
  const before = await readFile(url);
  const parsed = parseCanvasDocument(before.toString('utf8'));

  assert.equal(parsed.schemaVersion, 4);
  assert.deepEqual(parsed.meta, { aiContext: '项目全局背景：本画布用于整理访谈记录。' });
  assert.deepEqual(parsed.customRoot, '保留');
  const edge = parsed.edges[0] as {
    readonly label?: string;
    readonly style?: Readonly<Record<string, unknown>>;
  };
  assert.equal(edge.label, '整理');
  assert.deepEqual(edge.style, {
    line: 'dashed',
    arrow: 'both',
    route: 'orthogonal',
    customStyleKey: '保留',
  });

  const saved = serializeCanvasDocument(parsed);
  assert.ok(saved.includes('"schemaVersion": 4'));
  assert.ok(saved.includes('"customStyleKey": "保留"'));
  assert.ok(saved.includes('"customRoot": "保留"'));
  assert.deepEqual(await readFile(url), before, '解析不原地改写磁盘字节');
});
