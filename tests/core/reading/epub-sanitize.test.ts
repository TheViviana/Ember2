/**
 * EPUB 预清洗单测。
 *
 * 用最小假 DOM（不做 HTML 解析、不引入 jsdom）覆盖清洗规则与统计计数；
 * 真实 DOM 的等价性由 P2-G2 打包版验收兜底。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  sanitizeEpubDocument,
  type SanitizeStats,
} from '../../../src/core/reading/epub-sanitize.ts';

interface FakeAttribute {
  name: string;
  value: string;
}

class FakeElement {
  localName: string;
  attributes: FakeAttribute[] = [];
  parentNode: FakeElement | null = null;
  children: FakeElement[] = [];
  text = '';

  constructor(localName: string, attributes: Record<string, string> = {}, text = '') {
    this.localName = localName;
    this.text = text;
    for (const [name, value] of Object.entries(attributes)) {
      this.attributes.push({ name, value });
    }
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  getAttribute(name: string): string | null {
    return this.attributes.find((attribute) => attribute.name === name)?.value ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes = this.attributes.filter((attribute) => attribute.name !== name);
  }

  append(...children: FakeElement[]): this {
    for (const child of children) {
      child.parentNode = this;
      this.children.push(child);
    }
    return this;
  }

  remove(): void {
    const parent = this.parentNode;
    if (parent === null) return;
    parent.children = parent.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  /** 深度优先收集后代（含自身），对应 `querySelectorAll('*')`。 */
  descendants(): FakeElement[] {
    const result: FakeElement[] = [this];
    for (const child of this.children) result.push(...child.descendants());
    return result;
  }
}

function parse(html: FakeElement): Document {
  return {
    querySelectorAll(selector: string): FakeElement[] {
      assert.equal(selector, '*');
      return html.descendants();
    },
  } as unknown as Document;
}

function stats(input: FakeElement, baseUrl?: string): { doc: FakeElement; result: SanitizeStats } {
  const doc = parse(input);
  const result = sanitizeEpubDocument(doc, baseUrl === undefined ? undefined : { baseUrl });
  return { doc: input, result };
}

void test('移除脚本 / iframe / object / embed / form / base / meta refresh', () => {
  const script = new FakeElement('script', { src: 'blob:abc' });
  const iframe = new FakeElement('iframe', { src: 'media://book/content.xhtml' });
  const object = new FakeElement('object', { data: 'x.swf' });
  const embed = new FakeElement('embed', { src: 'x.swf' });
  const form = new FakeElement('form', { action: 'https://example.com' });
  const base = new FakeElement('base', { href: 'https://example.com/' });
  const meta = new FakeElement('meta', { 'http-equiv': 'Refresh', content: '0;url=https://example.com' });
  const paragraph = new FakeElement('p', {}, '正文');
  const root = new FakeElement('html').append(
    new FakeElement('body').append(script, iframe, object, embed, form, base, meta, paragraph),
  );

  const { result } = stats(root);

  for (const removed of [script, iframe, object, embed, form, base, meta]) {
    assert.equal(removed.parentNode, null);
  }
  assert.equal(paragraph.parentNode, root.children[0]);
  assert.equal(result.removed, 7);
  assert.equal(result.blockedRemote, 0);
});

void test('移除 on* 事件属性', () => {
  const button = new FakeElement('button', { onclick: 'alert(1)', onmouseover: 'x()', type: 'button' });
  const root = new FakeElement('html').append(new FakeElement('body').append(button));

  const { result } = stats(root);

  assert.equal(button.getAttribute('onclick'), null);
  assert.equal(button.getAttribute('onmouseover'), null);
  assert.equal(button.getAttribute('type'), 'button');
  assert.equal(result.removed, 2);
});

void test('远程资源属性被移除，blob/data/media/相对路径保留', () => {
  const remoteImg = new FakeElement('img', { src: 'https://cdn.example.com/a.png' });
  const protocolRelative = new FakeElement('img', { src: '//cdn.example.com/b.png' });
  const blobImg = new FakeElement('img', { src: 'blob:http://localhost/abc' });
  const dataImg = new FakeElement('img', { src: 'data:image/png;base64,AAA' });
  const mediaImg = new FakeElement('img', { src: 'media://book/EPUB/images/c.png' });
  const relativeImg = new FakeElement('img', { src: '../images/d.png' });
  const poster = new FakeElement('video', { src: 'blob:x', poster: 'https://cdn.example.com/p.jpg' });
  const root = new FakeElement('html').append(
    new FakeElement('body').append(
      remoteImg,
      protocolRelative,
      blobImg,
      dataImg,
      mediaImg,
      relativeImg,
      poster,
    ),
  );

  const { result } = stats(root);

  assert.equal(remoteImg.getAttribute('src'), null);
  assert.equal(protocolRelative.getAttribute('src'), null);
  assert.equal(blobImg.getAttribute('src'), 'blob:http://localhost/abc');
  assert.equal(dataImg.getAttribute('src'), 'data:image/png;base64,AAA');
  assert.equal(mediaImg.getAttribute('src'), 'media://book/EPUB/images/c.png');
  assert.equal(relativeImg.getAttribute('src'), '../images/d.png');
  assert.equal(poster.getAttribute('poster'), null);
  assert.equal(poster.getAttribute('src'), 'blob:x');
  assert.equal(result.blockedRemote, 3);
});

