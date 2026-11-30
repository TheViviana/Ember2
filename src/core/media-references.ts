/**
 * 从 Markdown 原文提取安全的库内媒体引用（P6 B5）。
 *
 * 接受 `media/image|audio|video/...`，以及在给出文档路径时接受文档相对路径
 * （含 Obsidian 常见的裸文件名 `hash.jpg`）。代码块/行内代码由 mdast 解析，
 * 其内容不会是 image/link 节点，因此天然不产生可替换范围。offset 均为相对完整
 * 文档原文的 UTF-16 位置，end 不包含在范围内。
 */
import { parseDocument } from '#doc-model';
import type { Image, Link, Root, RootContent } from 'mdast';
import { libraryMediaKind } from './media-kind.ts';
import { illegalSegment } from './path-segments.ts';

export interface MediaReference {
  readonly kind: 'image' | 'audio' | 'video';
  readonly path: string;
  /** 裸文件名引用的 `images/` 附件夹候选；主路径 404 时由控件回退。 */
  readonly fallbackPath: string | null;
  readonly label: string;
  readonly from: number;
  readonly to: number;
}

interface MediaTarget {
  readonly kind: 'image' | 'audio' | 'video';
  readonly path: string;
  readonly fallbackPath: string | null;
}

const MEDIA_PATH_RE = /^media\/(image|audio|video)\//;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/** URL → 安全库内媒体路径；拒绝绝对地址、scheme、反斜杠、空段与 `..` 逃逸。 */
export function mediaTargetForUrl(url: string): MediaTarget | null {
  if (url === '' || url.includes('\\') || url.startsWith('/') || url.startsWith('#')) return null;
  if (SCHEME_RE.test(url) || url.includes('?') || url.includes('#')) return null;
  if (illegalSegment(url) !== null) return null;
  const match = MEDIA_PATH_RE.exec(url);
  if (match === null) return null;
  return { kind: match[1] as MediaTarget['kind'], path: url, fallbackPath: null };
}

/**
 * 文档内的相对媒体 URL → 库根相对路径（2026-11-30：修复 .md 浮窗图片不显示）。
 *
 * 与 `mediaTargetForUrl` 的区别：允许不以 `media/` 开头的相对路径（如 `images/a.png`、
 * `./assets/b.jpg`、`../media/image/c.png`），按当前文档目录解析；仍拒绝 scheme、
 * 绝对路径、查询串/锚点、反斜杠与越出库根的 `..`。仅接受图片/音频/视频扩展名，
 * `.md` 等文本文件一律返回 null，避免把文档正文当媒体暴露。
 *
 * 裸文件名（如 `hash.jpg`）额外给出 `images/` 子目录候选：Obsidian 导出/迁移的文档
 * 常把附件放在同级 `images/` 下，而 Markdown 只写文件名。主路径 404 时由控件回退。
 */
export function resolveDocMediaTarget(fromDocPath: string, url: string): MediaTarget | null {
  const trimmed = url.trim();
  if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('/') || trimmed.includes('\\')) {
    return null;
  }
  if (SCHEME_RE.test(trimmed) || trimmed.includes('?') || trimmed.includes('#')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }
  const from = fromDocPath.replace(/\\/g, '/');
  const stack = from.split('/').slice(0, -1).filter((segment) => segment !== '');
  const dirSegments = decoded.split('/').filter((segment) => segment !== '' && segment !== '.');
  const isBareName = dirSegments.length === 1 && dirSegments[0] !== '..';
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  if (stack.length === 0) return null;
  const path = stack.join('/');
  if (illegalSegment(path) !== null) return null;
  const kind = libraryMediaKind(path);
  if (kind === null || kind === 'doc') return null;

  let fallbackPath: string | null = null;
  if (isBareName) {
    const docDir = from.split('/').slice(0, -1).filter((segment) => segment !== '').join('/');
    const candidate = docDir === '' ? `images/${dirSegments[0]}` : `${docDir}/images/${dirSegments[0]}`;
    if (illegalSegment(candidate) === null && libraryMediaKind(candidate) === kind) {
      fallbackPath = candidate;
    }
  }
  return { kind, path, fallbackPath };
}

function labelFromPath(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name === '' ? path : name;
}

function textContent(node: RootContent | Image | Link): string {
  if ('value' in node) return node.value;
  if ('alt' in node && typeof node.alt === 'string') return node.alt;
  if ('children' in node) {
    return node.children
      .map((child) => ('value' in child ? child.value : ''))
      .join('');
  }
  return '';
}

/** 遍历 mdast，输出不与前面范围重叠的媒体引用，按 from 升序。 */
export function readMediaReferences(text: string, fromDocPath?: string): readonly MediaReference[] {
  const parsed = parseDocument(text);
  const bodyStart = text.length - parsed.body.length;
  const references: MediaReference[] = [];

  const visit = (node: Root | RootContent): void => {
    if (node.type === 'image' || node.type === 'link') {
      const target =
        mediaTargetForUrl(node.url) ??
        (fromDocPath === undefined || fromDocPath === ''
          ? null
          : resolveDocMediaTarget(fromDocPath, node.url));
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (target !== null && start !== undefined && end !== undefined && end > start) {
        references.push({
          kind: target.kind,
          path: target.path,
          fallbackPath: target.fallbackPath,
          label: textContent(node) === '' ? labelFromPath(target.path) : textContent(node),
          from: bodyStart + start,
          to: bodyStart + end,
        });
      }
      // 链接可能包裹图片：继续下钻，重叠范围由后面的 accepted 去重裁剪。
      if (node.type === 'image') return;
    }
    if ('children' in node) {
      for (const child of node.children) visit(child);
    }
  };
  visit(parsed.tree);

  const sorted = references.sort((a, b) => a.from - b.from || a.to - b.to);
  const accepted: MediaReference[] = [];
  let lastEnd = -1;
  for (const reference of sorted) {
    if (reference.from < lastEnd) continue;
    accepted.push(reference);
    lastEnd = reference.to;
  }
  return accepted;
}
