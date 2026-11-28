/**
 * HTML → Markdown 的极简确定性转换（纯函数，零依赖 / 零 React / 零 IPC）。
 *
 * 只服务「抓取网页正文写入文本节点」这一个场景：保留标题、段落、列表、
 * 引用、代码、链接、强调与图片 alt；`script/style/noscript/iframe/svg` 整块
 * 丢弃；表格降级为纯文本（不生成 Markdown 表格语法）；未知标签按文本透传。
 *
 * 安全边界：
 * - 属性值先解码实体（含数字实体），再剥空白/控制字符、转小写、比较协议前缀；
 *   顺序颠倒会漏拦 `href="&#106;avascript:..."`。实体只解码
 *   `&amp; &lt; &gt; &quot; &#39; &#x...;`，未知实体原样保留（单次扫描，不递归）。
 * - `<a>` 的 `javascript:` / `data:` / `vbscript:` 协议丢弃 href、只留文本。
 * - `<img>` 只输出 `![alt]()`，不输出 src；alt 为空则不输出该节点。
 *
 * 正文容器优先 `article → main → body`，都不存在时按整篇渲染。
 * 不做清洗库、DOM 解析库、CSS 选择器与 meta charset 探测。
 */

interface TextNode {
  readonly kind: 'text';
  readonly text: string;
}

interface ElementNode {
  readonly kind: 'element';
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: HtmlNode[];
}

type HtmlNode = TextNode | ElementNode;

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** 整块（含内容）丢弃的标签。 */
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'iframe', 'svg']);

/** 可开启块级上下文、并隐式闭合 `<p>` 的标签。 */
const BLOCK_START = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'div',
  'dl',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

/** 仅渲染子内容的块级容器。 */
const BLOCK_CONTAINERS = new Set([
  'address',
  'article',
  'aside',
  'body',
  'center',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'head',
  'header',
  'html',
  'main',
  'nav',
  'section',
  'summary',
]);

/** 新标签开启时隐式闭合的栈顶标签（HTML5 的可省略结束标签）。 */
const IMPLIED_CLOSE: Readonly<Record<string, readonly string[]>> = {
  dd: ['dt', 'dd'],
  dt: ['dt', 'dd'],
  li: ['li'],
  option: ['option'],
  p: ['p'],
  tbody: ['thead', 'tbody', 'tfoot'],
  td: ['td', 'th'],
  tfoot: ['thead', 'tbody', 'tfoot'],
  th: ['td', 'th'],
  thead: ['thead', 'tbody', 'tfoot'],
  tr: ['tr'],
};

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
};

const ENTITY_PATTERN = /&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g;
const ATTRIBUTE_PATTERN = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;

function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(
    ENTITY_PATTERN,
    (whole: string, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (name !== undefined) return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
      const code = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16);
      const invalid = !Number.isFinite(code) || code <= 0 || code > 0x10ffff;
      const surrogate = code >= 0xd800 && code <= 0xdfff;
      return invalid || surrogate ? whole : String.fromCodePoint(code);
    },
  );
}

function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < html.length; i += 1) {
    const char = html[i];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') return i;
  }
  return -1;
}

function findClosingTag(html: string, from: number, tag: string): number {
  const pattern = new RegExp(`</${tag}\\s*>`, 'ig');
  pattern.lastIndex = from;
  const match = pattern.exec(html);
  return match === null ? -1 : match.index + match[0].length;
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(ATTRIBUTE_PATTERN)) {
    const name = (match[1] ?? '').toLowerCase();
    if (name === '' || name === '/') continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function isElement(node: HtmlNode): node is ElementNode {
  return node.kind === 'element';
}

function parseHtml(html: string): ElementNode {
  const root: ElementNode = { kind: 'element', tag: '#root', attrs: {}, children: [] };
  const stack: ElementNode[] = [root];
  let pos = 0;

  const appendText = (text: string): void => {
    if (text === '') return;
    const parent = stack[stack.length - 1];
    if (parent !== undefined) parent.children.push({ kind: 'text', text: decodeEntities(text) });
  };

  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt < 0) {
      appendText(html.slice(pos));
      break;
    }
    if (lt > pos) appendText(html.slice(pos, lt));

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      pos = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const end = html.indexOf(']]>', lt + 9);
      appendText(html.slice(lt + 9, end < 0 ? html.length : end));
      pos = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      pos = end < 0 ? html.length : end + 1;
      continue;
    }

    const tagMatch = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:._-]*)/.exec(html.slice(lt));
    if (tagMatch === null) {
      appendText('<');
      pos = lt + 1;
      continue;
    }
    const closing = tagMatch[1] === '/';
    const tag = (tagMatch[2] ?? '').toLowerCase();
    const end = findTagEnd(html, lt + tagMatch[0].length);
    if (end < 0) {
      appendText(html.slice(lt));
      break;
    }
    const inner = html.slice(lt + tagMatch[0].length, end);
    const selfClosing = inner.trimEnd().endsWith('/');
    pos = end + 1;

    if (closing) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i]?.tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (SKIP_TAGS.has(tag)) {
      const after = findClosingTag(html, pos, tag);
      pos = after < 0 ? html.length : after;
      continue;
    }

    const implied = IMPLIED_CLOSE[tag];
    if (implied !== undefined) {
      while (stack.length > 1 && implied.includes(stack[stack.length - 1]?.tag ?? '')) stack.pop();
    }
    if (BLOCK_START.has(tag)) {
      while (stack.length > 1 && stack[stack.length - 1]?.tag === 'p') stack.pop();
    }

    const element: ElementNode = { kind: 'element', tag, attrs: parseAttributes(inner), children: [] };
    const parent = stack[stack.length - 1];
    if (parent !== undefined) parent.children.push(element);
    if (!VOID_TAGS.has(tag) && !selfClosing) stack.push(element);
  }

  return root;
}

