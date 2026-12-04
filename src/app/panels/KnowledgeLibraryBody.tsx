/**
 * 统一知识库内容体（底部抽屉）：左分类 / 右内容。
 *
 * 条目来自 features/knowledge/library-model 的派生合并（文档 / 画布 / 媒体同一清单），
 * 本组件只做渲染与打开动作；抽屉外壳、热区与高度拖拽由 KnowledgeDrawer 负责。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { getViewport, openWindow } from '../../windows/use-window-manager.ts';
import { EDITOR_WINDOW_CONTENT } from '../../windows/content-types.ts';
import { useDocSessionStore } from '../stores/doc-session-store.ts';
import { useCoreSessionStore } from '../stores/core-session-store.ts';
import { useVaultIndexStore } from '../stores/vault-index-store.ts';
import { useCanvasSessionStore } from '../stores/canvas-session-store.ts';
import { pushNotice } from '../stores/notice-store.ts';
import { useLibraryDataStore } from '../stores/library-data-store.ts';
import { useKnowledgeDrawerStore } from '../stores/knowledge-drawer-store.ts';
import { useFavoritesStore } from '../stores/knowledge-favorites-store.ts';
import { moveDocToFolder } from './knowledge-move.ts';
import { formatTime } from '../../features/media/media-format.ts';
import {
  buildLibraryItems, countByKind, filterLibrary, groupLibraryItems,
  LIBRARY_FILTER_LABELS, LIBRARY_FILTERS, LIBRARY_KIND_LABELS, searchLibrary,
  type LibraryFilter, type LibraryItem, type LibraryItemKind,
} from '../../features/knowledge/library-model.ts';
import { mediaUrlForPath } from '../canvas/node-layout.ts';
import { openMediaReader } from '../canvas/open-media-reader.ts';
import { MediaImagePreview } from './media/MediaImagePreview.tsx';
import { DeleteConfirmDialog } from './media/DeleteConfirmDialog.tsx';
import {
  cleanupOrphanReadings,
  deleteMediaEntry,
  importMediaFiles,
} from './media/media-actions.ts';
import { hashFromMediaPath } from '../../core/media-kind.ts';
import { formatUnknownError } from '../../core/errors.ts';
import { vaultApi } from '../../data/app-api.ts';
import { startFileDrag } from '../dnd/tauri-file-drag.ts';
import { DND_MIME, serializePayload, type DndPayload } from '../dnd/index.ts';
import { createCanvasSession } from '../canvas/canvas-open.ts';
import {
  beginPointerDragSession,
  dispatchPointerDragDrop,
  droppedPointerDrag,
  movePointerDragSession,
  type PointerDragPayload,
  type PointerDragSession,
} from '../dnd/pointer-drag.ts';
import { Icon } from '../../ui/icon.tsx';
import styles from './knowledge-library.module.css';

type PreviewKind = 'image' | 'audio' | 'video';

interface PreviewTarget {
  readonly path: string;
  readonly kind: PreviewKind;
}

interface DeleteTarget {
  readonly path: string;
  readonly title: string;
  readonly kind: LibraryItemKind;
  readonly hash: string | undefined;
  readonly annotationCount: number;
}

type LibraryLocation =
  | { readonly kind: 'folder'; readonly dir: string }
  | { readonly kind: 'favorites' };

interface DragPayload {
  readonly path: string;
  readonly kind: LibraryItemKind;
}

const LIBRARY_DRAG_MIME = 'application/x-ember-library';
const SIDE_STORAGE_KEY = 'ember.knowledge.sidebar';

function readSideOpen(): boolean {
  try {
    return localStorage.getItem(SIDE_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function writeSideOpen(open: boolean): void {
  try {
    localStorage.setItem(SIDE_STORAGE_KEY, open ? '1' : '0');
  } catch {
    /* 仅本次会话 */
  }
}

function readDragPayload(event: ReactDragEvent): DragPayload | null {
  try {
    const raw = event.dataTransfer.getData(LIBRARY_DRAG_MIME);
    if (raw === '') return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return null;
    const { path, kind } = parsed as { path?: unknown; kind?: unknown };
    if (typeof path !== 'string' || path === '') return null;
    return { path, kind: typeof kind === 'string' ? (kind as LibraryItemKind) : 'doc' };
  } catch {
    return null;
  }
}

/** 2026-12-02：WKWebView 不发起 HTML5 拖拽，卡片改用指针通道拖入画布。 */
function pointerPayloadOf(item: LibraryItem): PointerDragPayload | null {
  if (item.path === '' || item.kind === 'canvas') return null;
  return item.kind === 'doc'
    ? { kind: 'doc', path: item.path }
    : { kind: 'media', path: item.path };
}

