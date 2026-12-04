import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMediaMenuController } from '../../../src/app/canvas/media-menu-controller.ts';
import type { MediaEntryDto } from '../../../src/types/ipc.ts';

const ENTRY: MediaEntryDto = {
  path: 'media/image/a.png',
  hash: 'a',
  kind: 'image',
  bytes: 1,
  modifiedMs: 1,
};

void test('首次失败为空且进入 error，重试成功后恢复', async () => {
  let calls = 0;
  const controller = createMediaMenuController(() => {
    calls += 1;
    if (calls === 1) return Promise.reject(new Error('media down'));
    return Promise.resolve([ENTRY]);
  });

  await controller.load();
  assert.equal(controller.getState().status, 'error');
  assert.deepEqual(controller.getState().entries, []);
  assert.match(controller.getState().error ?? '', /media down/);

  await controller.load();
  assert.equal(controller.getState().status, 'ready');
  assert.deepEqual(controller.getState().entries, [ENTRY]);
  assert.equal(controller.getState().error, null);
});

void test('刷新失败保留旧 entries，成功刷新后替换', async () => {
  let calls = 0;
  const controller = createMediaMenuController(() => {
    calls += 1;
    if (calls === 2) return Promise.reject(new Error('refresh failed'));
    return Promise.resolve(calls === 1 ? [ENTRY] : []);
  });

  await controller.load();
  await controller.load();
  assert.equal(controller.getState().status, 'error');
  assert.deepEqual(controller.getState().entries, [ENTRY]);

  await controller.load();
  assert.equal(controller.getState().status, 'ready');
  assert.deepEqual(controller.getState().entries, []);
});

void test('关闭使在途请求失效，旧成功与失败均不写状态', async () => {
  const rejectHolder: { current: ((error: Error) => void) | null } = { current: null };
  const pending = new Promise<readonly MediaEntryDto[]>((_resolve, reject) => {
    rejectHolder.current = reject;
  });
  const controller = createMediaMenuController(() => pending);
  const loading = controller.load();
  controller.invalidateRequests();
  rejectHolder.current?.(new Error('late failure'));
  await loading;

  assert.equal(controller.getState().status, 'loading');
  assert.equal(controller.getState().error, null);
  assert.deepEqual(controller.getState().entries, []);
});

void test('新请求开始后，旧请求失败不覆盖新请求结果', async () => {
  const rejectHolder: { current: ((error: Error) => void) | null } = { current: null };
  let calls = 0;
  const controller = createMediaMenuController(() => {
    calls += 1;
    if (calls === 1) {
      return new Promise<readonly MediaEntryDto[]>((_resolve, reject) => {
        rejectHolder.current = reject;
      });
    }
    return Promise.resolve([ENTRY]);
  });

  const first = controller.load();
  await controller.load();
  rejectHolder.current?.(new Error('old failed'));
  await first;

  assert.equal(controller.getState().status, 'ready');
  assert.deepEqual(controller.getState().entries, [ENTRY]);
});
