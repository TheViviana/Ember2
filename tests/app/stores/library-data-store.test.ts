/**
 * 切库数据重置：reset 清空旧库媒体/阅读摘要并回到 idle，
 * 让 KnowledgeLibraryBody 的 idle 分支重新加载新库。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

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