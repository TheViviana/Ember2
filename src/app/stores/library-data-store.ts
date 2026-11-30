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

export interface LibraryDataState {
  readonly media: readonly MediaEntryDto[];
  readonly reading: readonly ReadingSummaryDto[];
  readonly status: LibraryDataStatus;
  readonly error: string | null;
  /** 拉取媒体索引与阅读摘要；并发调用共享同一次 IPC。 */
  readonly load: () => Promise<void>;
  /** 标记过期：保留旧数据，下次 load() 重新读取。 */
  readonly invalidate: () => void;
}

/** 模块级单飞槽：并发调用共享同一次 IPC（gate 禁止模块级 let，故用 const 容器）。 */
const inflight: { current: Promise<void> | null } = { current: null };

export const useLibraryDataStore = create<LibraryDataState>()((set) => ({
  media: [],
  reading: [],
  status: 'idle',
  error: null,
  load: () => {
    if (inflight.current !== null) return inflight.current;
    set({ status: 'loading', error: null });
    const task = Promise.all([
      mediaApi.list(),
      readingApi.list().catch((error: unknown) => {
        console.warn('[library-data] reading_list 失败，标题回退文件名', error);
        return [] as readonly ReadingSummaryDto[];
      }),
    ])
      .then(([media, reading]) => {
        set({ media, reading, status: 'ready', error: null });
      })
      .catch((error: unknown) => {
        set({ status: 'error', error: formatUnknownError(error, '未知错误') });
      })
      .finally(() => {
        inflight.current = null;
      });
    inflight.current = task;
    return task;
  },
  invalidate: () => set({ status: 'idle', error: null }),
}));