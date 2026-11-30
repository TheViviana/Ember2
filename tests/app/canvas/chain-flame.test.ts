/**
 * 手动走子：火焰推进的纯数学（不依赖 DOM）。
 * 视觉层的 RAF 只消费这里的结果，便于在 node 下锁定缓动与端点裁剪。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chainFlameProgress,
  chainFlameSegment,
  easeOutCubic,
} from '../../../src/app/canvas/chain-flame.ts';
import type { EdgeSample } from '../../../src/app/canvas/edge-pulse.ts';

function straightSample(length: number): EdgeSample {
  return {
    points: [
      { x: 0, y: 0 },
      { x: length / 2, y: 0 },
      { x: length, y: 0 },
    ],
    cumulative: [0, length / 2, length],
    length,
  };
}

void test('easeOutCubic：端点固定、单调递增且不过冲', () => {
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(Math.abs(easeOutCubic(0.5) - 0.875) < 1e-9);
  let previous = 0;
  for (let step = 1; step <= 20; step += 1) {
    const value = easeOutCubic(step / 20);
    assert.ok(value >= previous);
    assert.ok(value <= 1);
    previous = value;
  }
});

void test('chainFlameProgress：0 时长视为立即完成，超出时长夹到 1', () => {
  assert.equal(chainFlameProgress(0, 0), 1);
  assert.equal(chainFlameProgress(460, 460), 1);
  assert.equal(chainFlameProgress(9999, 460), 1);
  assert.equal(chainFlameProgress(-10, 460), 0);
});

void test('chainFlameSegment：推进到一半时从起点截到中点', () => {
  const points = chainFlameSegment(straightSample(100), 0.5, 72);
  assert.deepEqual(points, [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
  ]);
});

void test('chainFlameSegment：接近终点时只保留尾段，不越过 p3', () => {
  const points = chainFlameSegment(straightSample(100), 1, 20);
  assert.equal(points.length, 2);
  assert.deepEqual(points[0], { x: 80, y: 0 });
  assert.deepEqual(points[1], { x: 100, y: 0 });
});

void test('chainFlameSegment：空采样不产生绘制点', () => {
  const empty: EdgeSample = { points: [], cumulative: [], length: 0 };
  assert.deepEqual(chainFlameSegment(empty, 0.6), []);
});