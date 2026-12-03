import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  flushAllReadings,
  registerReadingFlusher,
} from '../../src/app/reading-flush-registry.ts';

void test('flushAllReadings：全部阅读器完成后 resolve', async () => {
  const calls: string[] = [];
  const offA = registerReadingFlusher('reader/a', () => {
    calls.push('a');
    return Promise.resolve();
  });
  const offB = registerReadingFlusher('reader/b', () => {
    calls.push('b');
    return Promise.resolve();
  });

  await flushAllReadings();
  offA();
  offB();

  assert.deepEqual(calls.sort(), ['a', 'b']);
});

void test('flushAllReadings：单个失败不阻断其余，并汇总错误', async () => {
  const calls: string[] = [];
  const offA = registerReadingFlusher('reader/a', () => {
    calls.push('a');
    return Promise.resolve();
  });
  const offB = registerReadingFlusher('reader/b', () => {
    calls.push('b');
    return Promise.reject(new Error('B 写盘失败'));
  });

  await assert.rejects(flushAllReadings(), /阅读记录保存失败：B 写盘失败/);
  offA();
  offB();

  assert.deepEqual(calls.sort(), ['a', 'b']);
});

void test('unregister 后不再参与 flush', async () => {
  const calls: string[] = [];
  const off = registerReadingFlusher('reader/c', () => {
    calls.push('c');
    return Promise.resolve();
  });

  off();
  await flushAllReadings();

  assert.deepEqual(calls, []);
});

void test('同一 windowId 的多个 flusher 共存，unregister 只移除自身', async () => {
  const calls: string[] = [];
  const offA = registerReadingFlusher('reader/same', () => {
    calls.push('a');
    return Promise.resolve();
  });
  const offB = registerReadingFlusher('reader/same', () => {
    calls.push('b');
    return Promise.resolve();
  });

  await flushAllReadings();
  assert.deepEqual(calls.sort(), ['a', 'b']);

  offA();
  calls.length = 0;
  await flushAllReadings();
  offB();

  assert.deepEqual(calls, ['b']);
});