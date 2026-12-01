import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pushSample, TELEMETRY_MAX_SAMPLES } from '../../../src/app/canvas/telemetry-ring.ts';

void test('环形缓冲只保留最新 max 项', () => {
  const list: number[] = [];
  for (let i = 0; i < TELEMETRY_MAX_SAMPLES + 10; i += 1) {
    pushSample(list, i, TELEMETRY_MAX_SAMPLES);
  }
  assert.equal(list.length, TELEMETRY_MAX_SAMPLES);
  assert.equal(list.at(-1), TELEMETRY_MAX_SAMPLES + 9);
  assert.equal(list[0], 10);
});

void test('未溢出时按写入顺序保留全部样本', () => {
  const list: number[] = [];
  pushSample(list, 1, 3);
  pushSample(list, 2, 3);
  assert.deepEqual(list, [1, 2]);
});