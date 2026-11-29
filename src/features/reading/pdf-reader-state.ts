/**
 * PDF 阅读器状态机（零 React / 零 IPC）。
 *
 * 只描述「窗口里能看到什么」；PDF.js 渲染与 reading 记录读写都在外部编排，
 * 通过动作把结果送回这里，保证 UI 组件不各自维护互相打架的布尔量。
 */
import type { ReadingAnnotationV1 } from '../../types/ipc.ts';
import type { PageRect } from '../../core/reading/pdf-anchor.ts';

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 3;
/** 固定比例之间的缩放步进。 */
const ZOOM_STEP = 1.2;
/** 从「适宽」切到固定比例的首档步进：以当前适宽比例为基值，避免直接跳到 120%。 */
const FIT_ZOOM_STEP = 1.1;

export type PdfReaderStatus = 'loading' | 'ready' | 'error';

export interface PdfSelection {
  readonly page: number;
  readonly rects: readonly PageRect[];
  readonly quote: string;
}

export interface PdfReaderError {
  readonly code: string;
  readonly message: string;
}

export interface PdfReaderState {
  readonly status: PdfReaderStatus;
  readonly error: PdfReaderError | null;
  readonly page: number;
  readonly numPages: number;
  /** 固定比例；fitWidth 时仅记录，不直接生效。 */
  readonly scale: number;
  /** 视口宽度对应的适宽比例，由渲染层上报。 */
  readonly fitScale: number;
  readonly fitWidth: boolean;
  readonly sidebarOpen: boolean;
  readonly annotations: readonly ReadingAnnotationV1[];
  readonly selection: PdfSelection | null;
  readonly saving: boolean;
  readonly saveError: string | null;
  readonly dirty: boolean;
}

export type PdfReaderAction =
  | { type: 'LOAD_START' }
  | { type: 'LOAD_OK'; numPages: number; annotations: readonly ReadingAnnotationV1[] }
  | { type: 'LOAD_ERR'; code: string; message: string }
  | { type: 'SET_PAGE'; page: number }
  | { type: 'ZOOM_IN' }
  | { type: 'ZOOM_OUT' }
  | { type: 'SET_SCALE'; scale: number }
  | { type: 'SET_FIT_SCALE'; fitScale: number }
  | { type: 'FIT_WIDTH'; fit: boolean }
  | { type: 'TOGGLE_SIDEBAR' }
  | { type: 'SET_SELECTION'; selection: PdfSelection | null }
  | { type: 'CLEAR_SELECTION' }
  | { type: 'ADD_ANNOTATION'; annotation: ReadingAnnotationV1 }
  | { type: 'UPDATE_NOTE'; id: string; note: string; updatedAt: string }
  | { type: 'DELETE_ANNOTATION'; id: string; deletedAt: string }
  | { type: 'SAVE_START' }
  | { type: 'SAVE_OK' }
  | { type: 'SAVE_ERR'; message: string }
  | { type: 'ANNOTATIONS_REMOTE'; annotations: readonly ReadingAnnotationV1[] };

export function createPdfReaderState(): PdfReaderState {
  return {
    status: 'loading',
    error: null,
    page: 1,
    numPages: 0,
    scale: 1,
    fitScale: 1,
    fitWidth: true,
    sidebarOpen: true,
    annotations: [],
    selection: null,
    saving: false,
    saveError: null,
    dirty: false,
  };
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(scale * 100) / 100));
}

function clampPage(page: number, numPages: number): number {
  const max = Math.max(1, numPages);
  if (!Number.isFinite(page)) return 1;
  return Math.min(max, Math.max(1, Math.round(page)));
}

export function pdfReaderReducer(
  state: PdfReaderState,
  action: PdfReaderAction,
): PdfReaderState {
  switch (action.type) {
    case 'LOAD_START':
      return { ...createPdfReaderState(), sidebarOpen: state.sidebarOpen };
    case 'LOAD_OK':
      return {
        ...state,
        status: 'ready',
        error: null,
        numPages: action.numPages,
        page: clampPage(state.page, action.numPages),
        annotations: action.annotations,
        dirty: false,
      };
    case 'LOAD_ERR':
      return { ...state, status: 'error', error: { code: action.code, message: action.message } };
    case 'SET_PAGE':
      return { ...state, page: clampPage(action.page, state.numPages) };
    case 'ZOOM_IN': {
      const base = state.fitWidth ? state.fitScale : state.scale;
      return {
        ...state,
        scale: clampScale(base * (state.fitWidth ? FIT_ZOOM_STEP : ZOOM_STEP)),
        fitWidth: false,
      };
    }
    case 'ZOOM_OUT': {
      const base = state.fitWidth ? state.fitScale : state.scale;
      return {
        ...state,
        scale: clampScale(base / (state.fitWidth ? FIT_ZOOM_STEP : ZOOM_STEP)),
        fitWidth: false,
      };
    }
    case 'SET_SCALE':
      return { ...state, scale: clampScale(action.scale), fitWidth: false };
    case 'SET_FIT_SCALE':
      return {
        ...state,
        fitScale:
          Number.isFinite(action.fitScale) && action.fitScale > 0
            ? Math.round(action.fitScale * 1000) / 1000
            : 1,
      };
    case 'FIT_WIDTH':
      return { ...state, fitWidth: action.fit };
    case 'TOGGLE_SIDEBAR':
      return { ...state, sidebarOpen: !state.sidebarOpen };
    case 'SET_SELECTION':
      return { ...state, selection: action.selection };
    case 'CLEAR_SELECTION':
      return { ...state, selection: null };
    case 'ADD_ANNOTATION':
      return {
        ...state,
        annotations: [...state.annotations, action.annotation],
        selection: null,
        dirty: true,
      };
    case 'UPDATE_NOTE':
      return {
        ...state,
        annotations: state.annotations.map((annotation) =>
          annotation.id === action.id
            ? { ...annotation, note: action.note, updatedAt: action.updatedAt }
            : annotation,
        ),
        dirty: true,
      };
    case 'DELETE_ANNOTATION':
      // 与 EPUB 统一：写墓碑而不是移除，冲突合并按 updatedAt 让删除赢过旧副本。
      return {
        ...state,
        annotations: state.annotations.map((annotation) =>
          annotation.id === action.id
            ? { ...annotation, deletedAt: action.deletedAt, updatedAt: action.deletedAt }
            : annotation,
        ),
        dirty: true,
      };
    case 'SAVE_START':
      return { ...state, saving: true, saveError: null };
    case 'SAVE_OK':
      return { ...state, saving: false, dirty: false, saveError: null };
    case 'SAVE_ERR':
      return { ...state, saving: false, saveError: action.message };
    case 'ANNOTATIONS_REMOTE':
      return { ...state, annotations: action.annotations, dirty: false };
    default:
      return state;
  }
}