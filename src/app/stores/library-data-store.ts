/**
 * 统一知识库数据源：媒体索引 + 阅读摘要的会话内缓存。
 *
 * 侧栏投影与知识库浮窗共用同一份数据，避免同一窗口期重复 IPC；
 * 不写持久化，导入 / 删除后由调用方 invalidate() 触发下一次重新读取。
 */
import { create } from 'zustand';
import { mediaApi, readingApi } from '../../data/app-api.ts';
import type { MediaEntryDto, ReadingSummaryDto } from '../../types/ipc.ts';
import { formatUnknownError } from '../../core/errors.ts';

export type LibraryDataStatus = 'idle' | 'loading' | 'ready' | 'error';

type ListOutcome<T> =
  | { readonly status: 'fulfilled'; readonly value: T }
  | { readonly status: 'rejected'; readonly reason: unknown };

async function settleList<T>(request: Promise<T>): Promise<ListOutcome<T>> {
  try {
    return { status: 'fulfilled', value: await request };
  } catch (reason) {
    return { status: 'rejected', reason };
  }
}

export interface LibraryDataState {
  readonly media: readonly MediaEntryDto[];
  readonly reading: readonly ReadingSummaryDto[];
  readonly status: LibraryDataStatus;
  readonly error: string | null;
  /** 阅读摘要独立于媒体主清单：失败时保留旧数据，但不得视为完整。 */
  readonly readingStatus: LibraryDataStatus;
  readonly readingError: string | null;
  /** 拉取媒体索引与阅读摘要；并发调用共享同一次 IPC。 */
  readonly load: () => Promise<void>;
  /** 标记过期：保留旧数据，下次 load() 重新读取。 */
  readonly invalidate: () => void;
  /** 切库：清空旧库数据，并让在途 load 的结果失效。 */
  readonly reset: () => void;
}

/** 模块级单飞槽：并发调用共享同一次 IPC（gate 禁止模块级 let，故用 const 容器）。 */
const inflight: { current: Promise<void> | null } = { current: null };

/** 会话代际：reset 递增，旧 load 完成时据此丢弃结果。 */
const dataGeneration = { value: 0 };

export const useLibraryDataStore = create<LibraryDataState>()((set) => ({
  media: [],
  reading: [],
  status: 'idle',
  error: null,
  readingStatus: 'idle',
  readingError: null,
  load: () => {
    if (inflight.current !== null) return inflight.current;
    const generation = dataGeneration.value;
    // 两路旧错误都保留到本次请求结束：重试期间警告不消失，成功后由 fulfilled 分支清除。
    set({ status: 'loading', readingStatus: 'loading' });
    const task = Promise.all([settleList(mediaApi.list()), settleList(readingApi.list())])
      .then(([mediaResult, readingResult]) => {
        if (dataGeneration.value !== generation) return;
        if (mediaResult.status === 'fulfilled') {
          set({ media: mediaResult.value, status: 'ready', error: null });
        } else {
          set({ status: 'error', error: formatUnknownError(mediaResult.reason, '未知错误') });
        }
        if (readingResult.status === 'fulfilled') {
          set({
            reading: readingResult.value,
            readingStatus: 'ready',
            readingError: null,
          });
        } else {
          console.warn('[library-data] reading_list 失败，保留上次摘要并标记不完整', readingResult.reason);
          set({
            readingStatus: 'error',
            readingError: formatUnknownError(readingResult.reason, '阅读摘要读取失败'),
          });
        }
      });
    const finalized: Promise<void> = task.finally(() => {
      if (inflight.current === finalized) inflight.current = null;
    });
    inflight.current = finalized;
    return finalized;
  },
  invalidate: () => set({
    status: 'idle',
    error: null,
    readingStatus: 'idle',
    readingError: null,
  }),
  reset: () => {
    dataGeneration.value += 1;
    inflight.current = null;
    set({
      media: [],
      reading: [],
      status: 'idle',
      error: null,
      readingStatus: 'idle',
      readingError: null,
    });
  },
}));
