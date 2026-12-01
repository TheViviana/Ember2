/**
 * 整链编排（H9）：把 confirmPreflight 里的 for 循环抽成纯函数后，
 * 直接对火焰顺序、relink 时机、失败保留数与重入判定做行为断言。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canStartChain,
  runChain,
  type ChainRunDeps,
} from '../../../src/app/canvas/chain-run.ts';
import type {
  ChainAiStep,
  ChainLink,
  ChainPlanOk,
} from '../../../src/app/canvas/chain-plan.ts';

function step(id: string): ChainAiStep {
  return { id, title: id.toUpperCase(), model: 'test-model' };
}

function link(from: string, to: string): ChainLink {
  return {
    fromAiId: from,
    toAiId: to,
    edgeId: `${from}-${to}`,
    viaNodeId: null,
    viaGeneratedAt: null,
  };
}

function makePlan(stepIds: readonly string[], links: readonly ChainLink[]): ChainPlanOk {
  return {
    ok: true,
    aiNodeId: stepIds[0] ?? '',
    aiSteps: stepIds.map(step),
    aiLinks: links,
    headInputEdgeId: 'head-edge',
    inputCount: 1,
    inputTitles: ['素材'],
    promptOnly: false,
    singleStepHint: false,
  };
}

function makeDeps(overrides: Partial<ChainRunDeps> = {}): ChainRunDeps {
  return {
    playFlame: () => Promise.resolve(true),
    stopFlame: () => undefined,
    holdFlame: () => undefined,
    waitForPaint: () => Promise.resolve(),
    runStep: (aiNodeId) => Promise.resolve({ outcome: 'ok', resultNodeId: `result-${aiNodeId}` }),
    relink: (target, resultNodeId) => `new-edge-${target.toAiId}-${resultNodeId}`,
    notify: () => undefined,
    flashFailure: () => undefined,
    holdMs: 10,
    schedule: () => undefined,
    ...overrides,
  };
}

void test('runs_steps_in_order_and_plays_each_flame：按顺序执行并逐段点火', async () => {
  const flames: string[] = [];
  const executed: string[] = [];
  const plan = makePlan(['a', 'b', 'c'], [link('a', 'b'), link('b', 'c')]);

  const result = await runChain(
    plan,
    makeDeps({
      playFlame: (edgeId) => {
        flames.push(edgeId);
        return Promise.resolve(true);
      },
      runStep: (aiNodeId) => {
        executed.push(aiNodeId);
        return Promise.resolve({ outcome: 'ok' as const, resultNodeId: `result-${aiNodeId}` });
      },
    }),
  );

  assert.deepEqual(executed, ['a', 'b', 'c']);
  assert.deepEqual(flames, [
    'head-edge',
    'new-edge-b-result-a',
    'new-edge-c-result-b',
  ]);
  assert.deepEqual(result, { produced: 3, stoppedAt: null });
});

void test('relinks_only_after_success：成功后改线，失败后不再改线', async () => {
  const relinked: string[] = [];
  const plan = makePlan(['a', 'b', 'c'], [link('a', 'b'), link('b', 'c')]);

  const result = await runChain(
    plan,
    makeDeps({
      runStep: (aiNodeId) =>
        Promise.resolve(
          aiNodeId === 'b'
            ? { outcome: 'error' as const, resultNodeId: null }
            : { outcome: 'ok' as const, resultNodeId: `result-${aiNodeId}` },
        ),
      relink: (target) => {
        relinked.push(target.toAiId);
        return `new-edge-${target.toAiId}`;
      },
    }),
  );

  assert.deepEqual(relinked, ['b'], '只有第 1 步成功后才改接 a→b；b 失败不应改接 b→c');
  assert.deepEqual(result, { produced: 1, stoppedAt: 1 });
});

void test('failure_holds_flame_and_reports_produced_count：失败停在断点并保留中间结果', async () => {
  let held = 0;
  let stops = 0;
  const notices: { readonly message: string; readonly tone: string }[] = [];
  const scheduled: Array<() => void> = [];
  const plan = makePlan(['a', 'b'], [link('a', 'b')]);

  const result = await runChain(
    plan,
    makeDeps({
      runStep: (aiNodeId) =>
        Promise.resolve(
          aiNodeId === 'b'
            ? { outcome: 'error' as const, resultNodeId: null }
            : { outcome: 'ok' as const, resultNodeId: 'result-a' },
        ),
      stopFlame: () => {
        stops += 1;
      },
      holdFlame: () => {
        held += 1;
      },
      schedule: (fn) => {
        scheduled.push(fn);
      },
      notify: (message, tone) => {
        notices.push({ message, tone });
      },
    }),
  );

  assert.equal(held, 1, '失败后火焰应保持');
  assert.equal(scheduled.length, 1, '应安排一次延时熄灭');
  assert.equal(stops, 1, '成功步已熄灭一次；失败延时尚未触发');
  scheduled[0]?.();
  assert.equal(stops, 2, '延时后熄灭断点火焰');

  const failure = notices.find((notice) => notice.tone === 'error');
  assert.ok(failure !== undefined, '失败应给出错误通知');
  assert.match(failure.message, /此前 1 个中间结果已保留/);
  assert.deepEqual(result, { produced: 1, stoppedAt: 1 });
});

void test('missing_link_stops_without_relink：缺少下一段连线时通知并停止', async () => {
  const relinked: string[] = [];
  const notices: { readonly message: string; readonly tone: string }[] = [];
  const plan = makePlan(['a', 'b'], []);

  const result = await runChain(
    plan,
    makeDeps({
      relink: (target) => {
        relinked.push(target.toAiId);
        return 'unused';
      },
      notify: (message, tone) => {
        notices.push({ message, tone });
      },
    }),
  );

  assert.deepEqual(relinked, []);
  assert.equal(result.produced, 1);
  assert.equal(result.stoppedAt, 0);
  const warning = notices.find((notice) => notice.tone === 'warning');
  assert.ok(warning !== undefined);
  assert.match(warning.message, /缺少可接的下一段连线/);
});

void test('reentry_is_rejected_by_busy_ref：忙碌时不允许再次启动整链', () => {
  assert.equal(canStartChain(false), true);
  assert.equal(canStartChain(true), false);
});