/** 库根 + 相对路径 → 系统绝对路径（拖到桌面时使用）。 */
function absoluteLibraryPath(root: string, relative: string): string {
  if (root === '' || relative === '') return '';
  const sep = root.includes('\\') ? '\\' : '/';
  return root.endsWith(sep) ? `${root}${relative}` : `${root}${sep}${relative}`;
}

/** 文档 / 画布来自库索引，媒体条目来自媒体索引；三类都允许删除。 */
function isDeletableItem(item: LibraryItem): boolean {
  return item.path !== '';
}

function KindIcon({ kind }: { readonly kind: LibraryItemKind }) {
  switch (kind) {
    case 'doc':
      return (
        <Icon size={16}>
          <path d="M6 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1.5-1.5Z" />
          <path d="M13 3.5V9h5" />
          <path d="M8.5 13h7M8.5 16.5h5" />
        </Icon>
      );
    case 'canvas':
      return (
        <Icon size={16}>
          <rect x="3" y="3" width="7" height="6" rx="1.5" />
          <rect x="14" y="15" width="7" height="6" rx="1.5" />
          <path d="M10 6h4a3 3 0 0 1 3 3v6M7 9v4a3 3 0 0 0 3 3h4" />
        </Icon>
      );
    case 'image':
      return (
        <Icon size={16}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="8.5" cy="9" r="1.5" />
          <path d="m4 17 5-5 4 4 3-3 4 4" />
        </Icon>
      );
    case 'audio':
      return (
        <Icon size={16}>
          <path d="M9 17V6l10-2v11" />
          <circle cx="6.5" cy="18" r="2.5" />
          <circle cx="16.5" cy="16" r="2.5" />
        </Icon>
      );
    case 'video':
      return (
        <Icon size={16}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m10 9 5 3-5 3Z" />
        </Icon>
      );
    case 'media-doc':
      return (
        <Icon size={16}>
          <path d="M12 6.5C10.5 5 8.5 4.5 6 4.5H4v14h2c2.5 0 4.5.5 6 2 1.5-1.5 3.5-2 6-2h2v-14h-2c-2.5 0-4.5.5-6 2Z" />
          <path d="M12 6.5v14" />
        </Icon>
      );
  }
}

function itemMeta(item: LibraryItem): string {
  const date = item.updatedAt > 0 ? ` · ${formatTime(item.updatedAt).slice(0, 10)}` : '';
  if (item.kind === 'doc') return `${item.group === '' ? '根目录' : item.group}${date}`;
  return `${LIBRARY_KIND_LABELS[item.kind]}${date}`;
}

const ALL_ICON = (
  <Icon size={16}>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </Icon>
);

const MEDIA_ICON = (
  <Icon size={16}>
    <rect x="3" y="4" width="18" height="13" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.4" />
    <path d="m4.5 15 4.5-4.5 4 4 2.5-2.5 4 3.5" />
    <path d="M7.5 20.5h9" />
  </Icon>
);

const IMPORT_ICON = (
  <Icon size={14}>
    <path d="M12 4v10" />
    <path d="m7.5 9.5 4.5 4.5 4.5-4.5" />
    <path d="M4.5 19.5h15" />
  </Icon>
);

const REFRESH_ICON = (
  <Icon size={14}>
    <path d="M19 12a7 7 0 1 1-2-4.9" />
    <path d="M19 4.5V9h-4.5" />
  </Icon>
);

const SIDE_ICON = (
  <Icon size={16}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </Icon>
);

const FOLDER_ICON = (
  <Icon size={16}>
    <path d="M3.5 6.5a2 2 0 0 1 2-2h3l1.5 2h8.5a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
  </Icon>
);

const STAR_ICON = (
  <Icon size={16}>
    <path d="m12 3.8 2.5 5.1 5.6.8-4 3.9.9 5.5-5-2.6-5 2.6.9-5.5-4-3.9 5.6-.8Z" />
  </Icon>
);

/** 分类图标：全部 / 媒体有聚合图标，其余复用条目类型图标。 */
function FilterIcon({ filter }: { readonly filter: LibraryFilter }) {
  if (filter === 'all') return ALL_ICON;
  if (filter === 'media') return MEDIA_ICON;
  return <KindIcon kind={filter} />;
}

