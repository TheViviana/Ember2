/**
 * 画布媒体子菜单的数据状态机：零 React / 零 IPC 实现，便于测试请求竞态。
 *
 * 刷新失败保留上次 entries；只有当前请求代次可以写入状态。
 */
import { formatUnknownError } from '../../core/errors.ts';
import type { MediaEntryDto } from '../../types/ipc.ts';

export type MediaMenuStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface MediaMenuState {
  readonly entries: readonly MediaEntryDto[];
  readonly status: MediaMenuStatus;
  readonly error: string | null;
}

export interface MediaMenuController {
  readonly getState: () => MediaMenuState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly load: () => Promise<void>;
  /** 菜单关闭时使在途请求失效，但不清空缓存与订阅。 */
  readonly invalidateRequests: () => void;
  readonly dispose: () => void;
}

export function createMediaMenuController(
  listMedia: () => Promise<readonly MediaEntryDto[]>,
): MediaMenuController {
  let state: MediaMenuState = { entries: [], status: 'idle', error: null };
  let generation = 0;
  const listeners = new Set<() => void>();

  const publish = (next: MediaMenuState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: async () => {
      const request = ++generation;
      publish({ ...state, status: 'loading' });
      try {
        const entries = await listMedia();
        if (request !== generation) return;
        publish({ entries, status: 'ready', error: null });
      } catch (error) {
        if (request !== generation) return;
        publish({
          ...state,
          status: 'error',
          error: formatUnknownError(error, '媒体列表读取失败'),
        });
      }
    },
    invalidateRequests: () => {
      generation += 1;
    },
    dispose: () => {
      generation += 1;
      listeners.clear();
    },
  };
}
