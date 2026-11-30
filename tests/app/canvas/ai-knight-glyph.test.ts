import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_KNIGHT_SVG } from '../../../src/app/canvas/ai-knight-glyph.ts';

/**
 * 回归锁：紧凑态骑士线稿必须是内联 SVG + currentColor。
 * 之前用 CSS mask 画在 `.node::after` 上，与输出端口共用伪元素导致图形被裁成 10×10 不可见。
 */
void test('骑士线稿走内联 SVG + currentColor，不回到 CSS mask', () => {
  assert.match(AI_KNIGHT_SVG, /^<svg\b/);
  assert.match(AI_KNIGHT_SVG, /data-ai-knight="true"/);
  assert.match(AI_KNIGHT_SVG, /stroke="currentColor"/);
  assert.equal(AI_KNIGHT_SVG.includes('mask'), false, '禁止改回 mask 方案（与端口伪元素冲突）');
  assert.equal(AI_KNIGHT_SVG.match(/<path\b/g)?.length, 3);
  assert.match(AI_KNIGHT_SVG, /aria-hidden="true"/);
});