interface LibraryCardProps {
  readonly item: LibraryItem;
  readonly thumbBroken: boolean;
  readonly onThumbBroken: (path: string) => void;
  readonly onOpen: (item: LibraryItem) => void;
  readonly onDragStart: (event: ReactDragEvent, item: LibraryItem) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, item: LibraryItem) => void;
}

function LibraryCard({
  item,
  thumbBroken,
  onThumbBroken,
  onOpen,
  onDragStart,
  onPointerDown,
}: LibraryCardProps) {
  const showThumb = item.thumbnailPath !== null && !thumbBroken;
  return (
    <button
      type="button"
      className={styles.card}
      title={item.path === '' ? item.title : item.path}
      draggable={item.path !== ''}
      onDragStart={(event) => onDragStart(event, item)}
      onPointerDown={(event) => onPointerDown(event, item)}
      onClick={() => onOpen(item)}
    >
      <span className={styles.cardThumb} data-kind={item.kind}>
        {showThumb ? (
          <img
            className={styles.thumbImg}
            src={mediaUrlForPath(item.thumbnailPath ?? '')}
            alt=""
            loading="lazy"
            draggable={false}
            onError={() => onThumbBroken(item.thumbnailPath ?? '')}
          />
        ) : (
          <KindIcon kind={item.kind} />
        )}
      </span>
      <span className={styles.cardTitle}>{item.title}</span>
      <span className={styles.cardMeta}>{itemMeta(item)}</span>
    </button>
  );
}

