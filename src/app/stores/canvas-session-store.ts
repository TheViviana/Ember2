/**
 * C0-C：画布工作区的会话内 UI 状态、清单缓存与 core 画布动作。
 *
 * 只活在本次会话：不写 localStorage、不写 Core、不跨启动持久化。
 * 组件负责清单刷新时机与启动打开策略；这里只保存结果并薄委托动作。
 */
import { create } from 'zustand';
import type {
  CanvasFlushReport,
  CanvasOpenResult,
  CanvasSaveOptions,
  CanvasSaveSuccess,
} from '../../core/canvas/ports';
import type { CanvasEntryDto } from '../../types/ipc';
import {
  createCanvasEngineRegistry,
  type CanvasEngineRegistry,
} from '../canvas/registry';
import { coreRuntime } from './core-runtime';

export type WorkspaceMode = 'canvas' | 'docs';

export interface CanvasSessionState {
  readonly mode: WorkspaceMode;
  readonly activeCanvasId: string | null;
  readonly canvases: readonly CanvasEntryDto[];
  readonly listError: string | null;
  readonly creating: boolean;
  /** 当前挂载画布引擎的实例注册表；切库时由 core-session 替换。 */
  readonly canvasRegistry: CanvasEngineRegistry;
  readonly setMode: (mode: WorkspaceMode) => void;
  readonly setActiveCanvasId: (id: string | null) => void;
  readonly setCanvases: (canvases: readonly CanvasEntryDto[]) => void;
  readonly setListError: (message: string | null) => void;
  readonly setCreating: (creating: boolean) => void;
  readonly listCanvases: () => Promise<CanvasEntryDto[]>;
  readonly openCanvas: (id: string) => Promise<CanvasOpenResult>;
  readonly saveCanvas: (
    id: string,
    text: string,
    options?: CanvasSaveOptions,
  ) => Promise<CanvasSaveSuccess>;
  readonly flushCanvases: (options?: {
    readonly timeoutMs?: number;
  }) => Promise<CanvasFlushReport>;
  readonly beginCanvasClosing: () => void;
  readonly cancelCanvasClosing: () => void;
}

export const useCanvasSessionStore = create<CanvasSessionState>()((set) => ({
  mode: 'canvas',
  activeCanvasId: null,
  canvases: [],
  listError: null,
  creating: false,
  canvasRegistry: createCanvasEngineRegistry(),
  setMode: (mode) => set({ mode }),
  setActiveCanvasId: (activeCanvasId) => set({ activeCanvasId }),
  setCanvases: (canvases) => set({ canvases }),
  setListError: (listError) => set({ listError }),
  setCreating: (creating) => set({ creating }),
  listCanvases: () => coreRuntime.getCore().canvas.list(),
  openCanvas: (id) => coreRuntime.getCore().canvas.open(id),
  saveCanvas: (id, text, options) => coreRuntime.getCore().canvas.save(id, text, options),
  flushCanvases: (options) => coreRuntime.getCore().canvas.flush(options),
  beginCanvasClosing: () => coreRuntime.getCore().canvas.beginClosing(),
  cancelCanvasClosing: () => coreRuntime.getCore().canvas.cancelClosing(),
}));
