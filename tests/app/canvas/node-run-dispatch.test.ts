import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispatchNodeRun } from '../../../src/app/canvas/node-run-dispatch.ts';

void test('onRunNode 分派：route 交给 route runner', () => {
  const calls: string[] = [];
  const handled = dispatchNodeRun('route', 'r1', {
    route: (id) => calls.push(id),
  });
  assert.equal(handled, true);
  assert.deepEqual(calls, ['r1']);
});

void test('onRunNode 分派：未知/未接入类型 no-op', () => {
  const calls: string[] = [];
  const handled = dispatchNodeRun('text', 't1', {
    route: (id) => calls.push(id),
  });
  assert.equal(handled, false);
  assert.deepEqual(calls, []);
});

void test('onRunNode 分派：route 但未提供 runner 时 no-op', () => {
  const handled = dispatchNodeRun('route', 'r1', {});
  assert.equal(handled, false);
});