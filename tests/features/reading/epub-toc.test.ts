/**
 * epub-toc：目录扁平化与 href→spine 三级对齐。
 *
 * 用结构化的假 spine 覆盖每个兜底分支，不依赖引擎实例；
 * `#fragment` 子目录条目是已知限制的测试基线（只跳到文件起点）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NavItem } from '@likecoin/epub-ts';
import { flattenEpubToc, type EpubTocSpine } from '../../../src/features/reading/epub-toc.ts';

interface FakeSection {
  readonly href: string;
  readonly index: number;
}

function createSpine(
  sections: readonly FakeSection[],
  direct: Readonly<Record<string, number>> = {},
): EpubTocSpine {
  return {
    get(target: string | number): FakeSection | null {
      if (typeof target === 'number') {
        return sections.find((section) => section.index === target) ?? null;
      }
      const key = target.split('#')[0] ?? target;
      const index = direct[key];
      return index === undefined
        ? null
        : (sections.find((section) => section.index === index) ?? null);
    },
    spineItems: sections,
  };
}

function nav(href: string, label = '', subitems?: readonly NavItem[]): NavItem {
  return {
    id: `id-${href}`,
    href,
    label,
    ...(subitems === undefined ? {} : { subitems: [...subitems] }),
  };
}

void test('一级：直查 spine 命中', () => {
  const spine = createSpine(
    [
      { href: 'chapter1.xhtml', index: 0 },
      { href: 'chapter2.xhtml', index: 1 },
    ],
    { 'chapter1.xhtml': 0, 'chapter2.xhtml': 1 },
  );
  const entries = flattenEpubToc([nav('chapter2.xhtml', '第二章')], spine, '');
  assert.deepEqual(entries, [
    { id: 'id-chapter2.xhtml', href: 'chapter2.xhtml', label: '第二章', depth: 0, spineIndex: 1 },
  ]);
});

void test('二级：直查未命中，相对导航文档目录拼接后命中', () => {
  const spine = createSpine([{ href: 'OEBPS/chapter2.xhtml', index: 1 }], {
    'OEBPS/chapter2.xhtml': 1,
  });
  const entries = flattenEpubToc(
    [nav('chapter2.xhtml', '第二章')],
    spine,
    'OEBPS/nav.xhtml',
  );
  assert.equal(entries[0]?.spineIndex, 1);
  assert.equal(entries[0]?.href, 'OEBPS/chapter2.xhtml');
});

void test('三级：前两路未命中，规范化路径后唯一文件名匹配', () => {
  const spine = createSpine([{ href: 'OEBPS/Text/chapter3.xhtml', index: 2 }]);
  const entries = flattenEpubToc(
    [nav('Text/chapter3.xhtml', '第三章'), nav('OEBPS/Text/../Text/chapter3.xhtml', '')],
    spine,
    '',
  );
  assert.equal(entries[0]?.spineIndex, 2);
  assert.equal(entries[0]?.href, 'OEBPS/Text/chapter3.xhtml');
  // 同名 section 只有一条：basename 唯一匹配，`..` 由规范化消解。
  assert.equal(entries[1]?.spineIndex, 2);
  assert.equal(entries[1]?.href, 'OEBPS/Text/chapter3.xhtml');
});

void test('三路都未命中：spineIndex=-1，保留原 href 与 label 兜底', () => {
  const spine = createSpine([{ href: 'OEBPS/chapter1.xhtml', index: 0 }]);
  const entries = flattenEpubToc([nav('missing.xhtml', '')], spine, 'OEBPS/nav.xhtml');
  assert.equal(entries[0]?.spineIndex, -1);
  assert.equal(entries[0]?.href, 'missing.xhtml');
  assert.equal(entries[0]?.label, 'missing.xhtml');
});

void test('同名文件多条目录：basename 不唯一时不猜测，返回 -1', () => {
  const spine = createSpine([
    { href: 'OEBPS/a/chapter.xhtml', index: 0 },
    { href: 'OEBPS/b/chapter.xhtml', index: 1 },
  ]);
  const entries = flattenEpubToc([nav('chapter.xhtml', '')], spine, '');
  assert.equal(entries[0]?.spineIndex, -1);
});

void test('同 XHTML 的 #fragment 子条目：当前只跳到文件起点（已知限制基线）', () => {
  const spine = createSpine([{ href: 'OEBPS/chapter1.xhtml', index: 0 }], {
    'OEBPS/chapter1.xhtml': 0,
  });
  const entries = flattenEpubToc(
    [nav('chapter1.xhtml#sec1', '第一节'), nav('chapter1.xhtml#sec2', '第二节')],
    spine,
    'OEBPS/nav.xhtml',
  );
  assert.deepEqual(
    entries.map((entry) => ({
      spineIndex: entry.spineIndex,
      href: entry.href,
    })),
    [
      { spineIndex: 0, href: 'OEBPS/chapter1.xhtml' },
      { spineIndex: 0, href: 'OEBPS/chapter1.xhtml' },
    ],
  );
});

void test('嵌套目录保留 depth，空 label 回退 href', () => {
  const spine = createSpine(
    [
      { href: 'chapter1.xhtml', index: 0 },
      { href: 'chapter2.xhtml', index: 1 },
    ],
    { 'chapter1.xhtml': 0, 'chapter2.xhtml': 1 },
  );
  const entries = flattenEpubToc(
    [nav('chapter1.xhtml', '第一章', [nav('chapter2.xhtml', '')])],
    spine,
    '',
  );
  assert.deepEqual(
    entries.map((entry) => ({ depth: entry.depth, label: entry.label, spineIndex: entry.spineIndex })),
    [
      { depth: 0, label: '第一章', spineIndex: 0 },
      { depth: 1, label: 'chapter2.xhtml', spineIndex: 1 },
    ],
  );
});