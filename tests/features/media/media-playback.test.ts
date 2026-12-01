/**
 * media-playback：播放支持判定与文案（CR-20261119-24）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CONTAINER_ONLY_MESSAGE,
  MEDIA_LOAD_FAILED_MESSAGE,
  mediaLoadErrorMessage,
} from '../../../src/features/media/media-playback.ts';

void test('mediaLoadErrorMessage：SRC_NOT_SUPPORTED / DECODE → 容器文案', () => {
  assert.equal(mediaLoadErrorMessage(4), CONTAINER_ONLY_MESSAGE);
  assert.equal(mediaLoadErrorMessage(3), CONTAINER_ONLY_MESSAGE);
});

void test('mediaLoadErrorMessage：其余 → 通用加载失败文案', () => {
  assert.equal(mediaLoadErrorMessage(1), MEDIA_LOAD_FAILED_MESSAGE); // ABORT
  assert.equal(mediaLoadErrorMessage(2), MEDIA_LOAD_FAILED_MESSAGE); // NETWORK
  assert.equal(mediaLoadErrorMessage(null), MEDIA_LOAD_FAILED_MESSAGE);
  assert.equal(mediaLoadErrorMessage(undefined), MEDIA_LOAD_FAILED_MESSAGE);
});