void test('srcset 含任一远程候选即整条移除', () => {
  const mixed = new FakeElement('img', {
    srcset: '../a.png 1x, https://cdn.example.com/b.png 2x',
  });
  const internal = new FakeElement('img', { srcset: 'blob:a 1x, blob:b 2x' });
  const root = new FakeElement('html').append(new FakeElement('body').append(mixed, internal));

  const { result } = stats(root);

  assert.equal(mixed.getAttribute('srcset'), null);
  assert.equal(internal.getAttribute('srcset'), 'blob:a 1x, blob:b 2x');
  assert.equal(result.blockedRemote, 1);
});

void test('移除样式表 link 与含远程引用的 style 节点，保留纯本地 style', () => {
  const link = new FakeElement('link', { rel: 'stylesheet', href: 'blob:x' });
  const unsafeStyle = new FakeElement('style', {}, '@import url(https://cdn.example.com/a.css);');
  const fontStyle = new FakeElement('style', {}, '@font-face { src: url(https://cdn.example.com/f.woff); }');
  const safeStyle = new FakeElement('style', {}, 'p { color: #333; }');
  const root = new FakeElement('html').append(
    new FakeElement('head').append(link, unsafeStyle, fontStyle, safeStyle),
    new FakeElement('body'),
  );

  const { result } = stats(root);

  assert.equal(link.parentNode, null);
  assert.equal(unsafeStyle.parentNode, null);
  assert.equal(fontStyle.parentNode, null);
  assert.equal(safeStyle.parentNode, root.children[0]);
  assert.equal(result.removed, 3);
});

void test('a[href] 的 javascript:/http(s) 被移除，相对锚点保留', () => {
  const scriptLink = new FakeElement('a', { href: 'javascript:alert(1)' });
  const remoteLink = new FakeElement('a', { href: 'https://example.com' });
  const anchor = new FakeElement('a', { href: '#note-1' });
  const relative = new FakeElement('a', { href: '../chapter2.xhtml' });
  const root = new FakeElement('html').append(
    new FakeElement('body').append(scriptLink, remoteLink, anchor, relative),
  );

  const { result } = stats(root);

  assert.equal(scriptLink.getAttribute('href'), null);
  assert.equal(remoteLink.getAttribute('href'), null);
  assert.equal(anchor.getAttribute('href'), '#note-1');
  assert.equal(relative.getAttribute('href'), '../chapter2.xhtml');
  assert.equal(result.blockedRemote, 2);
});

void test('a[href] 的 data:text/html 与 data:image/svg+xml 被移除，位图 data: 保留', () => {
  const htmlData = new FakeElement('a', { href: 'data:text/html,<script>alert(1)</script>' });
  const svgData = new FakeElement('a', { href: 'data:image/svg+xml,<svg onload="x()"></svg>' });
  const pngData = new FakeElement('a', { href: 'data:image/png;base64,AAA' });
  const root = new FakeElement('html').append(
    new FakeElement('body').append(htmlData, svgData, pngData),
  );

  const { result } = stats(root);

  assert.equal(htmlData.getAttribute('href'), null);
  assert.equal(svgData.getAttribute('href'), null);
  assert.equal(pngData.getAttribute('href'), 'data:image/png;base64,AAA');
  assert.equal(result.blockedRemote, 2);
});

void test('SVG xlink:href 远程引用被移除', () => {
  const use = new FakeElement('use', { 'xlink:href': 'https://cdn.example.com/sprite.svg#icon' });
  const root = new FakeElement('html').append(new FakeElement('body').append(use));

  const { result } = stats(root);

  assert.equal(use.getAttribute('xlink:href'), null);
  assert.equal(result.blockedRemote, 1);
});

void test('内联 style 的远程 url() 被移除，本地声明保留', () => {
  const remote = new FakeElement('div', { style: 'background: url(https://cdn.example.com/a.png)' });
  const internal = new FakeElement('div', { style: 'background: url(blob:abc)' });
  const root = new FakeElement('html').append(new FakeElement('body').append(remote, internal));

  const { result } = stats(root);

  assert.equal(remote.getAttribute('style'), null);
  assert.equal(internal.getAttribute('style'), 'background: url(blob:abc)');
  assert.equal(result.blockedRemote, 1);
});

void test('传入 baseUrl 时相对资源按绝对地址判定', () => {
  const relative = new FakeElement('img', { src: '../images/a.png' });
  const root = new FakeElement('html').append(new FakeElement('body').append(relative));

  const { result } = stats(root, 'https://app.local/reader/');

  assert.equal(relative.getAttribute('src'), null);
  assert.equal(result.blockedRemote, 1);
});