export function KnowledgeLibraryBody() {
  const docs = useVaultIndexStore((state) => state.index.docs);
  const listCanvases = useCanvasSessionStore((state) => state.listCanvases);
  const openCanvas = useCanvasSessionStore((state) => state.openCanvas);
  const saveCanvas = useCanvasSessionStore((state) => state.saveCanvas);
  const canvases = useCanvasSessionStore((state) => state.canvases);
  const setCanvases = useCanvasSessionStore((state) => state.setCanvases);
  const setListError = useCanvasSessionStore((state) => state.setListError);
  const setActiveCanvasId = useCanvasSessionStore((state) => state.setActiveCanvasId);
  const setMode = useCanvasSessionStore((state) => state.setMode);

  const media = useLibraryDataStore((state) => state.media);
  const reading = useLibraryDataStore((state) => state.reading);
  const mediaStatus = useLibraryDataStore((state) => state.status);
  const mediaError = useLibraryDataStore((state) => state.error);
  const loadLibraryData = useLibraryDataStore((state) => state.load);

  const filter = useKnowledgeDrawerStore((state) => state.filter);
  const setFilter = useKnowledgeDrawerStore((state) => state.setFilter);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<ReadonlySet<string>>(() => new Set());
  const [importing, setImporting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [creatingDoc, setCreatingDoc] = useState(false);
  const dragSessionRef = useRef<PointerDragSession | null>(null);
  const dragTitleRef = useRef('');
  const suppressClickRef = useRef(false);
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number; title: string } | null>(null);
  const [cleanupAnnotations, setCleanupAnnotations] = useState(false);
  const [orphanBusy, setOrphanBusy] = useState(false);
  const [retryingMedia, setRetryingMedia] = useState(false);
  const root = useCoreSessionStore((state) => state.identity?.root ?? '');
  const favoritePaths = useFavoritesStore((state) => state.paths);
  const setFavoritesRoot = useFavoritesStore((state) => state.setRoot);
  const addFavorite = useFavoritesStore((state) => state.add);
  const removeFavorite = useFavoritesStore((state) => state.remove);
  const [location, setLocation] = useState<LibraryLocation | null>(null);
  const [sideOpen, setSideOpen] = useState(readSideOpen);
  const [dropDir, setDropDir] = useState<string | null>(null);
  const [favoriteDrop, setFavoriteDrop] = useState(false);

  useEffect(() => setFavoritesRoot(root), [root, setFavoritesRoot]);

  // 媒体索引 + 阅读摘要：与侧栏投影共用缓存；摘要失败不阻塞清单。
  useEffect(() => {
    if (mediaStatus === 'idle') void loadLibraryData();
  }, [mediaStatus, loadLibraryData]);

  // 画布清单在窗口打开时刷新一次，避免依赖侧栏的加载时序。
  useEffect(() => {
    let live = true;
    void listCanvases()
      .then((list) => {
        if (!live) return;
        setCanvases(list);
        setListError(null);
      })
      .catch((error: unknown) => {
        if (live) setListError(formatUnknownError(error, '未知错误'));
      });
    return () => {
      live = false;
    };
  }, [listCanvases, setCanvases, setListError]);

  const items = useMemo(
    () => buildLibraryItems({ docs, canvases, media, reading }),
    [docs, canvases, media, reading],
  );
  const scopedItems = useMemo(() => {
    if (location === null) return items;
    if (location.kind === 'favorites') {
      return items.filter((item) => item.path !== '' && favoritePaths.has(item.path));
    }
    return items.filter((item) => item.kind === 'doc' && item.group === location.dir);
  }, [items, location, favoritePaths]);
  const counts = useMemo(() => countByKind(scopedItems), [scopedItems]);
  const groups = useMemo(
    () => groupLibraryItems(searchLibrary(filterLibrary(scopedItems, filter), query)),
    [scopedItems, filter, query],
  );
  const visibleCount = useMemo(
    () => groups.reduce((total, group) => total + group.items.length, 0),
    [groups],
  );
  const folderRows = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      if (item.kind !== 'doc') continue;
      map.set(item.group, (map.get(item.group) ?? 0) + 1);
    }
    return [...map.entries()]
      .sort(([left], [right]) => {
        if (left === right) return 0;
        if (left === '') return -1;
        if (right === '') return 1;
        return left < right ? -1 : 1;
      })
      .map(([dir, count]) => ({ dir, count }));
  }, [items]);
  const favoriteCount = useMemo(
    () => items.filter((item) => item.path !== '' && favoritePaths.has(item.path)).length,
    [items, favoritePaths],
  );
  const orphans = useMemo(
    () => reading.filter((summary) => summary.orphan),
    [reading],
  );
  const activeRailIndex = Math.max(0, LIBRARY_FILTERS.indexOf(filter));

  /** 导入外部文件：选择器 → 逐个入库 → 刷新共享数据源。 */
  const handleImport = useCallback((): void => {
    if (importing) return;
    setImporting(true);
    setActionError(null);
    void importMediaFiles()
      .then(async (result) => {
        if (result.failures.length > 0) {
          setActionError(result.failures.join('；'));
        } else if (result.imported > 0) {
          pushNotice(`已导入 ${result.imported} 个文件`, 'info');
        }
        await loadLibraryData();
      })
      .catch((error: unknown) => {
        setActionError(`导入失败：${formatUnknownError(error, '未知错误')}`);
      })
      .finally(() => setImporting(false));
  }, [importing, loadLibraryData]);

  const handleRefresh = useCallback((): void => {
    setActionError(null);
    void loadLibraryData();
  }, [loadLibraryData]);

  const handleRetryMedia = useCallback((): void => {
    setRetryingMedia(true);
    void loadLibraryData().finally(() => setRetryingMedia(false));
  }, [loadLibraryData]);

  const handleLocationChange = useCallback(
    (next: LibraryLocation | null): void => {
      setLocation(next);
      setFilter('all');
      setPreview(null);
    },
    [setFilter],
  );

  const handleCardPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, item: LibraryItem): void => {
      if (event.button !== 0) return;
      const payload = pointerPayloadOf(item);
      if (payload === null) return;
      dragTitleRef.current = item.title;
      dragSessionRef.current = beginPointerDragSession(payload, event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    },
    [],
  );

  // 抽屉可能在拖拽途中收起并卸载卡片；用 window 监听保证 pointerup 仍能派发落点。
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const session = dragSessionRef.current;
      if (session === null) return;
      const next = movePointerDragSession(session, event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
      if (next === null) return;
      dragSessionRef.current = next;
      if (next.phase !== 'dragging') return;
      suppressClickRef.current = true;
      setDragGhost({ x: event.clientX, y: event.clientY, title: dragTitleRef.current });
    };
    const onUp = (event: PointerEvent): void => {
      const session = dragSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) return;
      const payload = droppedPointerDrag(session, event.pointerId);
      dragSessionRef.current = null;
      setDragGhost(null);
      if (payload !== null) {
        dispatchPointerDragDrop({ payload, clientX: event.clientX, clientY: event.clientY });
      }
    };
    const onCancel = (event: PointerEvent): void => {
      if (dragSessionRef.current?.pointerId !== event.pointerId) return;
      dragSessionRef.current = null;
      setDragGhost(null);
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
  }, []);

  const handleCardDragStart = useCallback((event: ReactDragEvent, item: LibraryItem): void => {
    if (item.path === '') {
      event.preventDefault();
      return;
    }
    // 2026-12-02 修复：拖进画布时不再并发启动系统拖拽（会与 HTML5 拖拽冲突导致闪退）。
    // 拖到桌面改用卡片左上角的专用手柄，见卡片上的「拖到桌面」按钮。
    event.dataTransfer.setData(
      LIBRARY_DRAG_MIME,
      JSON.stringify({ path: item.path, kind: item.kind }),
    );
    // 2026-12-02 修复：画布落点只认共享 DND 协议；库内拖拽另走 LIBRARY_DRAG_MIME。
    const dndPayload: DndPayload | null =
      item.kind === 'doc'
        ? { kind: 'doc', path: item.path }
        : item.kind === 'canvas'
          ? null
          : { kind: 'media', path: item.path };
    if (dndPayload !== null) {
      event.dataTransfer.setData(DND_MIME, serializePayload(dndPayload));
    }
    event.dataTransfer.effectAllowed = 'copyMove';
  }, []);

  const handleFolderDrop = useCallback((event: ReactDragEvent, dir: string): void => {
    event.preventDefault();
    setDropDir(null);
    const payload = readDragPayload(event);
    if (payload === null) return;
    if (payload.kind !== 'doc') {
      pushNotice('只有文档可以移动到文件夹', 'warning');
      return;
    }
    void moveDocToFolder(payload.path, dir);
  }, []);

  const handleFavoriteDrop = useCallback(
    (event: ReactDragEvent): void => {
      event.preventDefault();
      setFavoriteDrop(false);
      const payload = readDragPayload(event);
      if (payload === null) return;
      if (favoritePaths.has(payload.path)) {
        removeFavorite(payload.path);
        pushNotice('已从收藏夹移除', 'info');
      } else {
        addFavorite(payload.path);
        pushNotice('已加入收藏夹', 'info');
      }
    },
    [favoritePaths, addFavorite, removeFavorite],
  );

  const handleToggleSide = useCallback((): void => {
    setSideOpen((current) => {
      const next = !current;
      writeSideOpen(next);
      return next;
    });
  }, []);

  const handleRequestDelete = useCallback(
    (item: LibraryItem): void => {
      const hash = hashFromMediaPath(item.path) ?? undefined;
      setCleanupAnnotations(false);
      setDeleteTarget({
        path: item.path,
        title: item.title,
        kind: item.kind,
        hash,
        annotationCount:
          hash === undefined ? 0 : (reading.find((summary) => summary.hash === hash)?.annotationCount ?? 0),
      });
    },
    [reading],
  );

  const handleConfirmDelete = useCallback((): void => {
    if (deleteTarget === null || deleting) return;
    setDeleting(true);
    setActionError(null);
    void (async () => {
      try {
        if (deleteTarget.kind === 'doc') {
          await vaultApi.remove(deleteTarget.path);
          await useVaultIndexStore.getState().reconcilePaths([deleteTarget.path]);
          pushNotice('文章已移入回收站', 'info');
          await loadLibraryData();
        } else if (deleteTarget.kind === 'canvas') {
          await vaultApi.remove(deleteTarget.path);
          const list = await listCanvases();
          setCanvases(list);
          pushNotice('画布已移入回收站', 'info');
        } else {
          const result = await deleteMediaEntry(
            deleteTarget.path,
            deleteTarget.hash,
            cleanupAnnotations,
          );
          pushNotice(
            result.via === 'system' ? '已移入系统回收站' : '已移入库内回收站',
            'info',
          );
          if (result.cleanupFailed) {
            pushNotice('媒体已删除，但阅读标注清理失败，可稍后重试', 'error');
          }
          await loadLibraryData();
        }
        if (preview?.path === deleteTarget.path) setPreview(null);
        setDeleteTarget(null);
      } catch (error: unknown) {
        setActionError(`删除失败：${formatUnknownError(error, '未知错误')}`);
      } finally {
        setDeleting(false);
      }
    })();
  }, [deleteTarget, deleting, cleanupAnnotations, preview, loadLibraryData, listCanvases, setCanvases]);

  const handleNewDoc = useCallback((): void => {
    if (creatingDoc) return;
    setCreatingDoc(true);
    const taken = new Set(docs.keys());
    let rel = '未命名.md';
    for (let n = 2; taken.has(rel); n += 1) rel = `未命名 ${n}.md`;
    void useDocSessionStore
      .getState()
      .createDoc(rel)
      .then(async (result) => {
        if (!result.ok) {
          setActionError(`新建文章失败：${result.message}`);
          return;
        }
        openWindow(result.rel, EDITOR_WINDOW_CONTENT, getViewport());
        await loadLibraryData();
      })
      .catch((error: unknown) => {
        setActionError(`新建文章失败：${formatUnknownError(error, '未知错误')}`);
      })
      .finally(() => setCreatingDoc(false));
  }, [creatingDoc, docs, loadLibraryData]);

  /** 2026-12-02：画布分类下的「+」新建画布，而不是新建文章。 */
  const handleNewCanvas = useCallback((): void => {
    if (creatingDoc) return;
    setCreatingDoc(true);
    const taken = new Set(canvases.map((entry) => entry.id));
    let id = 'untitled';
    for (let n = 2; taken.has(id); n += 1) id = `untitled-${n}`;
    void createCanvasSession(id, { open: openCanvas, save: saveCanvas })
      .then(async (result) => {
        if (result.kind === 'failed') {
          setActionError(`新建画布失败：${result.message}`);
          return;
        }
        setCanvases(await listCanvases());
        setListError(null);
        setActiveCanvasId(id);
        setMode('canvas');
      })
      .catch((error: unknown) => {
        setActionError(`新建画布失败：${formatUnknownError(error, '未知错误')}`);
      })
      .finally(() => setCreatingDoc(false));
  }, [
    creatingDoc,
    canvases,
    openCanvas,
    saveCanvas,
    listCanvases,
    setCanvases,
    setListError,
    setActiveCanvasId,
    setMode,
  ]);

  const handleCleanupOrphans = useCallback((): void => {
    if (orphans.length === 0 || orphanBusy) return;
    setOrphanBusy(true);
    setActionError(null);
    void cleanupOrphanReadings(orphans.map((summary) => summary.hash))
      .then(async (failures) => {
        if (failures > 0) setActionError(`有 ${failures} 条孤立记录清理失败，可稍后重试`);
        await loadLibraryData();
      })
      .finally(() => setOrphanBusy(false));
  }, [orphans, orphanBusy, loadLibraryData]);

  const markBroken = useCallback((path: string): void => {
    setBrokenThumbs((prev) => {
      if (path === '' || prev.has(path)) return prev;
      const next = new Set(prev);
      next.add(path);
      return next;
    });
  }, []);

  // 预览遮罩：Esc 关闭（图片预览组件本身不监听键盘）。
  useEffect(() => {
    if (preview === null) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPreview(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [preview]);

  const handleOpen = useCallback(
    (item: LibraryItem): void => {
      // 指针拖拽结束后的 click 不打开条目。
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      switch (item.kind) {
        case 'doc':
          openWindow(item.path, EDITOR_WINDOW_CONTENT, getViewport());
          return;
        case 'canvas':
          setActiveCanvasId(item.id.replace(/^canvas:/, ''));
          setMode('canvas');
          return;
        case 'image':
        case 'audio':
        case 'video':
          setPreview({ path: item.path, kind: item.kind });
          return;
        case 'media-doc':
          void openMediaReader(item.path, item.title).then((opened) => {
            if (!opened) pushNotice('媒体索引中找不到该文档，可能在外部被移除', 'error');
          });
          return;
      }
    },
    [setActiveCanvasId, setMode],
  );

  const handleRailClick = (next: LibraryFilter): void => {
    setFilter(next);
    setPreview(null);
  };

  const handleScrimClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) setPreview(null);
  };

  // 2026-12-02：画布分类下「+」新建画布；其它分类保持新建文章。
  const newCanvasMode = filter === 'canvas';
  const handleNewCard = newCanvasMode ? handleNewCanvas : handleNewDoc;
  const newCardLabel = creatingDoc ? '创建中…' : newCanvasMode ? '新建画布' : '新建文章';

  return (
    <div className={styles.body}>
      <div className={styles.header}>
        <button
          type="button"
          className={styles.sideToggle}
          aria-pressed={sideOpen}
          title={sideOpen ? '收起左侧栏' : '展开左侧栏'}
          onClick={handleToggleSide}
        >
          {SIDE_ICON}
        </button>
        <div className={styles.railShell}>
          <div className={styles.rail} role="tablist" aria-label="知识库分类">
            <span
              className={styles.railThumb}
              aria-hidden="true"
              style={{
                width: `calc((100% - 4px) / ${LIBRARY_FILTERS.length})`,
                transform: `translateX(${activeRailIndex * 100}%)`,
              }}
            />
            {LIBRARY_FILTERS.map((entry) => (
              <button
                key={entry}
                type="button"
                role="tab"
                aria-selected={filter === entry}
                className={filter === entry ? `${styles.railButton} ${styles.railActive}` : styles.railButton}
                onClick={() => handleRailClick(entry)}
              >
                <FilterIcon filter={entry} />
                <span>{LIBRARY_FILTER_LABELS[entry]}</span>
                <span className={styles.railCount}>{counts[entry]}</span>
              </button>
            ))}
          </div>
        </div>

        <div className={styles.toolbar}>
          <input
            type="search"
            className={styles.search}
            aria-label="搜索知识库"
            placeholder="搜索标题或路径"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span className={styles.resultCount}>{visibleCount} 项</span>
          <button
            type="button"
            className={styles.toolButton}
            onClick={handleImport}
            disabled={importing}
          >
            {IMPORT_ICON}
            {importing ? '导入中…' : '导入'}
          </button>
          <button type="button" className={styles.toolButton} onClick={handleRefresh} disabled={importing || mediaStatus === 'loading'}>
            {REFRESH_ICON}
            刷新
          </button>
        </div>
      </div>

      <div className={styles.workspace}>
        {sideOpen ? (
          <aside className={styles.side} aria-label="位置与收藏">
            <div className={styles.sideSection}>
              <span className={styles.sideTitle}>位置</span>
              <button
                type="button"
                className={location === null ? `${styles.sideRow} ${styles.sideRowActive}` : styles.sideRow}
                onClick={() => handleLocationChange(null)}
              >
                {ALL_ICON}
                <span className={styles.sideLabel}>全部</span>
                <span className={styles.sideCount}>{items.length}</span>
              </button>
              {folderRows.map(({ dir, count }) => (
                <button
                  key={dir === '' ? '__root__' : dir}
                  type="button"
                  className={
                    location?.kind === 'folder' && location.dir === dir
                      ? `${styles.sideRow} ${styles.sideRowActive}`
                      : styles.sideRow
                  }
                  data-drop={dropDir === dir ? 'true' : undefined}
                  onClick={() => handleLocationChange({ kind: 'folder', dir })}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    setDropDir(dir);
                  }}
                  onDragLeave={() => setDropDir((current) => (current === dir ? null : current))}
                  onDrop={(event) => handleFolderDrop(event, dir)}
                >
                  {FOLDER_ICON}
                  <span className={styles.sideLabel}>{dir === '' ? '根目录' : dir}</span>
                  <span className={styles.sideCount}>{count}</span>
                </button>
              ))}
            </div>
            <div className={styles.sideSection}>
              <span className={styles.sideTitle}>收藏</span>
              <button
                type="button"
                className={
                  location?.kind === 'favorites'
                    ? `${styles.sideRow} ${styles.sideRowActive}`
                    : styles.sideRow
                }
                data-drop={favoriteDrop ? 'true' : undefined}
                onClick={() => handleLocationChange({ kind: 'favorites' })}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'copy';
                  setFavoriteDrop(true);
                }}
                onDragLeave={() => setFavoriteDrop(false)}
                onDrop={handleFavoriteDrop}
              >
                {STAR_ICON}
                <span className={styles.sideLabel}>收藏夹</span>
                <span className={styles.sideCount}>{favoriteCount}</span>
              </button>
            </div>
            <p className={styles.sideHint}>文档拖到文件夹可移动；任意条目拖到收藏夹可收藏。</p>
          </aside>
        ) : null}

        <section className={styles.main} role="tabpanel" aria-label={LIBRARY_FILTER_LABELS[filter]}>
        {actionError !== null ? (
          <p className={styles.error} role="alert">
            {actionError}
          </p>
        ) : null}

        {orphans.length > 0 ? (
          <p className={styles.orphanBar} role="status">
            有 {orphans.length} 条孤立阅读记录（原文件已删除）
            <button
              type="button"
              className={styles.toolButton}
              disabled={orphanBusy}
              onClick={handleCleanupOrphans}
            >
              {orphanBusy ? '清理中…' : '清理'}
            </button>
          </p>
        ) : null}

        {mediaError !== null || retryingMedia ? (
          <p className={styles.error} role="alert">
            {retryingMedia ? '正在重新读取媒体索引…' : `媒体索引读取失败：${mediaError ?? ''}`}
            <button type="button" className={styles.toolButton} disabled={mediaStatus === 'loading'} onClick={handleRetryMedia}>
              {mediaStatus === 'loading' ? '重试中…' : '重试'}
            </button>
          </p>
        ) : null}

        <div className={styles.content}>
          {groups.length > 0 ? (
            groups.map((group, groupIndex) => (
              <section key={group.key} className={styles.group} aria-label={group.label}>
                <h3 className={styles.groupTitle}>
                  {group.label}
                  <span className={styles.groupCount}>{group.items.length}</span>
                </h3>
                <ul className={styles.grid}>
                  {groupIndex === 0 ? (
                    <li key="__new_doc__" className={styles.cardItem}>
                      <button
                        type="button"
                        className={styles.newCard}
                        title={newCardLabel}
                        disabled={creatingDoc}
                        onClick={handleNewCard}
                      >
                        <span className={styles.newCardPlus} aria-hidden="true">+</span>
                        <span className={styles.newCardLabel}>
                          {newCardLabel}
                        </span>
                      </button>
                    </li>
                  ) : null}
                  {group.items.map((item) => (
                    <li key={item.id} className={styles.cardItem}>
                      <LibraryCard
                        item={item}
                        thumbBroken={item.thumbnailPath !== null && brokenThumbs.has(item.thumbnailPath)}
                        onThumbBroken={markBroken}
                        onOpen={handleOpen}
                        onDragStart={handleCardDragStart}
                        onPointerDown={handleCardPointerDown}
                      />
                      {item.path !== '' ? (
                        <button
                          type="button"
                          className={styles.cardDragOut}
                          title="拖到桌面"
                          aria-label={`拖到桌面 ${item.title}`}
                          draggable={false}
                          onPointerDown={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            const absolute = absoluteLibraryPath(root, item.path);
                            if (absolute !== '') void startFileDrag(absolute);
                          }}
                        >
                          <Icon size={12}>
                            <path d="M7.5 2.5h3v3M10.5 2.5 6 7" />
                            <path d="M5.5 5.5H2.8A.8.8 0 0 0 2 6.3v4.9c0 .4.4.8.8.8h4.9c.4 0 .8-.4.8-.8V8.5" />
                          </Icon>
                        </button>
                      ) : null}
                      {isDeletableItem(item) ? (
                        <button
                          type="button"
                          className={styles.cardDelete}
                          title="删除"
                          aria-label={`删除 ${item.title}`}
                          onClick={() => handleRequestDelete(item)}
                        >
                          ×
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))
          ) : mediaStatus === 'loading' || mediaStatus === 'idle' ? (
            <p className={styles.hint}>正在读取知识库…</p>
          ) : (
            <div className={styles.emptyNew}>
              <button
                type="button"
                className={styles.newCard}
                title={newCardLabel}
                disabled={creatingDoc}
                onClick={handleNewCard}
              >
                <span className={styles.newCardPlus} aria-hidden="true">+</span>
                <span className={styles.newCardLabel}>
                  {newCardLabel}
                </span>
              </button>
              <p className={styles.hint}>
                {scopedItems.length === 0
                  ? location?.kind === 'favorites'
                    ? '收藏夹还是空的，把条目拖到左侧「收藏夹」即可。'
                    : location?.kind === 'folder'
                      ? '这个文件夹里还没有文档。'
                      : '知识库还是空的，先写一篇文档或导入一个文件。'
                  : '没有匹配的条目。'}
              </p>
            </div>
          )}
        </div>
        </section>
      </div>

      {preview?.kind === 'image' ? (
        <MediaImagePreview path={preview.path} onClose={() => setPreview(null)} />
      ) : null}
      {preview !== null && preview.kind !== 'image' ? (
        <div className={styles.previewScrim} role="presentation" onClick={handleScrimClick}>
          {preview.kind === 'audio' ? (
            <audio className={styles.previewAudio} controls autoPlay src={mediaUrlForPath(preview.path)} />
          ) : (
            <video className={styles.previewVideo} controls autoPlay src={mediaUrlForPath(preview.path)} />
          )}
        </div>
      ) : null}

      {deleteTarget !== null ? (
        <DeleteConfirmDialog
          path={deleteTarget.path}
          deleting={deleting}
          title={
            deleteTarget.kind === 'doc'
              ? '确认删除文章'
              : deleteTarget.kind === 'canvas'
                ? '确认删除画布'
                : '确认删除媒体'
          }
          message={
            deleteTarget.kind === 'doc'
              ? `确认删除「${deleteTarget.title}」？文件将移入回收站。`
              : deleteTarget.kind === 'canvas'
                ? `确认删除画布「${deleteTarget.title}」？将移入回收站。`
                : undefined
          }
          cleanupCount={deleteTarget.kind === 'doc' || deleteTarget.kind === 'canvas' ? 0 : deleteTarget.annotationCount}
          cleanupChecked={cleanupAnnotations}
          onCleanupChange={setCleanupAnnotations}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      ) : null}

      {dragGhost !== null ? (
        <span
          className={styles.dragGhost}
          style={{ left: dragGhost.x, top: dragGhost.y }}
          aria-hidden="true"
        >
          {dragGhost.title}
        </span>
      ) : null}
    </div>
  );
}