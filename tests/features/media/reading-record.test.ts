/**
 * M1：阅读记录初始化纯逻辑。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  initialReadingRecord,
  readingFormatForPath,
  titleFromSourceName,
} from '../../../src/features/media/reading-record.ts';

void test('readingFormatForPath：pdf/epub 大小写不敏感，其它 null', () => {
  assert.equal(readingFormatForPath('media/doc/ab/x.pdf'), 'pdf');
  assert.equal(readingFormatForPath('media/doc/ab/X.EPUB'), 'epub');
  assert.equal(readingFormatForPath('media/doc/ab/x.html'), null);
  assert.equal(readingFormatForPath('no-ext'), null);
});

void test('titleFromSourceName：去目录/扩展名，空名回退', () => {
  assert.equal(titleFromSourceName('/Users/zero/Books/深度工作.pdf'), '深度工作');
  assert.equal(titleFromSourceName('C:\\Books\\Book.EPUB'), 'Book');
  assert.equal(titleFromSourceName(''), '未命名文档');
  assert.equal(titleFromSourceName('.hidden'), '.hidden');
});

void test('initialReadingRecord：schemaVersion 1 + 空标注 + 源文件名标题', () => {
  const record = initialReadingRecord({
    hash: 'ab'.repeat(32),
    path: 'media/doc/ab/book.epub',
    bytes: 12,
    sourceName: '/Users/zero/Books/思考，快与慢.epub',
    format: 'epub',
    now: '2026-11-29T00:00:00.000Z',
  });
  assert.deepEqual(record, {
    schemaVersion: 1,
    media: {
      hash: 'ab'.repeat(32),
      path: 'media/doc/ab/book.epub',
      format: 'epub',
      title: '思考，快与慢',
      sourceName: '思考，快与慢.epub',
      bytes: 12,
      importedAt: '2026-11-29T00:00:00.000Z',
    },
    annotations: [],
  });
});

void test('initialReadingRecord：EPUB 用 OPF 书名/作者覆盖，PDF 记录形态不变', () => {
  const epub = initialReadingRecord({
    hash: 'ab'.repeat(32),
    path: 'media/doc/ab/book.epub',
    bytes: 12,
    sourceName: '/Users/zero/Books/思考，快与慢.epub',
    format: 'epub',
    now: '2026-11-29T00:00:00.000Z',
    titleOverride: '思考，快与慢（OPF）',
    author: '丹尼尔·卡尼曼',
  });
  assert.equal(epub.media.title, '思考，快与慢（OPF）');
  assert.equal(epub.media.author, '丹尼尔·卡尼曼');
  assert.equal(epub.media.sourceName, '思考，快与慢.epub');

  const pdf = initialReadingRecord({
    hash: 'cd'.repeat(32),
    path: 'media/doc/cd/book.pdf',
    bytes: 34,
    sourceName: '/Users/zero/Books/深度工作.pdf',
    format: 'pdf',
    now: '2026-11-29T00:00:00.000Z',
    titleOverride: '不应生效',
    author: '不应写入',
  });
  assert.deepEqual(pdf.media, {
    hash: 'cd'.repeat(32),
    path: 'media/doc/cd/book.pdf',
    format: 'pdf',
    title: '深度工作',
    bytes: 34,
    importedAt: '2026-11-29T00:00:00.000Z',
  });
});