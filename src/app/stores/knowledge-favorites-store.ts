/**
 * 知识库收藏夹：按 vault root 隔离的路径集合，写入 localStorage。
 *
 * 只保存路径，不复制文件；文档移动时同步改前缀，避免收藏失效。
 */
import { create } from 'zustand';

export const FAVORITES_STORAGE_KEY = 'ember.knowledge.favorites';

type FavoritesByRoot = Record<string, readonly string[]>;

function readAll(): FavoritesByRoot {
  try {
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return {};
    const result: Record<string, string[]> = {};
    for (const [root, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      result[root] = value.filter((item): item is string => typeof item === 'string');
    }
    return result;
  } catch {
    return {};
  }
}

const stored: FavoritesByRoot = { ...readAll() };

function persist(root: string, paths: Iterable<string>): void {
  stored[root] = [...paths];
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    /* 本次会话内仍生效 */
  }
}

export interface FavoritesState {
  readonly root: string;
  readonly paths: ReadonlySet<string>;
  readonly setRoot: (root: string) => void;
  readonly add: (path: string) => void;
  readonly remove: (path: string) => void;
  /** 文档移动后重写前缀，保留收藏关系。 */
  readonly rename: (from: string, to: string) => void;
}

export const useFavoritesStore = create<FavoritesState>()((set, get) => ({
  root: '',
  paths: new Set(),
  setRoot: (root) => set({ root, paths: new Set(stored[root] ?? []) }),
  add: (path) => {
    const { root, paths } = get();
    if (path === '' || paths.has(path)) return;
    const next = new Set(paths);
    next.add(path);
    persist(root, next);
    set({ paths: next });
  },
  remove: (path) => {
    const { root, paths } = get();
    if (!paths.has(path)) return;
    const next = new Set(paths);
    next.delete(path);
    persist(root, next);
    set({ paths: next });
  },
  rename: (from, to) => {
    const { root, paths } = get();
    if (from === to) return;
    let changed = false;
    const next = new Set<string>();
    for (const path of paths) {
      if (path === from) {
        next.add(to);
        changed = true;
      } else if (path.startsWith(`${from}/`)) {
        next.add(`${to}${path.slice(from.length)}`);
        changed = true;
      } else {
        next.add(path);
      }
    }
    if (!changed) return;
    persist(root, next);
    set({ paths: next });
  },
}));