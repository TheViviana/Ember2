/**
 * H4：hitTarget 帧缓存。
 *
 * 同一帧内多次命中（pointermove / hover / 光标）复用同一对象；
 * 下一帧重新计算；allowResize 分支不参与缓存。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CanvasEngine } from '../../../src/app/canvas/engine.ts';
import type { CanvasHitTarget } from '../../../src/app/canvas/interaction.ts';
import type { Point } from '../../../src/app/canvas/viewport.ts';

type HitProto = {
  hitTarget(this: CanvasEngine, point: Point, allowResize?: boolean): CanvasHitTarget;
  hitTest(this: CanvasEngine, point: Point): CanvasHitTarget;
};

const proto = CanvasEngine.prototype as unknown as HitProto;

interface FakeEngine {
  frameSeq: number;
  hitCache: unknown;
  hitTarget(point: Point, allowResize?: boolean): CanvasHitTarget;
  hitTargetUncached(point: Point, allowResize?: boolean): CanvasHitTarget;
}

function fakeEngine(counter: { calls: number }): CanvasEngine {
  const fake: FakeEngine = {
    frameSeq: 0,
    hitCache: null,
    hitTarget(this: CanvasEngine, point: Point, allowResize?: boolean): CanvasHitTarget {
      return proto.hitTarget.call(this, point, allowResize);
    },
    hitTargetUncached: (): CanvasHitTarget => {
      counter.calls += 1;
      return { kind: 'blank' };
    },
  };
  return fake as unknown as CanvasEngine;
}

void test('同一帧内重复命中复用结果，跨帧后重算', () => {
  const counter = { calls: 0 };
  const engine = fakeEngine(counter);
  const point: Point = { x: 12, y: 34 };

  const first = proto.hitTest.call(engine, point);
  const second = proto.hitTest.call(engine, point);

  assert.equal(counter.calls, 1, '同帧同点只算一次');
  assert.equal(first, second, '返回同一结果对象');

  (engine as unknown as { frameSeq: number }).frameSeq += 1;
  const third = proto.hitTest.call(engine, point);
  assert.equal(counter.calls, 2, '跨帧重新计算');
  assert.notEqual(third, first, '跨帧结果对象不复用');
});

void test('不同坐标与 allowResize 分支不走缓存', () => {
  const counter = { calls: 0 };
  const engine = fakeEngine(counter);

  proto.hitTest.call(engine, { x: 1, y: 1 });
  proto.hitTest.call(engine, { x: 2, y: 1 });
  assert.equal(counter.calls, 2, '坐标不同不命中缓存');

  proto.hitTarget.call(engine, { x: 2, y: 1 }, true);
  proto.hitTarget.call(engine, { x: 2, y: 1 }, true);
  assert.equal(counter.calls, 4, 'allowResize 分支每次重算');
});