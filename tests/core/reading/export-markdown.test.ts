/**
 * `buildReadingMarkdown` / `decideReadingExport` 单测（零依赖：纯函数 + yaml 解析）。
 *
 * 时间与本地时间格式一律注入固定值，保证跨时区 / 跨机器的断言稳定。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFrontmatter } from '#doc-model';
import {
  buildReadingMarkdown,
  countExportableAnnotations,
  decideReadingExport,
  deriveReadingNoteId,
} from '../../../src/core/reading/export-markdown.ts';
import type {
  ReadingAnnotationV1,
  ReadingRecordV1,
} from '../../../src/types/ipc.ts';

const PDF_HASH = 'a'.repeat(64);
const EPUB_HASH = 'b'.repeat(64);
const NOW = new Date('2026-11-29T11:30:00.000Z');
const LOCAL_TIME = '2026-11-29 19:30';

function pdfRecord(annotations: ReadingAnnotationV1[]): ReadingRecordV1 {
  return {
    schemaVersion: 1,
    media: {
      hash: PDF_HASH,
      path: `media/doc/aa/${PDF_HASH}.pdf`,
      format: 'pdf',
      title: '测试书',
      author: '作者甲',
      bytes: 1024,
      importedAt: '2026-11-01T00:00:00.000Z',
    },
    annotations,
  };
}

function epubRecord(annotations: ReadingAnnotationV1[]): ReadingRecordV1 {
  return {
    schemaVersion: 1,
    media: {
      hash: EPUB_HASH,
      path: `media/doc/bb/${EPUB_HASH}.epub`,
      format: 'epub',
      title: '测试电子书',
      author: '作者乙',
      bytes: 2048,
      importedAt: '2026-11-02T00:00:00.000Z',
    },
    annotations,
  };
}

function pdfHighlight(
  id: string,
  page: number,
  quote: string,
  createdAt: string,
  extra: Partial<ReadingAnnotationV1> = {},
): ReadingAnnotationV1 {
  return {
    id,
    kind: 'highlight',
    color: 'yellow',
    quote,
    createdAt,
    updatedAt: createdAt,
    anchor: { type: 'pdf', page, rects: [{ x: 0, y: 0, w: 0.5, h: 0.1 }] },
    ...extra,
  };
}

function pdfNote(
  id: string,
  page: number,
  note: string,
  createdAt: string,
): ReadingAnnotationV1 {
  return {
    id,
    kind: 'note',
    note,
    createdAt,
    updatedAt: createdAt,
    anchor: { type: 'pdf', page, rects: [] },
  };
}

function epubHighlight(
  id: string,
  chapterHref: string,
  cfiRange: string,
  quote: string,
  createdAt: string,
  chapterLabel?: string,
): ReadingAnnotationV1 {
  return {
    id,
    kind: 'highlight',
    color: 'green',
    quote,
    createdAt,
    updatedAt: createdAt,
    anchor: { type: 'epub', cfiRange, chapterHref, chapterLabel },
  };
}

function epubNote(
  id: string,
  chapterHref: string,
  cfiRange: string,
  note: string,
  createdAt: string,
  chapterLabel?: string,
): ReadingAnnotationV1 {
  return {
    id,
    kind: 'note',
    note,
    createdAt,
    updatedAt: createdAt,
    anchor: { type: 'epub', cfiRange, chapterHref, chapterLabel },
  };
}

function build(record: ReadingRecordV1, extra: Parameters<typeof buildReadingMarkdown>[1] = {}): string {
  return buildReadingMarkdown(record, {
    now: NOW,
    formatLocalTime: () => LOCAL_TIME,
    ...extra,
  });
}

function positions(text: string, needles: readonly string[]): number[] {
  return needles.map((needle) => {
    const index = text.indexOf(needle);
    assert.ok(index >= 0, `未找到片段：${needle}`);
    return index;
  });
}

// ---------------------------------------------------------------- PDF

void test('PDF：按页升序、同页按创建时间、备注排后、墓碑剔除', () => {
  const record = pdfRecord([
    pdfHighlight('a8', 8, '第八页', '2026-11-02T00:00:02.000Z'),
    pdfHighlight('a3-late', 3, '三条后', '2026-11-02T00:00:03.000Z'),
    pdfHighlight('a3-early', 3, '三条前', '2026-11-02T00:00:01.000Z'),
    pdfNote('a3-note', 3, '页备注', '2026-11-02T00:00:00.000Z'),
    pdfHighlight('a3-dead', 3, '墓碑内容', '2026-11-02T00:00:04.000Z', {
      deletedAt: '2026-11-02T00:00:05.000Z',
    }),
  ]);

  const out = build(record);
  assert.ok(!out.includes('墓碑内容'));
  const at = positions(out, ['## 第 3 页', '三条前', '三条后', '页备注', '## 第 8 页', '第八页']);
  for (let index = 1; index < at.length; index += 1) {
    assert.ok(at[index - 1]! < at[index]!, `第 ${index} 段顺序错误`);
  }
  assert.match(out, /## 第 3 页\n\n> 三条前\n\n---\n\n> 三条后/);
  assert.match(out, /\*\*备注\*\*：页备注/);
});

void test('PDF frontmatter：字段、顺序、稳定 id、摘要在头部', () => {
  const record = pdfRecord([
    pdfHighlight('a1', 3, '引文', '2026-11-02T00:00:01.000Z', { note: '备注' }),
  ]);
  const out = build(record);
  const parsed = parseFrontmatter(out);

  assert.equal(parsed.error, null);
  assert.ok(parsed.frontmatter !== null);
  const fm = parsed.frontmatter;
  assert.match(fm.id ?? '', /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  assert.equal(fm.id, deriveReadingNoteId(record));
  assert.equal(fm.title, '测试书');
  assert.equal(fm.summary, '1 条标注');
  assert.deepEqual(fm.tags, ['阅读笔记']);
  assert.deepEqual(fm.aliases, []);
  assert.equal(fm.created, '2026-11-01T00:00:00.000Z');
  assert.equal(fm.updated, NOW.toISOString());
  assert.equal(fm.extras.source, record.media.path);
  assert.equal(fm.extras.sourceHash, PDF_HASH);
  assert.equal(fm.extras.sourceFormat, 'pdf');

  assert.ok(out.includes('> 作者：作者甲'));
  assert.ok(out.includes(`> 来源：\`${record.media.path}\``));
  assert.ok(out.includes(`> 标注：1 条 · 导出于 ${LOCAL_TIME}`));

  const order = positions(out, [
    '\nid:',
    '\ntitle:',
    '\nsummary:',
    '\ntags:',
    '\naliases:',
    '\ncreated:',
    '\nupdated:',
    '\nsource:',
    '\nsourceHash:',
    '\nsourceFormat:',
  ]);
  for (let index = 1; index < order.length; index += 1) {
    assert.ok(order[index - 1]! < order[index]!, 'frontmatter 键顺序错误');
  }
});

// ---------------------------------------------------------------- frontmatter escaping

void test('YAML：书名含冒号 / 引号 / # 时仍可被 frontmatter 解析器原样读回', () => {
  const record = pdfRecord([
    pdfHighlight('y1', 1, '引文', '2026-11-02T00:00:01.000Z'),
  ]);
  const title = '标题: "引号" #井号';
  const out = build({ ...record, media: { ...record.media, title } });
  const parsed = parseFrontmatter(out);

  assert.equal(parsed.error, null);
  assert.equal(parsed.frontmatter?.title, title);
  assert.equal(parsed.frontmatter?.summary, '1 条标注');
});

// ---------------------------------------------------------------- EPUB

void test('EPUB：按 chapterOrder、章内按 CFI、备注排后、标题回退顺序', () => {
  const record = epubRecord([
    epubHighlight(
      'b2',
      'chap2.xhtml',
      'epubcfi(/6/6[chap02]!/4/2/1:0)',
      '第二章内容',
      '2026-11-03T00:00:01.000Z',
      '第二章',
    ),
    epubHighlight(
      'b1-late',
      'chap1.xhtml',
      'epubcfi(/6/4[chap01]!/4/4/1:0)',
      '一章靠后',
      '2026-11-03T00:00:02.000Z',
      '第一章',
    ),
    epubHighlight(
      'b1-early',
      'chap1.xhtml',
      'epubcfi(/6/4[chap01]!/4/2/1:0)',
      '一章靠前',
      '2026-11-03T00:00:01.000Z',
      '第一章',
    ),
    epubNote(
      'b1-note',
      'chap1.xhtml',
      'epubcfi(/6/4[chap01]!/4/10/1:0)',
      '第一章备注',
      '2026-11-03T00:00:00.000Z',
      '第一章',
    ),
  ]);

  const out = build(record, {
    chapterOrder: ['chap1.xhtml', 'chap2.xhtml'],
    chapterTitles: { 'chap1.xhtml': '第一章 · 起点' },
  });

  assert.ok(out.includes('## 第一章 · 起点'));
  assert.ok(out.includes('## 第二章'));
  const at = positions(out, ['## 第一章 · 起点', '一章靠前', '一章靠后', '第一章备注', '## 第二章', '第二章内容']);
  for (let index = 1; index < at.length; index += 1) {
    assert.ok(at[index - 1]! < at[index]!, `第 ${index} 段顺序错误`);
  }
});

void test('EPUB：章内 CFI 末位偏移按数值比较（:9 在 :10 前）', () => {
  const record = epubRecord([
    epubHighlight(
      'offset-10',
      'chap1.xhtml',
      'epubcfi(/6/4[chap01]!/4/2/1:10)',
      '偏移十',
      '2026-11-03T00:00:01.000Z',
    ),
    epubHighlight(
      'offset-9',
      'chap1.xhtml',
      'epubcfi(/6/4[chap01]!/4/2/1:9)',
      '偏移九',
      '2026-11-03T00:00:01.000Z',
    ),
  ]);

  const out = build(record);
  assert.ok(out.indexOf('偏移九') < out.indexOf('偏移十'));
});

void test('EPUB：未提供 chapterOrder 时按 href 字典序', () => {
  const record = epubRecord([
    epubHighlight(
      'b-b',
      'b.xhtml',
      'epubcfi(/6/6!/4/2/1:0)',
      'B 章',
      '2026-11-03T00:00:01.000Z',
      'B 章标题',
    ),
    epubHighlight(
      'b-a',
      'a.xhtml',
      'epubcfi(/6/4!/4/2/1:0)',
      'A 章',
      '2026-11-03T00:00:02.000Z',
      'A 章标题',
    ),
  ]);

  const out = build(record);
  assert.ok(out.indexOf('## A 章标题') < out.indexOf('## B 章标题'));
});

// ---------------------------------------------------------------- escaping

void test('转义：书名/作者行内字符、引文每行前缀与 CRLF、空行', () => {
  const record = pdfRecord([
    pdfHighlight('x1', 1, '  > 引用第一行\n第二行  \r\n\r\n末尾  ', '2026-11-02T00:00:01.000Z', {
      note: '备注含 *星号*',
    }),
  ]);
  const out = build({
    ...record,
    media: { ...record.media, title: 'A*B_[C]<D>', author: '甲>乙' },
  });

  assert.ok(out.includes('# A\\*B\\_\\[C\\]\\<D\\>'));
  assert.ok(out.includes('> 作者：甲\\>乙'));
  assert.ok(out.includes('> > 引用第一行\n> 第二行\n>\n> 末尾'));
  assert.ok(out.includes('**备注**：备注含 *星号*'));
});

// ---------------------------------------------------------------- empty

void test('空态：无标注、全部墓碑、格式不符均返回空串', () => {
  assert.equal(build(pdfRecord([])), '');
  assert.equal(
    build(
      pdfRecord([
        pdfHighlight('dead', 1, '引文', '2026-11-02T00:00:01.000Z', {
          deletedAt: '2026-11-02T00:00:02.000Z',
        }),
      ]),
    ),
    '',
  );
  assert.equal(
    build(
      pdfRecord([
        epubHighlight(
          'wrong-format',
          'chap1.xhtml',
          'epubcfi(/6/4!/4/2/1:0)',
          '格式不符',
          '2026-11-02T00:00:01.000Z',
        ),
      ]),
    ),
    '',
  );

  // 计数与导出共用同一口径（墓碑 / 格式不符 / 空内容不计）。
  assert.equal(countExportableAnnotations('pdf', []), 0);
  assert.equal(
    countExportableAnnotations('pdf', [
      pdfHighlight('a', 1, '引文', '2026-11-02T00:00:01.000Z'),
      pdfHighlight('dead', 1, '墓碑', '2026-11-02T00:00:01.000Z', {
        deletedAt: '2026-11-02T00:00:02.000Z',
      }),
      pdfHighlight('empty', 1, '   ', '2026-11-02T00:00:01.000Z'),
      epubHighlight('wrong', 'chap1.xhtml', 'epubcfi(/6/4!/4/2/1:0)', '格式不符', '2026-11-02T00:00:01.000Z'),
    ]),
    1,
  );
});

void test('id：同一 record 稳定，不同 hash 不同', () => {
  const first = pdfRecord([pdfHighlight('a', 1, 'x', '2026-11-02T00:00:01.000Z')]);
  const second = { ...first, media: { ...first.media, hash: 'c'.repeat(64) } };
  assert.equal(deriveReadingNoteId(first), deriveReadingNoteId(first));
  assert.match(deriveReadingNoteId(first), /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  assert.notEqual(deriveReadingNoteId(first), deriveReadingNoteId(second));
});

// ---------------------------------------------------------------- decision

void test('重复导出判定：五种分支与 lastExport=null', () => {
  const lastExport = {
    docPath: '测试书.md',
    docSha: 'sha-a',
    exportedAt: '2026-11-02T00:00:00.000Z',
    annotationCount: 3,
  };

  assert.deepEqual(decideReadingExport({ annotationCount: 0, lastExport, currentDocSha: 'sha-a' }), {
    action: 'disabled',
    reason: 'no-annotations',
  });
  assert.deepEqual(decideReadingExport({ annotationCount: 2, currentDocSha: null }), {
    action: 'create',
    reason: 'no-previous-export',
  });
  assert.deepEqual(decideReadingExport({ annotationCount: 2, lastExport: null, currentDocSha: null }), {
    action: 'create',
    reason: 'no-previous-export',
  });
  assert.deepEqual(decideReadingExport({ annotationCount: 2, lastExport, currentDocSha: null }), {
    action: 'create',
    reason: 'previous-missing',
  });
  assert.deepEqual(decideReadingExport({ annotationCount: 2, lastExport, currentDocSha: 'sha-a' }), {
    action: 'overwrite',
    reason: 'unchanged',
  });
  assert.deepEqual(decideReadingExport({ annotationCount: 2, lastExport, currentDocSha: 'sha-b' }), {
    action: 'prompt',
    reason: 'user-edited',
  });
});