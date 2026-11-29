/**
 * EPUB CFI 重锚固定样例单测（零依赖：假 DOM + 引擎 EpubCFI 交叉验证）。
 *
 * 覆盖 M3 的三类重排场景：
 * 1. 字号变化：只改样式，不改正文结构 → CFI 不变；
 * 2. 窗口 resize：DOM 不变 → CFI 往返幂等；
 * 3. 章节切换：spine 顺序、章节归属、跨章范围拒绝。
 *
 * 为什么要假 DOM：仓库不引入 jsdom；epub-ts 的 `EpubCFI` 只需 nodeType /
 * parentNode / childNodes / children / id / textContent 即可完成 fromRange →
 * toRange 往返，且 `toRange` 在文档无 createRange 时回退内置 RangeObject。
 * 真实 iframe 的布局行为由 P3-4/真实 EPUB 验收，不在单测伪造。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EpubCFI } from '@likecoin/epub-ts';
import {
  compareEpubCfi,
  isCrossChapterCfi,
  isSameEpubChapter,
  normalizeEpubCfi,
  parseEpubCfi,
} from '../../../src/core/reading/epub-anchor.ts';

class FakeText {
  readonly nodeType = 3;
  readonly id = '';
  readonly tagName = '';
  readonly data: string;
  parentNode: FakeElement | null = null;

  constructor(data: string) {
    this.data = data;
  }

  get textContent(): string {
    return this.data;
  }

  get classList(): { contains(name: string): boolean } {
    return { contains: (_name: string): boolean => false };
  }
}

class FakeElement {
  readonly nodeType = 1;
  readonly localName: string;
  readonly id: string;
  parentNode: FakeElement | FakeDocument | null = null;
  readonly childNodes: (FakeElement | FakeText)[] = [];

  constructor(localName: string, id = '') {
    this.localName = localName;
    this.id = id;
  }

  get tagName(): string {
    return this.localName.toUpperCase();
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node.nodeType === 1);
  }

  get textContent(): string {
    return this.childNodes.map((node) => node.textContent).join('');
  }

  get classList(): { contains(name: string): boolean } {
    return { contains: (_name: string): boolean => false };
  }

  append(...nodes: (FakeElement | FakeText)[]): this {
    for (const node of nodes) {
      node.parentNode = this;
      this.childNodes.push(node);
    }
    return this;
  }
}

class FakeDocument {
  readonly nodeType = 9;
  readonly documentElement: FakeElement;

  constructor(documentElement: FakeElement) {
    this.documentElement = documentElement;
    documentElement.parentNode = this;
  }

  getElementById(id: string): FakeElement | null {
    const walk = (node: FakeElement): FakeElement | null => {
      if (node.id === id) return node;
      for (const child of node.children) {
        const found = walk(child);
        if (found !== null) return found;
      }
      return null;
    };
    return walk(this.documentElement);
  }
}

interface Sample {
  readonly doc: FakeDocument;
  readonly head: FakeElement;
  readonly body: FakeElement;
  readonly p1: FakeElement;
  readonly t1: FakeText;
  readonly p2: FakeElement;
  readonly t2: FakeText;
}

/** 固定样例：head + body(p1.text, p2.text) → body 是 html 的第 2 个子元素。 */
function buildSample(): Sample {
  const head = new FakeElement('head');
  const p1 = new FakeElement('p');
  const t1 = new FakeText('第一段正文，用于固定样例。');
  p1.append(t1);
  const p2 = new FakeElement('p');
  const t2 = new FakeText('第二段正文，用于固定样例。');
  p2.append(t2);
  const body = new FakeElement('body').append(p1, p2);
  const html = new FakeElement('html').append(head, body);
  return { doc: new FakeDocument(html), head, body, p1, t1, p2, t2 };
}

const BASE_A = '/6/4[chap01ref]';
const BASE_B = '/6/6[chap02ref]';

function rangeOf(start: FakeText, startOffset: number, end: FakeText, endOffset: number): Range {
  return {
    startContainer: start,
    endContainer: end,
    startOffset,
    endOffset,
    collapsed: false,
  } as unknown as Range;
}

void test('解析固定样例：位置 CFI 的章节 / spine / 偏移', () => {
  const sample = 'epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/2/1:3)';
  const parsed = parseEpubCfi(sample);
  assert.ok(parsed !== null);
  assert.equal(parsed.chapter, '/6/4[chap01ref]');
  assert.equal(parsed.spineIndex, 1);
  assert.equal(parsed.path, '/4[body01]/10[para05]/2/1:3');
  assert.equal(parsed.isRange, false);
  assert.equal(parsed.crossChapter, false);
  assert.equal(parsed.cfi, sample);
  // 与引擎解析一致（spinePos 交叉验证）。
  assert.equal(new EpubCFI(sample).spinePos, parsed.spineIndex);
  assert.equal(normalizeEpubCfi(`  ${sample}  `), sample);
});

