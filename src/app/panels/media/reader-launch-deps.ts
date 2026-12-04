/**
 * 阅读器启动的 app 侧依赖装配。
 *
 * reader-launch 不直接依赖数据层或窗口层；这里把真实 IPC、窗口能力和
 * EPUB 回填集中绑定，供 canvas 的同名薄适配器使用。
 */
import { mediaApi, readingApi } from '../../../data/app-api.ts';
import { openWindow, getViewport } from '../../../windows/use-window-manager.ts';
import { READER_WINDOW_CONTENT } from '../../../windows/content-types.ts';
import { setWindowTitle } from '../../../windows/window-titles.ts';
import { backfillEpubTitle } from '../../../features/reading/epub-title-backfill.ts';
import type { ReaderLaunchDeps } from '../../../features/reading/public.ts';

export function createReaderLaunchDeps(): ReaderLaunchDeps {
  return {
    listMedia: () => mediaApi.list(),
    readRecord: (hash) => readingApi.read(hash),
    writeRecord: (hash, record, expectedSha) => readingApi.write(hash, record, expectedSha),
    backfillTitle: (hash) => backfillEpubTitle(hash),
    setWindowTitle,
    openWindow,
    getViewport,
    now: () => new Date().toISOString(),
    readerContent: READER_WINDOW_CONTENT,
  };
}
