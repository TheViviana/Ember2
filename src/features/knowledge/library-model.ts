/**
 * 统一知识库条目模型（纯逻辑：零 React / 零 IPC / 零 app / 零 data）。
 *
 * 文档、画布、媒体三路数据在 UI 层合并成同一份条目清单：
 * - 分组全部派生：文档按所在文件夹，画布/媒体按类型，零新增持久化；
 * - 同 path 条目只保留首次出现（文档 → 画布 → 媒体），无 path 的条目按 id 去重；
 * - 排序：updatedAt 降序 → 标题码点升序 → path 升序，跨平台稳定。
 */
import type { DocMeta } from '../../core/vault-index.ts';
import { fileNameFromPath, hashFromMediaPath } from '../../core/media-kind.ts';
import type { CanvasEntryDto, ReadingSummaryDto } from '../../types/ipc.ts';

export type LibraryItemKind = 'doc' | 'canvas' | 'image' | 'audio' | 'video' | 'media-doc';
/** `media` 是聚合筛选器：匹配图片 / 音频 / 视频 / 文档附件四类。 */
export type LibraryFilter = 'all' | 'media' | LibraryItemKind;

/** 聚合「媒体」覆盖的条目类型。 */
const MEDIA_KINDS: ReadonlySet<LibraryItemKind> = new Set<LibraryItemKind>([
  'image',
  'audio',
  'video',
  'media-doc',
]);

export interface LibraryItem {
  readonly id: string;
  readonly kind: LibraryItemKind;
  readonly title: string;
  /** 库内 POSIX 路径；无路径的画布条目为空串。 */
  readonly path: string;
  /** epoch 毫秒；未知为 0（排序沉底）。 */
  readonly updatedAt: number;
  /** 图片缩略图来源路径（媒体库路径）；非图片为 null。 */
  readonly thumbnailPath: string | null;
  /** 文档 = 所在文件夹（根目录为 ''）；其它类型恒为 ''（整类一个分组）。 */
  readonly group: string;
}

/** 媒体条目最小结构（与 features/media 的 MediaEntry 结构兼容，避免跨 feature 依赖）。 */
export interface LibraryMediaSource {
  readonly path: string;
  readonly kind: 'image' | 'audio' | 'video' | 'doc';
  readonly modifiedMs: number;
  readonly hash?: string;
  readonly title?: string;
}

export interface LibrarySources {
  readonly docs?: ReadonlyMap<string, DocMeta>;
  readonly canvases?: readonly CanvasEntryDto[];
  readonly media?: readonly LibraryMediaSource[];
  readonly reading?: readonly ReadingSummaryDto[];
}

/** 筛选器（tab）顺序与文案：全部 / 文档 / 画布 / 媒体 / 图片 / 音频 / 视频 / 文档附件。 */
export const LIBRARY_FILTERS: readonly LibraryFilter[] = Object.freeze([
  'all',
  'doc',
  'canvas',
  'media',
  'image',
  'audio',
  'video',
  'media-doc',
]);

export const LIBRARY_KIND_LABELS: Record<LibraryItemKind, string> = Object.freeze({
  doc: '文档',
  canvas: '画布',
  image: '图片',
  audio: '音频',
  video: '视频',
  'media-doc': '文档附件',
});

export const LIBRARY_FILTER_LABELS: Record<LibraryFilter, string> = Object.freeze({
  all: '全部',
  media: '媒体',
  ...LIBRARY_KIND_LABELS,
});

/** 分组展示顺序：文档最前，随后是画布与各类媒体。 */
const KIND_ORDER: readonly LibraryItemKind[] = Object.freeze([
  'doc',
  'canvas',
  'image',
  'audio',
  'video',
  'media-doc',
]);

