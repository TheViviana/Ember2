/**
 * EPUB 内容预清洗（纯 DOM，零 React / 零 IPC）。
 *
 * 目的：在把章节 Document 交给 epub-ts 渲染前，剥离脚本与一切远程引用，
 * 保证 iframe 内「零外部请求」；样式统一由宿主注入，不接受书籍自带样式表。
 *
 * 约定：
 * - 相对路径视为归档内资源（不当作远程），`blob:` / `data:` / `media:` 视为内部；
 * - `opts.baseUrl` 仅用于把相对地址解析成绝对地址后再判定（阅读器默认不传，
 *   因为 epub-ts 的 replacements 已把归档内资源改写为 blob URL）。
 * - 统计值只用于日志与测试断言，不进 UI。
 */

export interface SanitizeStats {
  /** 移除的节点与属性总数（含脚本节点、事件属性、脚本链接）。 */
  readonly removed: number;
  /** 其中因远程 URL 被移除的属性数。 */
  readonly blockedRemote: number;
}

export interface SanitizeOptions {
  readonly baseUrl?: string;
}

/** 整节点移除的危险元素。 */
const DROP_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'form', 'base']);

/** 承载资源地址、需要判定远程的属性。 */
const RESOURCE_ATTRS = new Set(['src', 'poster', 'srcset', 'xlink:href']);

const REMOTE_STYLE = /@import|@font-face|url\(\s*['"]?\s*(?:https?:)?\/\//i;
const REMOTE_CSS_URL = /url\(\s*['"]?\s*(?:https?:)?\/\//i;

function isRemoteUrl(value: string, baseUrl?: string): boolean {
  const url = value.trim();
  if (url === '') return false;
  const lower = url.toLowerCase();
  if (
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('media:') ||
    lower.startsWith('#')
  ) {
    return false;
  }
  if (lower.startsWith('http:') || lower.startsWith('https:') || lower.startsWith('//')) {
    return true;
  }
  if (baseUrl === undefined) return false;
  try {
    const resolved = new URL(url, baseUrl);
    return resolved.protocol === 'http:' || resolved.protocol === 'https:';
  } catch {
    return false;
  }
}

function isScriptHref(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return (
    lower.startsWith('javascript:') ||
    lower.startsWith('http:') ||
    lower.startsWith('https:') ||
    lower.startsWith('//') ||
    lower.startsWith('data:text/html') ||
    lower.startsWith('data:image/svg+xml')
  );
}

function hasRemoteSrcset(value: string, baseUrl?: string): boolean {
  return value
    .split(',')
    .some((candidate) => isRemoteUrl(candidate.trim().split(/\s+/)[0] ?? '', baseUrl));
}

function isStylesheetLink(element: Element): boolean {
  const rel = element.getAttribute('rel');
  if (rel === null) return false;
  return rel.toLowerCase().split(/\s+/).includes('stylesheet');
}

function isRefreshMeta(element: Element): boolean {
  if (element.localName.toLowerCase() !== 'meta') return false;
  const httpEquiv = element.getAttribute('http-equiv');
  return httpEquiv !== null && httpEquiv.trim().toLowerCase() === 'refresh';
}

function hasUnsafeStyleSheet(css: string | null): boolean {
  return css !== null && REMOTE_STYLE.test(css);
}

function hasRemoteInlineStyle(css: string, baseUrl?: string): boolean {
  return REMOTE_CSS_URL.test(css) || (baseUrl !== undefined && /url\(\s*['"]?(?!data:|blob:|media:)/i.test(css));
}

/**
 * 就地清洗章节文档；返回移除统计。对 Document 的修改由调用方负责（引擎持有同一对象）。
 */
export function sanitizeEpubDocument(doc: Document, opts?: SanitizeOptions): SanitizeStats {
  const baseUrl = opts?.baseUrl;
  let removed = 0;
  let blockedRemote = 0;

  // 先快照：清洗过程中会移除节点。
  const elements = Array.from(doc.querySelectorAll('*'));
  for (const element of elements) {
    if (element.parentNode === null) continue; // 已被祖先移除
    const tag = element.localName.toLowerCase();

    if (DROP_TAGS.has(tag) || isRefreshMeta(element)) {
      element.remove();
      removed += 1;
      continue;
    }

    if (tag === 'link' && isStylesheetLink(element)) {
      element.remove();
      removed += 1;
      continue;
    }

    if (tag === 'style' && hasUnsafeStyleSheet(element.textContent)) {
      element.remove();
      removed += 1;
      continue;
    }

    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name;
      const lowerName = name.toLowerCase();
      const value = attribute.value;

      if (lowerName.startsWith('on')) {
        element.removeAttribute(name);
        removed += 1;
        continue;
      }

      if (lowerName === 'href' && tag === 'a') {
        if (isScriptHref(value)) {
          element.removeAttribute(name);
          removed += 1;
          blockedRemote += 1;
        }
        continue;
      }

      if (lowerName === 'style') {
        if (hasRemoteInlineStyle(value, baseUrl)) {
          element.removeAttribute(name);
          removed += 1;
          blockedRemote += 1;
        }
        continue;
      }

      if (!RESOURCE_ATTRS.has(lowerName)) continue;

      const unsafe =
        lowerName === 'srcset'
          ? hasRemoteSrcset(value, baseUrl)
          : isRemoteUrl(value, baseUrl);
      if (unsafe) {
        element.removeAttribute(name);
        removed += 1;
        blockedRemote += 1;
      }
    }
  }

  return { removed, blockedRemote };
}