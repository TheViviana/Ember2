/**
 * 事件中心 store（2026-12-23）：宿主事件日志 + 右栏事件小卡的展开与筛选态。
 *
 * 事件是本机明文记录（`ember.events.v1`），最多 50 条；不落知识库、不进备份，
 * 清空只影响这台机器的事件列表。纯逻辑在 `src/app/events/event-log.ts`。
 */
import { create } from 'zustand';
import {
  addEvent,
  countUnread,
  EVENT_STORAGE_KEY,
  markAllRead,
  markRead,
  parseEvents,
  serializeEvents,
  type AppEvent,
  type EventCategoryFilter,
  type EventInput,
  type EventReadFilter,
} from '../events/event-log.ts';

export interface EventStoreState {
  readonly items: ReadonlyArray<AppEvent>;
  /** 右栏事件小卡是否展开。 */
  readonly open: boolean;
  readonly readFilter: EventReadFilter;
  readonly categoryFilter: EventCategoryFilter;
  readonly push: (input: EventInput) => void;
  readonly markRead: (id: string) => void;
  readonly markAllRead: () => void;
  readonly clear: () => void;
  readonly openCard: () => void;
  readonly closeCard: () => void;
  readonly toggleCard: () => void;
  readonly setReadFilter: (filter: EventReadFilter) => void;
  readonly setCategoryFilter: (filter: EventCategoryFilter) => void;
}

function storage(): Storage | null {
  if (typeof globalThis.localStorage === 'undefined') return null;
  return globalThis.localStorage;
}

function loadEvents(): AppEvent[] {
  const store = storage();
  if (store === null) return [];
  try {
    return parseEvents(store.getItem(EVENT_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** 写盘失败（配额满 / 隐私模式）不阻断内存态：事件仍可本次会话查看。 */
function saveEvents(items: ReadonlyArray<AppEvent>): void {
  const store = storage();
  if (store === null) return;
  try {
    store.setItem(EVENT_STORAGE_KEY, serializeEvents(items));
  } catch {
    // 静默失败会让用户以为事件已保存；这里不影响主流程，由下次成功写入覆盖。
  }
}

export const useEventStore = create<EventStoreState>()((set) => ({
  items: loadEvents(),
  open: false,
  readFilter: 'all',
  categoryFilter: 'all',
  push: (input) =>
    set((state) => {
      const items = addEvent(state.items, input, Date.now());
      saveEvents(items);
      return { items };
    }),
  markRead: (id) =>
    set((state) => {
      const items = markRead(state.items, id);
      saveEvents(items);
      return { items };
    }),
  markAllRead: () =>
    set((state) => {
      const items = markAllRead(state.items);
      saveEvents(items);
      return { items };
    }),
  clear: () =>
    set(() => {
      saveEvents([]);
      return { items: [] };
    }),
  openCard: () => set({ open: true }),
  closeCard: () => set({ open: false }),
  toggleCard: () => set((state) => ({ open: !state.open })),
  setReadFilter: (readFilter) => set({ readFilter }),
  setCategoryFilter: (categoryFilter) => set({ categoryFilter }),
}));

/** 非 React 上下文（store 外部、命令回调）可直接记事件。 */
export function recordEvent(input: EventInput): void {
  useEventStore.getState().push(input);
}

export function unreadEventCount(): number {
  return countUnread(useEventStore.getState().items);
}
