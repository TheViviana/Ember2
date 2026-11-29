/**
 * EPUB 阅读会话编排（features 层，零 React）。
 *
 * 顺序约束：清洗必须在 `renderTo` 之前包装 `book.load`——
 * `Rendition.start` 会执行 `book.load.bind(book)` 并捕获引用，之后再改 `book.load` 无效。
 *
 * 渲染只走 IframeView + `srcdoc`，脚本与弹窗始终关闭；样式只注入宿主自托管的 CSS 资产。
 */
import type { Book, Location, Rendition } from '@likecoin/epub-ts';
import { sanitizeEpubDocument } from '../../core/reading/epub-sanitize.ts';
import { disposeEpubBook, openEpubBook } from './epub-book.ts';
import { flattenEpubToc, type EpubTocEntry } from './epub-toc.ts';


const THEME_NAME = 'ember';

export interface EpubSelection {
  readonly cfiRange: string;
  readonly quote: string;
  readonly chapterHref: string;
}

/** 阅读位置：CFI 用于持久化，spine 位置用于目录/侧栏的当前章对齐。 */
export interface EpubPosition {
  readonly cfi: string;
  readonly href: string;
  readonly spineIndex: number;
}

export interface EpubSessionOptions {
  readonly mount: HTMLElement;
  /** 自托管正文样式（Vite `?url` 资产），必须同源。 */
  readonly cssUrl: string;
  readonly width: number;
  readonly height: number;
  readonly onRelocated: (position: EpubPosition) => void;
  /** 选区变化（同一章节内）；跨章由调用方用 `normalizeEpubCfi` 拒绝。 */
  readonly onSelected?: (selection: EpubSelection) => void;
}

export interface EpubHighlight {
  readonly cfiRange: string;
  readonly annotationId: string;
  readonly styles: Record<string, string>;
}

export interface EpubSession {
  readonly rendition: Rendition;
  display(cfi?: string): Promise<void>;
  /** 目录章节（扁平化，按阅读顺序）；书没有导航文档时为空数组。 */
  getToc(): readonly EpubTocEntry[];
  resize(width: number, height: number): void;
  /** 热切换正文样式：同一主题名换 URL，已渲染章节的 link 按 id 替换，不重建 rendition。 */
  setTheme(cssUrl: string): void;
  /**
   * 调整正文字号（px）。走 `themes.fontSize` 的 override，不重建 rendition；
   * 新渲染的章节由引擎的 content hook 自动带上同一 override。
   */
  setFontSize(size: number): void;
  /** 在当前/后续章节注入 SVG 高亮；样式由调用方给出（iframe 读不到宿主 token）。 */
  addHighlight(cfiRange: string, annotationId: string, styles: Record<string, string>): void;
  /** 移除单条高亮；引擎对不存在的 range 不应抛错，仍兜底避免阻塞记录删除。 */
  removeHighlight(cfiRange: string): void;
  /**
   * 清空并按当前标注重建高亮。用于 resize 后的视觉重锚：
   * 0.7.4 重排后旧 mark 的 Range 仍指向已卸载章节，rect 不会自行校正。
   */
  refreshHighlights(highlights: readonly EpubHighlight[]): void;
  destroy(): void;
}

function isHtmlDocument(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null) return false;
  const root = (value as Document).documentElement;
  return root !== undefined && root !== null && root.localName === 'html';
}

/**
 * 包装 `book.load`：引擎按章节返回 Document 时先做远程资源/脚本清洗。
 * 非 Document（如 OPF/导航 XML）原样透传。
 */
function installSanitizer(book: Book): void {
  const originalLoad = book.load.bind(book);
  book.load = (...args: Parameters<Book['load']>): ReturnType<Book['load']> =>
    originalLoad(...args).then((result) => {
      if (isHtmlDocument(result)) sanitizeEpubDocument(result);
      return result;
    });
}

