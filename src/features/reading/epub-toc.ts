/**
 * EPUB 目录扁平化与 href→spine 对齐（features 层，零 React / 零 DOM）。
 *
 * 目录 href 相对导航文档，spine href 相对 OPF，两者不一定同形。解析分三级：
 * 1. 直接 `spine.get(href)`（一章一文件且路径一致，最常见）；
 * 2. 相对导航文档目录拼接后 `spine.get`（nav 与正文不同目录）；
 * 3. 规范化路径精确匹配，再按文件名唯一匹配（`./`、`..`、编码差异）。
 *
 * 全部未命中时保留原始 href 并标记 `spineIndex: -1`，由 UI 禁用该条目，
 * 不猜测跳转目标。命中后 href 统一改写为 spine 的 section href，
 * 保证调用方拿到的值可直接传给 `rendition.display()`。
 */
import type { NavItem } from '@likecoin/epub-ts';

/** 目录条目（已扁平化，保留层级深度供缩进展示）。 */
export interface EpubTocEntry {
  readonly id: string;
  /** 可直接交给 `display()` 的章节 href（已对齐到 spine）。 */
  readonly href: string;
  readonly label: string;
  /** 嵌套深度，0 为顶层。 */
  readonly depth: number;
  /** spine 位置；无法对齐时为 -1（条目不提供跳转）。 */
  readonly spineIndex: number;
}

/** `Book['spine']` 的结构子集；测试可传假实现，不依赖引擎实例。 */
export interface EpubTocSection {
  readonly href?: string;
  readonly index?: number;
}

export interface EpubTocSpine {
  get(target: string | number): EpubTocSection | null;
  readonly spineItems: readonly EpubTocSection[];
}

/** 去掉 fragment / query：目录 href 与 spine href 比对的统一形式。 */
function hrefFile(href: string): string {
  const cut = href.search(/[?#]/);
  return (cut < 0 ? href : href.slice(0, cut)).trim();
}

function decodeHref(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** 规范化相对路径（去 `.`/`..`、折叠空段），仅用于兜底匹配。 */
function normalizeHrefPath(path: string): string {
  const parts: string[] = [];
  for (const segment of decodeHref(hrefFile(path)).split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join('/');
}

function spineIndexOf(spine: EpubTocSpine, href: string, navPath: string): number {
  const file = hrefFile(href);
  if (file === '') return -1;
  const direct = spine.get(file);
  if (direct !== null && direct.index !== undefined) return direct.index;

  const slash = navPath.lastIndexOf('/');
  if (slash >= 0) {
    const viaNav = spine.get(`${navPath.slice(0, slash + 1)}${file}`);
    if (viaNav !== null && viaNav.index !== undefined) return viaNav.index;
  }

  const target = normalizeHrefPath(file);
  const basename = target.slice(target.lastIndexOf('/') + 1);
  let basenameIndex = -1;
  let basenameMatches = 0;
  for (const section of spine.spineItems) {
    const sectionPath = normalizeHrefPath(section.href ?? '');
    if (sectionPath === target) return section.index ?? -1;
    if (sectionPath.slice(sectionPath.lastIndexOf('/') + 1) === basename) {
      basenameMatches += 1;
      basenameIndex = section.index ?? -1;
    }
  }
  return basenameMatches === 1 ? basenameIndex : -1;
}

/** 深度优先扁平化导航；href 对齐到 spine 后可直接用于 `display()`。 */
export function flattenEpubToc(
  items: readonly NavItem[],
  spine: EpubTocSpine,
  navPath: string,
): EpubTocEntry[] {
  const entries: EpubTocEntry[] = [];
  const walk = (list: readonly NavItem[], depth: number): void => {
    for (const item of list) {
      const rawHref = typeof item.href === 'string' ? item.href : '';
      const spineIndex = spineIndexOf(spine, rawHref, navPath);
      const section = spineIndex >= 0 ? spine.get(spineIndex) : null;
      const href = section?.href ?? rawHref;
      const fallback = hrefFile(rawHref);
      const label = (item.label ?? '').trim() || fallback || `第 ${entries.length + 1} 节`;
      entries.push({
        id: typeof item.id === 'string' && item.id !== '' ? item.id : `${depth}:${entries.length}`,
        href,
        label,
        depth,
        spineIndex,
      });
      if (item.subitems !== undefined && item.subitems.length > 0) {
        walk(item.subitems, depth + 1);
      }
    }
  };
  walk(items, 0);
  return entries;
}