function textContent(node: HtmlNode): string {
  if (!isElement(node)) return node.text;
  let out = '';
  for (const child of node.children) out += textContent(child);
  return out;
}

function collapseSpace(text: string): string {
  return text.replace(/[ \t\r\n\f\v]+/g, ' ');
}

/** 去掉 URL 中的空白与控制字符（防止 `java\nscript:` 这类绕过），再小写比较。 */
function normalizeUrlScheme(href: string): string {
  let out = '';
  for (const char of href) {
    const code = char.codePointAt(0) ?? 0;
    if (code > 0x20 && code !== 0x7f) out += char;
  }
  return out.toLowerCase();
}

function isDangerousUrl(href: string): boolean {
  const normalized = normalizeUrlScheme(href);
  return (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('data:') ||
    normalized.startsWith('vbscript:')
  );
}

function renderInlineCode(node: ElementNode): string {
  const raw = collapseSpace(textContent(node)).trim();
  if (raw === '') return '';
  const fence = raw.includes('`') ? '``' : '`';
  return `${fence}${raw}${fence}`;
}

function renderAnchor(node: ElementNode): string {
  const text = renderInline(node.children).trim();
  if (text === '') return '';
  const href = (node.attrs['href'] ?? '').trim();
  if (href === '' || isDangerousUrl(href)) return text;
  return `[${text}](${href})`;
}

function renderImage(node: ElementNode): string {
  const alt = collapseSpace(node.attrs['alt'] ?? '').trim();
  return alt === '' ? '' : `![${alt}]()`;
}

function renderInline(nodes: readonly HtmlNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (!isElement(node)) {
      out += collapseSpace(node.text);
      continue;
    }
    const tag = node.tag;
    if (tag === 'br') {
      out += '\n';
      continue;
    }
    if (tag === 'img') {
      out += renderImage(node);
      continue;
    }
    if (tag === 'a') {
      out += renderAnchor(node);
      continue;
    }
    if (tag === 'strong' || tag === 'b') {
      const inner = renderInline(node.children);
      out += inner === '' ? '' : `**${inner}**`;
      continue;
    }
    if (tag === 'em' || tag === 'i') {
      const inner = renderInline(node.children);
      out += inner === '' ? '' : `*${inner}*`;
      continue;
    }
    if (tag === 'del' || tag === 's') {
      const inner = renderInline(node.children);
      out += inner === '' ? '' : `~~${inner}~~`;
      continue;
    }
    if (tag === 'code') {
      out += renderInlineCode(node);
      continue;
    }
    if (tag === 'q') {
      const inner = renderInline(node.children);
      out += inner === '' ? '' : `"${inner}"`;
      continue;
    }
    if (SKIP_TAGS.has(tag) || tag === 'title') continue;
    // 未知标签按文本透传。
    out += renderInline(node.children);
  }
  return out;
}