export async function createEpubSession(
  bookUrl: string,
  opts: EpubSessionOptions,
): Promise<EpubSession> {
  const book = await openEpubBook(bookUrl, { replacements: 'blobUrl' });
  let rendition: Rendition;
  try {
    installSanitizer(book);
    rendition = book.renderTo(opts.mount, {
      width: opts.width,
      height: opts.height,
      view: 'iframe',
      method: 'srcdoc',
      // 纵向连续滚动：由 WKWebView 原生滚动驱动，不依赖 iframe 内的 wheel 事件。
      // 连续管理器会在滚动到章节边界时预加载相邻章节，可持续滚到书末。
      flow: 'scrolled',
      manager: 'continuous',
      allowScriptedContent: false,
      allowPopups: false,
    });
    rendition.themes.registerUrl(THEME_NAME, opts.cssUrl);
    rendition.themes.select(THEME_NAME);
  } catch (error) {
    disposeEpubBook(book);
    throw error;
  }

  // 目录解析失败（缺 nav/NCX、损坏）不阻塞阅读：宁可不显示目录，也不让整本书打不开。
  let toc: readonly EpubTocEntry[] = [];
  try {
    const navigation = await book.loaded.navigation;
    toc = flattenEpubToc(navigation.toc, book.spine, book.packaging?.navPath ?? '');
  } catch {
    toc = [];
  }

  const handleRelocated = (location: Location): void => {
    const cfi = location.start?.cfi;
    if (typeof cfi !== 'string' || cfi === '') return;
    opts.onRelocated({
      cfi,
      href: location.start.href ?? '',
      spineIndex: location.start.index ?? -1,
    });
  };
  rendition.on('relocated', handleRelocated);

  // 选区获取用轮询而不是事件：0.7.4 的 `selected` 事件与 iframe document 上的
  // `selectionchange` / window 上的 `mouseup`/`keyup` 在 WKWebView + srcdoc 下都不派发
  // （P3-4 实测：`getSelection()` 能读到选区，但监听器不触发）。400ms 读取一次对阅读
  // 无感，且不依赖引擎内部事件；P4 再评估是否有更细粒度的引擎钩子。
  let lastSelectionKey = '';
  const pollSelection = (): void => {
    if (destroyed || opts.onSelected === undefined) return;
    for (const contents of rendition.getContents()) {
      const selection = contents.window.getSelection();
      if (selection === null || selection.rangeCount === 0) continue;
      const range = selection.getRangeAt(0);
      if (range.collapsed) continue;
      const quote = selection.toString().trim();
      if (quote === '') continue;
      const cfiRange = contents.cfiFromRange(range);
      if (cfiRange === '') continue;
      const key = `${cfiRange}\u0000${quote}`;
      if (key === lastSelectionKey) return;
      lastSelectionKey = key;
      const location = rendition.currentLocation();
      opts.onSelected({
        cfiRange,
        quote,
        chapterHref: location?.start?.href ?? '',
      });
      return;
    }
    // 选区被清除后允许再次选择同一段文本。
    lastSelectionKey = '';
  };
  const selectionTimer =
    opts.onSelected === undefined ? undefined : setInterval(pollSelection, 400);

  let destroyed = false;
  const highlightRanges = new Set<string>();
  let currentThemeUrl = opts.cssUrl;
  const addHighlight = (
    cfiRange: string,
    annotationId: string,
    styles: Record<string, string>,
  ): void => {
    if (destroyed) return;
    highlightRanges.add(cfiRange);
    // 引擎按 sectionIndex 缓存，章节再次渲染时会自动注入（Annotations.inject）。
    rendition.annotations.highlight(cfiRange, { id: annotationId }, undefined, 'ember-hl', styles);
  };
  // 引擎在 render hook 里注入高亮时布局尚未稳定，SVG rect 会偏一行；
  // 每次章节渲染完成后等两帧，按 live Range 重算 pane。
  const rerenderHighlightPanes = (): void => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (destroyed) return;
        const views = rendition.views() as unknown as {
          forEach(callback: (view: { pane?: { render(): void } }) => void): void;
        };
        views.forEach((view) => view.pane?.render());
      });
    });
  };
  rendition.on('rendered', rerenderHighlightPanes);
  return {
    rendition,
    async display(cfi?: string): Promise<void> {
      await rendition.display(cfi);
    },
    getToc(): readonly EpubTocEntry[] {
      return toc;
    },
    resize(width: number, height: number): void {
      // epub-ts 的 manager 在首次 display → start 之后才创建；过早 resize 会读 undefined。
      const manager = (rendition as { manager?: unknown }).manager;
      if (destroyed || manager === undefined || manager === null) return;
      rendition.resize(width, height);
    },
    setTheme(cssUrl: string): void {
      if (destroyed || cssUrl === currentThemeUrl) return;
      currentThemeUrl = cssUrl;
      // 必须复用同一主题名：改成 light/dark 两个主题名会按不同 id 残留旧 link，
      // 且 A→B→A 后旧 link 不再位于最后，级联顺序失效。
      // 同名 registerUrl 会走 update → addStylesheet，按同一 link id 替换 href。
      rendition.themes.registerUrl(THEME_NAME, cssUrl);
    },
    setFontSize(size: number): void {
      if (destroyed) return;
      rendition.themes.fontSize(`${size}px`);
    },
    addHighlight,
    removeHighlight(cfiRange: string): void {
      if (destroyed) return;
      highlightRanges.delete(cfiRange);
      try {
        rendition.annotations.remove(cfiRange, 'highlight');
      } catch {
        /* 章节未渲染或 range 缺失时忽略：记录删除以状态层为准 */
      }
    },
    refreshHighlights(highlights: readonly EpubHighlight[]): void {
      if (destroyed) return;
      for (const cfiRange of highlightRanges) {
        rendition.annotations.remove(cfiRange, 'highlight');
      }
      highlightRanges.clear();
      for (const highlight of highlights) {
        addHighlight(highlight.cfiRange, highlight.annotationId, highlight.styles);
      }
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      rendition.off('relocated', handleRelocated);
      rendition.off('rendered', rerenderHighlightPanes);
      if (selectionTimer !== undefined) clearInterval(selectionTimer);
      try {
        rendition.destroy();
      } catch {
        /* 销毁抛错不阻塞归档清理 */
      }
      disposeEpubBook(book);
    },
  };
}