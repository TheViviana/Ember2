/**
 * 浏览入口偏好：目录与画布列（2026-12-22 起是主卡片内的静态列）与底部知识库抽屉。
 *
 * 两者可同时开启，但至少保留一个；写 localStorage，跨启动保留。
 */
import { create } from 'zustand';

export const SURFACES_STORAGE_KEY = 'ember.surfaces';

export interface SurfacePreferences {
  readonly leftPanel: boolean;
  readonly bottomDrawer: boolean;
}

export const DEFAULT_SURFACES: SurfacePreferences = Object.freeze({
  leftPanel: true,
  bottomDrawer: true,
});

export function readSurfacePreferences(): SurfacePreferences {
  try {
    const raw = localStorage.getItem(SURFACES_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as Partial<SurfacePreferences> | null;
      const leftPanel = parsed?.leftPanel !== false;
      const bottomDrawer = parsed?.bottomDrawer !== false;
      // 旧数据 / 手工改坏时至少保留一个入口。
      if (leftPanel || bottomDrawer) return { leftPanel, bottomDrawer };
    }
  } catch {
    /* localStorage 不可用：用默认值 */
  }
  return DEFAULT_SURFACES;
}

function persist(preferences: SurfacePreferences): void {
  try {
    localStorage.setItem(SURFACES_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    /* 隐私模式等：仅本次会话生效 */
  }
}

export interface SurfacesState extends SurfacePreferences {
  readonly setLeftPanel: (enabled: boolean) => void;
  readonly setBottomDrawer: (enabled: boolean) => void;
}

export const useSurfacesStore = create<SurfacesState>()((set, get) => ({
  ...readSurfacePreferences(),
  setLeftPanel: (enabled) => {
    const current = get();
    // 至少保留一个入口。
    if (!enabled && !current.bottomDrawer) return;
    const next = { leftPanel: enabled, bottomDrawer: current.bottomDrawer };
    persist(next);
    set({ leftPanel: enabled });
  },
  setBottomDrawer: (enabled) => {
    const current = get();
    if (!enabled && !current.leftPanel) return;
    const next = { leftPanel: current.leftPanel, bottomDrawer: enabled };
    persist(next);
    set({ bottomDrawer: enabled });
  },
}));