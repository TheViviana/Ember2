/**
 * library-model：三路数据合并 / path 去重 / 派生分组 / 过滤 / 搜索 / 排序。
 * 纯逻辑测试，不触碰 React / IPC。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildLibraryItems,
  countByKind,
  filterLibrary,
  groupLibraryItems,
  LIBRARY_FILTERS,
  LIBRARY_FILTER_LABELS,
  ROOT_GROUP_LABEL,
  searchLibrary,
  sortLibraryItems,
  type LibraryItem,
  type LibraryMediaSource,
  type LibrarySources,
} from '../../../src/features/knowledge/library-model.ts';
import type { CanvasEntryDto } from '../../../src/types/ipc.ts';

const media = (
  kind: LibraryMediaSource['kind'],
  path: string,
  modifiedMs: number,
  extra: { hash?: string; title?: string } = {},
): LibraryMediaSource => ({ kind, path, modifiedMs, ...extra });

const SOURCES: LibrarySources = {
  docs: new Map([
    ['笔记/想法.md', { path: '笔记/想法.md', bytes: 10, sha256: 'a', modifiedMs: 500 }],
    ['根笔记.md', { path: '根笔记.md', bytes: 10, sha256: 'b', modifiedMs: 300 }],
  ]),
  canvases: [
    { id: 'flow', valid: true, path: 'canvases/flow.json', modifiedMs: 400 },
  ],
  media: [
    media('image', 'media/image/ab/one.png', 600),
    media('doc', 'media/doc/cd/book.pdf', 200, { hash: 'cdhash' }),
    media('doc', 'media/doc/ef/other.epub', 100, { hash: 'efhash' }),
    media('audio', 'media/audio/gh/song.mp3', 50),
    media('video', 'media/video/ij/clip.mp4', 10),
  ],
  reading: [
    {
      hash: 'cdhash',
      mediaPath: 'media/doc/cd/book.pdf',
      format: 'pdf',
      title: '  论文标题  ',
      author: null,
      bytes: 10,
      annotationCount: 2,
      progressPercent: 0.5,
      orphan: false,
      modifiedMs: 200,
    },
  ],
};

const byPath = (items: readonly LibraryItem[], path: string): LibraryItem | undefined =>
  items.find((item) => item.path === path);

void test('buildLibraryItems：三路合并、类型映射与标题派生', () => {
  const items = buildLibraryItems(SOURCES);
  assert.equal(items.length, 8);

  assert.deepEqual(byPath(items, '笔记/想法.md'), {
    id: 'doc:笔记/想法.md',
    kind: 'doc',
    title: '想法',
    path: '笔记/想法.md',
    updatedAt: 500,
    thumbnailPath: null,
    group: '笔记',
  });

  const image = byPath(items, 'media/image/ab/one.png');
  assert.equal(image?.kind, 'image');
  assert.equal(image?.thumbnailPath, 'media/image/ab/one.png');
  assert.equal(image?.title, 'one.png');

  // 媒体 doc → media-doc，标题优先取阅读记录（已 trim）。
  const book = byPath(items, 'media/doc/cd/book.pdf');
  assert.equal(book?.kind, 'media-doc');
  assert.equal(book?.title, '论文标题');
  assert.equal(book?.thumbnailPath, null, '文档附件无缩略图');

  // 无阅读记录回退文件名。
  assert.equal(byPath(items, 'media/doc/ef/other.epub')?.title, 'other.epub');

  assert.equal(byPath(items, 'canvases/flow.json')?.kind, 'canvas');
  assert.equal(byPath(items, 'canvases/flow.json')?.title, 'flow');
});

void test('buildLibraryItems：媒体自带 title 优先于阅读记录', () => {
  const items = buildLibraryItems({
    media: [media('doc', 'media/doc/cd/book.pdf', 1, { hash: 'cdhash', title: ' 已有标题 ' })],
    reading: SOURCES.reading,
  });
  assert.equal(items[0]?.title, '已有标题');
});

void test('buildLibraryItems：按 path 去重，文档优先于媒体', () => {
  const items = buildLibraryItems({
    docs: new Map([['shared.md', { path: 'shared.md', bytes: 1, sha256: 's', modifiedMs: 9 }]]),
    media: [media('image', 'shared.md', 99)],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'doc');
  assert.equal(items[0]?.title, 'shared');
});

void test('buildLibraryItems：无 path 画布按 id 去重并保留，未知时间归零', () => {
  const canvases: CanvasEntryDto[] = [
    { id: 'broken-a', valid: false, reason: 'io_error' },
    { id: 'broken-a', valid: false },
    { id: 'broken-b', valid: false },
  ];
  const items = buildLibraryItems({ canvases });
  assert.deepEqual(
    items.map((item) => item.id).sort(),
    ['canvas:broken-a', 'canvas:broken-b'],
  );
  for (const item of items) {
    assert.equal(item.path, '');
    assert.equal(item.updatedAt, 0);
  }
});

void test('buildLibraryItems：默认排序为 updatedAt 降序，且不修改调用方数据', () => {
  const items = buildLibraryItems(SOURCES);
  assert.deepEqual(
    items.map((item) => item.updatedAt),
    [600, 500, 400, 300, 200, 100, 50, 10],
  );
});

void test('sortLibraryItems：同时间按标题、path 码点升序', () => {
  const make = (title: string, path: string): LibraryItem => ({
    id: path,
    kind: 'doc',
    title,
    path,
    updatedAt: 7,
    thumbnailPath: null,
    group: '',
  });
  const input = [make('b', 'z.md'), make('a', 'y.md'), make('a', 'x.md')];
  assert.deepEqual(
    sortLibraryItems(input).map((item) => item.path),
    ['x.md', 'y.md', 'z.md'],
  );
  assert.equal(input[0]?.title, 'b', '入参未被原地排序');
});

void test('filterLibrary：全量与单类型过滤', () => {
  const items = buildLibraryItems(SOURCES);
  assert.equal(filterLibrary(items, 'all'), items, 'all 返回原引用');
  assert.deepEqual(
    filterLibrary(items, 'doc').map((item) => item.path),
    ['笔记/想法.md', '根笔记.md'],
  );
  assert.equal(filterLibrary(items, 'image').length, 1);
  assert.equal(filterLibrary(items, 'media-doc').length, 2);
  assert.deepEqual(
    filterLibrary(items, 'media').map((item) => item.kind).sort(),
    ['audio', 'image', 'media-doc', 'media-doc', 'video'],
  );
  assert.equal(filterLibrary([], 'canvas').length, 0);
});

void test('countByKind：分项相加等于 total', () => {
  const counts = countByKind(buildLibraryItems(SOURCES));
  assert.deepEqual(counts, {
    all: 8,
    doc: 2,
    canvas: 1,
    media: 5,
    image: 1,
    audio: 1,
    video: 1,
    'media-doc': 2,
  });
  assert.equal(counts.doc + counts.canvas + counts.image + counts.audio + counts.video + counts['media-doc'], counts.all);
  assert.equal(counts.image + counts.audio + counts.video + counts['media-doc'], counts.media);
});

void test('searchLibrary：标题 / path 不区分大小写；空查询原样返回', () => {
  const items = buildLibraryItems(SOURCES);
  assert.deepEqual(
    searchLibrary(items, '想法').map((item) => item.path),
    ['笔记/想法.md'],
  );
  assert.deepEqual(
    searchLibrary(items, 'MEDIA/AUDIO').map((item) => item.path),
    ['media/audio/gh/song.mp3'],
  );
  assert.equal(searchLibrary(items, '   '), items);
  assert.equal(searchLibrary(items, '不存在').length, 0);
});

void test('groupLibraryItems：文档按文件夹分组，根目录最前', () => {
  const groups = groupLibraryItems(buildLibraryItems(SOURCES));
  const docGroups = groups.filter((group) => group.kind === 'doc');
  assert.deepEqual(
    docGroups.map((group) => group.label),
    [ROOT_GROUP_LABEL, '笔记'],
  );
  assert.deepEqual(docGroups.map((group) => group.key), ['doc:', 'doc:笔记']);
  assert.deepEqual(
    docGroups[0]?.items.map((item) => item.title),
    ['根笔记'],
  );
});

void test('groupLibraryItems：组间顺序为文档 → 画布 → 图片 → 音频 → 视频 → 文档附件', () => {
  const groups = groupLibraryItems(buildLibraryItems(SOURCES));
  assert.deepEqual(
    groups.map((group) => group.kind),
    ['doc', 'doc', 'canvas', 'image', 'audio', 'video', 'media-doc'],
  );
  assert.deepEqual(
    groups.map((group) => group.label),
    [ROOT_GROUP_LABEL, '笔记', '画布', '图片', '音频', '视频', '文档附件'],
  );
  // 组内仍按最近更新降序。
  const mediaDocGroup = groups.find((group) => group.kind === 'media-doc');
  assert.deepEqual(
    mediaDocGroup?.items.map((item) => item.path),
    ['media/doc/cd/book.pdf', 'media/doc/ef/other.epub'],
  );
});

void test('groupLibraryItems：空清单不产生空分组', () => {
  assert.deepEqual(groupLibraryItems([]), []);
});

void test('LIBRARY_FILTERS / 文案覆盖全部筛选器', () => {
  assert.deepEqual(
    [...LIBRARY_FILTERS],
    ['all', 'doc', 'canvas', 'media', 'image', 'audio', 'video', 'media-doc'],
  );
  for (const filter of LIBRARY_FILTERS) {
    assert.equal(typeof LIBRARY_FILTER_LABELS[filter], 'string');
    assert.notEqual(LIBRARY_FILTER_LABELS[filter], '');
  }
});