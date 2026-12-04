/**
 * 切库数据重置：reset 清空旧库媒体/阅读摘要并回到 idle，
 * 让 KnowledgeLibraryBody 的 idle 分支重新加载新库。
 */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { ipcClient } from '../../../src/data/ipc-client.ts';
import { useLibraryDataStore } from '../../../src/app/stores/library-data-store.ts';
import type { MediaEntryDto, ReadingSummaryDto } from '../../../src/types/ipc.ts';

const MEDIA: MediaEntryDto = {
  path: 'a.png',
  hash: 'media-hash',
  kind: 'image',
  bytes: 1,
  modifiedMs: 1,
};

const READING: ReadingSummaryDto = {
  hash: 'reading-hash',
  mediaPath: 'a.pdf',
  format: 'pdf',
  title: 'A',
  author: null,
  bytes: 1,
  annotationCount: 0,
  progressPercent: null,
  orphan: false,
  modifiedMs: 1,
};

void test('reset 清空旧库媒体与阅读摘要并回到 idle', () => {
  useLibraryDataStore.setState({
    media: [MEDIA],
    reading: [READING],
    status: 'ready',
    error: 'boom',
  });

  useLibraryDataStore.getState().reset();

  const state = useLibraryDataStore.getState();
  assert.deepEqual(state.media, []);
  assert.deepEqual(state.reading, []);
  assert.equal(state.status, 'idle');
  assert.equal(state.error, null);
});

void test('首次失败进入 error，再次 load 成功后恢复 ready 并更新数据', async (context: TestContext) => {
  let mediaCalls = 0;
  context.mock.method(ipcClient, 'invoke', <T>(command: string): Promise<T> => {
    if (command === 'reading_list') return Promise.resolve([] as T);
    if (command !== 'media_list') return Promise.reject(new Error(`unexpected: ${command}`));
    mediaCalls += 1;
    if (mediaCalls === 1) return Promise.reject(new Error('media unavailable'));
    return Promise.resolve([{ ...MEDIA, path: 'b.png' }] as T);
  });
  useLibraryDataStore.getState().reset();

  await useLibraryDataStore.getState().load();
  assert.equal(useLibraryDataStore.getState().status, 'error');
  assert.match(useLibraryDataStore.getState().error ?? '', /media unavailable/);

  await useLibraryDataStore.getState().load();
  const state = useLibraryDataStore.getState();
  assert.equal(state.status, 'ready');
  assert.equal(state.error, null);
  assert.deepEqual(state.media.map((entry) => entry.path), ['b.png']);
  assert.equal(mediaCalls, 2);
});

void test('并发 load 共享同一 in-flight Promise，结束后允许重试', async (context: TestContext) => {
  let mediaCalls = 0;
  const gate: { release: (() => void) | null } = { release: null };
  const opened = new Promise<void>((resolve) => {
    gate.release = resolve;
  });
  context.mock.method(ipcClient, 'invoke', <T>(command: string): Promise<T> => {
    if (command === 'reading_list') return Promise.resolve([] as T);
    if (command !== 'media_list') return Promise.reject(new Error(`unexpected: ${command}`));
    mediaCalls += 1;
    return opened.then(() => [MEDIA] as T);
  });
  useLibraryDataStore.getState().reset();

  const first = useLibraryDataStore.getState().load();
  const second = useLibraryDataStore.getState().load();
  assert.equal(first, second);
  assert.equal(mediaCalls, 1);
  gate.release?.();
  await Promise.all([first, second]);
  assert.equal(useLibraryDataStore.getState().status, 'ready');
  assert.equal(mediaCalls, 1);
});