void test('解析固定样例：范围 CFI 保留起止端点', () => {
  const sample = 'epubcfi(/6/4[chap01ref]!/4[body01]/10[para05],/2/1:1,/3:4)';
  const parsed = parseEpubCfi(sample);
  assert.ok(parsed !== null);
  assert.equal(parsed.isRange, true);
  assert.equal(parsed.start, '/2/1:1');
  assert.equal(parsed.end, '/3:4');
  assert.equal(parsed.crossChapter, false);
  assert.equal(parsed.cfi, sample);
  assert.equal(normalizeEpubCfi(sample), sample);
});

void test('拒绝非法 CFI 与跨章范围', () => {
  for (const invalid of [
    '',
    'epubcfi()',
    '/6/4!/4/2', // 缺 epubcfi() 包裹
    'epubcfi(/6/4)', // 缺章节内路径
    'epubcfi(/6/4!/4/2,/1:0)', // 范围缺端点
    'epubcfi(/6/x!/4/2)', // 非数字步
  ]) {
    assert.equal(parseEpubCfi(invalid), null, invalid);
  }

  const cross = 'epubcfi(/6/4[chap01ref]!/4/2,/1:0,/6/6[chap02ref]!/4/2/1:5)';
  const parsed = parseEpubCfi(cross);
  assert.ok(parsed !== null);
  assert.equal(parsed.crossChapter, true);
  assert.equal(isCrossChapterCfi(cross), true);
  assert.equal(normalizeEpubCfi(cross), null);
});

void test('字号变化（只改样式，不改正文结构）后同一 CFI 仍解析到同一文本', () => {
  const { doc, head, body, t1, t2 } = buildSample();
  const cfi = new EpubCFI(rangeOf(t1, 2, t2, 4), BASE_A).toString();

  // 模拟字号变化：往 head 插 <style>、给 body 加样式，正文节点与其顺序不变。
  head.append(new FakeElement('style').append(new FakeText('body { font-size: 24px; }')));
  body.append(new FakeElement('style').append(new FakeText('p { line-height: 2; }')));

  const resolved = new EpubCFI(cfi).toRange(doc as unknown as Document);
  assert.ok(resolved !== null);
  assert.equal((resolved as { startContainer: unknown }).startContainer, t1);
  assert.equal((resolved as { startOffset: number }).startOffset, 2);
  assert.equal((resolved as { endContainer: unknown }).endContainer, t2);
  assert.equal((resolved as { endOffset: number }).endOffset, 4);
  assert.equal(new EpubCFI(resolved, BASE_A).toString(), cfi);
});

void test('窗口 resize（DOM 不变）时 CFI 往返幂等', () => {
  const { doc, t1, t2 } = buildSample();
  const cfi = new EpubCFI(rangeOf(t1, 0, t2, 5), BASE_A).toString();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resolved = new EpubCFI(cfi).toRange(doc as unknown as Document);
    assert.ok(resolved !== null);
    assert.equal((resolved as { startContainer: unknown }).startContainer, t1);
    assert.equal((resolved as { endOffset: number }).endOffset, 5);
    assert.equal(new EpubCFI(resolved, BASE_A).toString(), cfi);
    assert.equal(normalizeEpubCfi(cfi), cfi);
  }
});

void test('章节切换：spine 排序、章节归属与跨章拒绝', () => {
  const sample = buildSample();
  const first = new EpubCFI(rangeOf(sample.t1, 0, sample.t1, 1), BASE_A).toString();
  const second = new EpubCFI(rangeOf(sample.t1, 0, sample.t1, 1), BASE_B).toString();

  assert.equal(parseEpubCfi(first)?.spineIndex, 1);
  assert.equal(parseEpubCfi(second)?.spineIndex, 2);
  assert.equal(compareEpubCfi(first, second), -1);
  assert.equal(compareEpubCfi(second, first), 1);
  assert.equal(compareEpubCfi(first, first), 0);
  assert.equal(isSameEpubChapter(first, second), false);
  assert.equal(isSameEpubChapter(first, first), true);
  assert.equal(isCrossChapterCfi(first), false);

  // 跨章范围（起点带章节组件）在规范化阶段即被拒绝。
  const cross = `epubcfi(${BASE_A}!/4/2,/1:0,${BASE_B}!/4/2/1:5)`;
  assert.equal(normalizeEpubCfi(cross), null);
});

void test('标注按 CFI 阅读顺序排序（章节优先，再路径与偏移）', () => {
  const { t1, t2 } = buildSample();
  const early = new EpubCFI(rangeOf(t1, 0, t1, 1), BASE_A).toString();
  const late = new EpubCFI(rangeOf(t2, 0, t2, 1), BASE_A).toString();
  const nextChapter = new EpubCFI(rangeOf(t1, 0, t1, 1), BASE_B).toString();

  const sorted = [nextChapter, late, early].sort(compareEpubCfi);
  assert.deepEqual(sorted, [early, late, nextChapter]);
});