/**
 * H4：hitTarget 帧缓存。
 *
 * 同一帧内多次命中（pointermove / hover / 光标）复用同一对象；
 * 下一帧重新计算；allowResize 分支不参与缓存。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CanvasPointerController } from '../../../src/app/canvas/engine-pointer.ts';
import { CanvasEngineTelemetry } from '../../../src/app/canvas/engine-telemetry.ts';
import type { CanvasHitTarget } from '../../../src/app/canvas/interaction.ts';
import { createInteractionState } from '../../../src/app/canvas/interaction.ts';
import type { NodeLayer } from '../../../src/app/canvas/node-layer.ts';
import type { Point } from '../../../src/app/canvas/viewport.ts';
import { createViewportTransform } from '../../../src/app/canvas/viewport.ts';

function createController(): {
  controller: CanvasPointerController;
  hitTestCalls: () => number;
} {
  const telemetry = new CanvasEngineTelemetry();
  const controller = new CanvasPointerController({
    host: {} as unknown as HTMLElement,
    nodes: {} as unknown as NodeLayer,
    telemetry,
    isMounted: () => true,
    isInteractionLocked: () => false,
    isReadOnly: () => false,
    getInteraction: () => createInteractionState(),
    setInteraction: () => undefined,
    getNodeViews: () => [],
    getTransform: () => createViewportTransform(),
    applyEffects: () => undefined,
    finishInitialFit: () => undefined,
    hitTestEdge: () => null,
  });
  // 命中缓存生效时 hitTargetUncached 只执行一次；命中采样长度即未缓存命中次数。
  return { controller, hitTestCalls: () => telemetry.getDragTelemetry().hitTestSamples.length };
}

void test('同一帧内重复命中复用结果，跨帧后重算', () => {
  const { controller, hitTestCalls } = createController();
  const point: Point = { x: 12, y: 34 };

  controller.beginFrame();
  const first = controller.hitTest(point);
  const second = controller.hitTest(point);

  assert.equal(hitTestCalls(), 1, '同帧同点只算一次');
  assert.equal(first, second, '返回同一结果对象');

  controller.beginFrame();
  const third = controller.hitTest(point);
  assert.equal(hitTestCalls(), 2, '跨帧重新计算');
  assert.notEqual(third, first, '跨帧结果对象不复用');
});

void test('不同坐标与 allowResize 分支不走缓存', () => {
  const { controller, hitTestCalls } = createController();
  controller.beginFrame();

  controller.hitTest({ x: 1, y: 1 });
  controller.hitTest({ x: 2, y: 1 });
  assert.equal(hitTestCalls(), 2, '坐标不同不命中缓存');

  const withResize: CanvasHitTarget = controller.hitTarget({ x: 2, y: 1 }, true);
  controller.hitTarget({ x: 2, y: 1 }, true);
  assert.equal(hitTestCalls(), 4, 'allowResize 分支每次重算');
  assert.equal(withResize.kind, 'blank');
});
