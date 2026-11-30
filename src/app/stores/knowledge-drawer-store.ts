/**
 * 底部知识库抽屉的开关与分类筛选态。
 *
 * 抽屉是单例：热区悬停或设置页请求都能打开它；分类由侧栏 / 抽屉内 tab 共享。
 */
import { create } from 'zustand';
import type { LibraryFilter } from '../../features/knowledge/library-model.ts';

export interface KnowledgeDrawerState {
  readonly open: boolean;
  readonly filter: LibraryFilter;
  /** 打开抽屉；不传分类时保持当前分类。 */
  readonly requestOpen: (filter?: LibraryFilter) => void;
  readonly close: () => void;
  readonly setFilter: (filter: LibraryFilter) => void;
}

export const useKnowledgeDrawerStore = create<KnowledgeDrawerState>()((set) => ({
  open: false,
  filter: 'all',
  requestOpen: (filter) =>
    set((state) => ({ open: true, filter: filter ?? state.filter })),
  close: () => set({ open: false }),
  setFilter: (filter) => set({ filter }),
}));