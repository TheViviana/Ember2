/**
 * 行数棘轮：消费 `scripts/gates/file-size.mjs` 的同一份 baseline。
 *
 * - 默认阈值之外的既有超标项在 `scripts/gates/file-size-baseline.json` 登记；
 * - 超过 budget 一律失败，允许实际行数低于 budget；
 * - baseline 缺失/损坏、条目文件删除、新文件超标均 fail-closed。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GATE = join(ROOT, 'scripts', 'gates', 'file-size.mjs');

void test('行数棘轮：file-size gate 的 baseline 与真实行数一致', { timeout: 120_000 }, () => {
  const result = spawnSync(process.execPath, [GATE], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120_000,
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
  assert.equal(result.error, undefined, `无法启动 file-size gate：${String(result.error)}`);
  assert.equal(result.status, 0, `file-size gate 失败：\n${output}`);
  assert.match(result.stdout, /gate:file-size 通过/);
});