const DOC_GROUP_PREFIX = 'doc:';
export const ROOT_GROUP_LABEL = '根目录';

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function safeTime(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/** 文档标题：文件名去掉 `.md` 后缀（与改名输入框口径一致）。 */
function docTitle(path: string): string {
  const name = fileNameFromPath(path);
  return name.replace(/\.md$/i, '') || name;
}

function dirOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

function readingTitles(
  reading: readonly ReadingSummaryDto[] | undefined,
): ReadonlyMap<string, string> {
  const titles = new Map<string, string>();
  for (const summary of reading ?? []) {
    const title = summary.title.trim();
    if (title !== '') titles.set(summary.hash, title);
  }
  return titles;
}

/**
 * 三路数据 → 去重后的条目清单（已排序）。
 *
 * 去重键优先用 path；画布条目可能无 path（损坏文件），此时用条目 id。
 * 冲突时保留先加入的一路（文档 → 画布 → 媒体），不合并字段。
 */
export function buildLibraryItems(sources: LibrarySources = {}): readonly LibraryItem[] {
  const titles = readingTitles(sources.reading);
  const byKey = new Map<string, LibraryItem>();

  const add = (key: string, item: LibraryItem): void => {
    if (!byKey.has(key)) byKey.set(key, item);
  };

  for (const meta of (sources.docs ?? new Map<string, DocMeta>()).values()) {
    add(meta.path, {
      id: `doc:${meta.path}`,
      kind: 'doc',
      title: docTitle(meta.path),
      path: meta.path,
      updatedAt: safeTime(meta.modifiedMs),
      thumbnailPath: null,
      group: dirOf(meta.path),
    });
  }

  for (const entry of sources.canvases ?? []) {
    const path = entry.path ?? '';
    const item: LibraryItem = {
      id: `canvas:${entry.id}`,
      kind: 'canvas',
      title: entry.id,
      path,
      updatedAt: safeTime(entry.modifiedMs ?? 0),
      thumbnailPath: null,
      group: '',
    };
    add(path === '' ? item.id : path, item);
  }

  for (const entry of sources.media ?? []) {
    const kind: LibraryItemKind = entry.kind === 'doc' ? 'media-doc' : entry.kind;
    const hash = entry.hash ?? hashFromMediaPath(entry.path) ?? '';
    const mergedTitle = (entry.title ?? '').trim();
    const recordTitle = hash === '' ? '' : (titles.get(hash) ?? '');
    const fallbackTitle = fileNameFromPath(entry.path);
    add(entry.path, {
      id: `${kind}:${entry.path}`,
      kind,
      title: mergedTitle !== '' ? mergedTitle : recordTitle !== '' ? recordTitle : fallbackTitle,
      path: entry.path,
      updatedAt: safeTime(entry.modifiedMs),
      thumbnailPath: kind === 'image' ? entry.path : null,
      group: '',
    });
  }

  return sortLibraryItems([...byKey.values()]);
}

/** 默认排序：最近更新优先；同时间按标题、path 码点升序。不修改入参。 */
export function sortLibraryItems(items: readonly LibraryItem[]): readonly LibraryItem[] {
  return [...items].sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    const byTitle = compareText(a.title, b.title);
    if (byTitle !== 0) return byTitle;
    return compareText(a.path, b.path);
  });
}

/** 类型过滤：'all' 原样返回引用，'media' 聚合四类媒体，其余按单一类型。 */
export function filterLibrary(
  items: readonly LibraryItem[],
  filter: LibraryFilter,
): readonly LibraryItem[] {
  if (filter === 'all') return items;
  if (filter === 'media') return items.filter((item) => MEDIA_KINDS.has(item.kind));
  return items.filter((item) => item.kind === filter);
}

/** 标题 / path 不区分大小写的子串搜索；空查询原样返回引用。 */
export function searchLibrary(
  items: readonly LibraryItem[],
  query: string,
): readonly LibraryItem[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return items;
  return items.filter(
    (item) =>
      item.title.toLowerCase().includes(needle) || item.path.toLowerCase().includes(needle),
  );
}

/** 各筛选器计数（all = 全量，media = 四类媒体之和）。 */
export function countByKind(items: readonly LibraryItem[]): Record<LibraryFilter, number> {
  const counts: Record<LibraryFilter, number> = {
    all: items.length,
    doc: 0,
    canvas: 0,
    media: 0,
    image: 0,
    audio: 0,
    video: 0,
    'media-doc': 0,
  };
  for (const item of items) {
    counts[item.kind] += 1;
    if (MEDIA_KINDS.has(item.kind)) counts.media += 1;
  }
  return counts;
}

export interface LibraryGroup {
  /** 文档组为 `doc:<文件夹>`；其它类型为 kind 本身。 */
  readonly key: string;
  readonly kind: LibraryItemKind;
  readonly label: string;
  readonly items: readonly LibraryItem[];
}

interface GroupBucket {
  readonly kind: LibraryItemKind;
  readonly group: string;
  readonly label: string;
  readonly items: LibraryItem[];
}

function groupKeyOf(item: LibraryItem): string {
  return item.kind === 'doc' ? `${DOC_GROUP_PREFIX}${item.group}` : item.kind;
}

function groupLabelOf(item: LibraryItem): string {
  if (item.kind !== 'doc') return LIBRARY_KIND_LABELS[item.kind];
  return item.group === '' ? ROOT_GROUP_LABEL : item.group;
}

/**
 * 派生分组：文档按文件夹（根目录在最前），画布/媒体各一个分组。
 * 组内按默认排序；组间文档优先，其余按 画布 → 图片 → 音频 → 视频 → 文档附件。
 */
export function groupLibraryItems(items: readonly LibraryItem[]): readonly LibraryGroup[] {
  const buckets = new Map<string, GroupBucket>();
  for (const item of sortLibraryItems(items)) {
    const key = groupKeyOf(item);
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, {
        kind: item.kind,
        group: item.group,
        label: groupLabelOf(item),
        items: [item],
      });
    } else {
      bucket.items.push(item);
    }
  }

  return [...buckets.entries()]
    .sort(([, left], [, right]) => {
      const byKind = KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind);
      if (byKind !== 0) return byKind;
      return compareText(left.group, right.group);
    })
    .map(([key, bucket]) => ({
      key,
      kind: bucket.kind,
      label: bucket.label,
      items: bucket.items,
    }));
}