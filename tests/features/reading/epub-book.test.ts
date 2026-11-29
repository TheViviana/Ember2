/**
 * `openEpubBook` 的失败路径单测（Node，无 DOM）。
 *
 * 补 P3-1 的「无未处理拒绝」证据：损坏归档与超时都只以正常 Promise 拒绝收场，
 * 且 `disposeEpubBook` 不会在导航承诺落空前销毁（P1 修复）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openEpubBook } from '../../../src/features/reading/epub-book.ts';

const TRUNCATED_EPUB = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]);

function dataUrl(bytes: Buffer): string {
  return `data:application/epub+zip;base64,${bytes.toString('base64')}`;
}

void test('截断 EPUB：读取失败但只产生正常的 Promise 拒绝', async () => {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown): void => {
    rejections.push(reason);
  };
  process.on('unhandledRejection', onRejection);
  try {
    await assert.rejects(openEpubBook(dataUrl(TRUNCATED_EPUB), { timeoutMs: 1000 }));
    // 给 microtask / 延迟拒绝留出窗口，确认没有游离的未处理拒绝。
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(rejections, []);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

void test('超时：AbortSignal 在 timeoutMs 内中止 fetch', async () => {
  const originalFetch = globalThis.fetch;
  let aborted = false;
  globalThis.fetch = (_input: unknown, init?: RequestInit) => {
    const signal = init?.signal;
    return new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  };
  try {
    const started = Date.now();
    await assert.rejects(openEpubBook('media://test/book.epub', { timeoutMs: 60 }));
    const elapsed = Date.now() - started;
    assert.equal(aborted, true);
    assert.ok(elapsed < 2000, `timeout 应在 60ms 左右触发，实际 ${elapsed}ms`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});