function normalizeParagraph(text: string): string {
  return text
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderList(node: ElementNode): string {
  const ordered = node.tag === 'ol';
  const items: string[] = [];
  let index = 1;
  for (const child of node.children) {
    if (!isElement(child)) continue;
    if (child.tag !== 'li') {
      const nested = renderBlock(child);
      if (nested !== '') items.push(nested);
      continue;
    }
    const body = renderBlocks(child.children);
    const marker = ordered ? `${index}. ` : '- ';
    index += 1;
    const lines = body === '' ? [''] : body.split('\n');
    const indent = ' '.repeat(marker.length);
    const [first = '', ...rest] = lines;
    const item = [marker + first, ...rest.map((line) => (line === '' ? '' : indent + line))].join('\n');
    items.push(item.replace(/\s+$/, ''));
  }
  return items.join('\n');
}

function renderPre(node: ElementNode): string {
  const codeChild = node.children.find(
    (child): child is ElementNode => isElement(child) && child.tag === 'code',
  );
  const source = codeChild ?? node;
  const content = textContent(source).replace(/^\n/, '').replace(/\n$/, '');
  if (content.trim() === '') return '';
  let language = '';
  if (codeChild !== undefined) {
    const match = /(?:^|\s)language-([\w+-]+)/.exec(codeChild.attrs['class'] ?? '');
    language = match?.[1] ?? '';
  }
  const fence = content.includes('```') ? '````' : '```';
  return `${fence}${language}\n${content}\n${fence}`;
}

function renderTable(node: ElementNode): string {
  const rows: string[] = [];
  const visit = (element: ElementNode): void => {
    for (const child of element.children) {
      if (!isElement(child)) continue;
      if (child.tag === 'tr') {
        const cells: string[] = [];
        for (const cell of child.children) {
          if (isElement(cell) && (cell.tag === 'td' || cell.tag === 'th')) {
            const text = normalizeParagraph(renderBlocks(cell.children).replace(/\n+/g, ' '));
            cells.push(text);
          }
        }
        if (cells.length > 0) rows.push(cells.join(' | '));
      } else if (child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot') {
        visit(child);
      }
    }
  };
  visit(node);
  return rows.join('\n');
}

function renderBlock(node: ElementNode): string {
  const tag = node.tag;
  if (tag === 'title') return '';
  if (tag === 'hr') return '---';
  const heading = /^h([1-6])$/.exec(tag);
  if (heading !== null) {
    const text = renderInline(node.children).trim();
    return text === '' ? '' : `${'#'.repeat(Number(heading[1] ?? '1'))} ${text}`;
  }
  if (tag === 'p' || tag === 'li') return normalizeParagraph(renderInline(node.children));
  if (tag === 'ul' || tag === 'ol') return renderList(node);
  if (tag === 'blockquote') {
    const inner = renderBlocks(node.children);
    if (inner === '') return '';
    return inner
      .split('\n')
      .map((line) => (line === '' ? '>' : `> ${line}`))
      .join('\n');
  }
  if (tag === 'pre') return renderPre(node);
  if (tag === 'table') return renderTable(node);
  if (BLOCK_CONTAINERS.has(tag)) return renderBlocks(node.children);
  return normalizeParagraph(renderInline([node]));
}

function renderBlocks(nodes: readonly HtmlNode[]): string {
  const blocks: string[] = [];
  let inline = '';
  const flush = (): void => {
    const paragraph = normalizeParagraph(inline);
    if (paragraph !== '') blocks.push(paragraph);
    inline = '';
  };
  for (const node of nodes) {
    if (!isElement(node)) {
      inline += collapseSpace(node.text);
      continue;
    }
    const block = BLOCK_CONTAINERS.has(node.tag) || BLOCK_START.has(node.tag) || node.tag === 'title';
    if (!block) {
      inline += renderInline([node]);
      continue;
    }
    flush();
    const rendered = renderBlock(node);
    if (rendered !== '') blocks.push(rendered);
  }
  flush();
  return blocks.join('\n\n');
}

function findFirst(root: ElementNode, tag: string): ElementNode | null {
  for (const child of root.children) {
    if (!isElement(child)) continue;
    if (child.tag === tag) return child;
    const found = findFirst(child, tag);
    if (found !== null) return found;
  }
  return null;
}

function extractTitle(root: ElementNode): string {
  const title = findFirst(root, 'title');
  return title === null ? '' : normalizeParagraph(renderInline(title.children));
}

function findBody(root: ElementNode): ElementNode {
  for (const tag of ['article', 'main', 'body']) {
    const found = findFirst(root, tag);
    if (found !== null) return found;
  }
  return root;
}

/**
 * 转换结果：`title` / `body` 分开返回，供 runner 判断「正文为空」并单独写入标题；
 * `markdown` 是 plan §5.4 的最终文本（`# 标题\n\n正文…`）。
 */
export interface HtmlArticle {
  readonly title: string;
  readonly body: string;
  readonly markdown: string;
}

function convertArticle(html: string): HtmlArticle {
  if (html.trim() === '') return { title: '', body: '', markdown: '' };
  const root = parseHtml(html);
  const title = extractTitle(root);
  const body = renderBlocks(findBody(root).children).trim();
  let markdown = body;
  if (title !== '' && body !== '') markdown = `# ${title}\n\n${body}`;
  else if (title !== '') markdown = `# ${title}`;
  return { title, body, markdown };
}

/**
 * 把 HTML 转成结构化文章：`title` 单独取自 `<title>`（在 head 中，不随正文容器渲染），
 * `body` 只含正文；正文为空时 `body === ''`，runner 据此写标题并提示。
 * 不做长度截断（由调用方按预算处理）。
 */
export function htmlToArticle(html: string): HtmlArticle {
  return convertArticle(html);
}

/** 便捷入口：只要最终 Markdown 文本时使用；正文空时仅返回标题块，两者都空返回空串。 */
export function htmlToMarkdown(html: string): string {
  return convertArticle(html).markdown;
}