/**
 * C1 / M10：模态弹窗共享焦点管理（跨 app / features 的共享 UI 原语）。
 *
 * - 打开时隔离背景：弹窗走 `createPortal(..., document.body)` 时把 `#root` 设为 `inert`；
 *   未走 portal 的弹窗只 inert `#root` 下与之无祖先关系的顶层区块。
 * - 首个可聚焦元素自动获得焦点；关闭后焦点归还给打开前的元素。
 * - Tab / Shift+Tab 在弹窗内循环，不逃逸到背景。
 *
 * 不接管 Escape：各弹窗已有各自的 Escape 语义（如导入运行中禁止关闭、
 * 快捷键录制态只取消录制），统一在这里拦截会破坏这些守卫。
 */
import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** 返回 Tab 应该落到的元素下标；list 为空时返回 -1。纯函数，可单测。 */
export function nextFocusIndex(length: number, current: number, shift: boolean): number {
  if (length === 0) return -1;
  if (shift) return current <= 0 ? length - 1 : current - 1;
  return current >= length - 1 ? 0 : current + 1;
}

export function useModalFocus(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
): void {
  const previous = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.getElementById('root');
    const panel = panelRef.current;
    const inerted: Element[] = [];
    if (root !== null) {
      if (panel !== null && root.contains(panel)) {
        // 未走 portal 的弹窗（如贴右设置栏）：把 #root 下与弹窗无祖先关系的顶层区块 inert，
        // 避免把弹窗自身锁死，同时保留其绝对定位包含块。
        const chain = new Set<Element>();
        for (let el: Element | null = panel; el !== null && el !== root; el = el.parentElement) {
          chain.add(el);
        }
        for (const child of Array.from(root.children)) {
          if (chain.has(child)) continue;
          child.setAttribute('inert', '');
          inerted.push(child);
        }
      } else {
        root.setAttribute('inert', '');
        inerted.push(root);
      }
    }
    const focusables = (): HTMLElement[] => {
      if (panel === null) return [];
      return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null,
      );
    };

    const first =
      panel?.querySelector<HTMLElement>('[data-autofocus]') ?? focusables()[0];
    (first ?? panel)?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return;
      const list = focusables();
      const current = list.indexOf(document.activeElement as HTMLElement);
      const next = nextFocusIndex(list.length, current, event.shiftKey);
      event.preventDefault();
      if (next === -1) {
        panel?.focus({ preventScroll: true });
        return;
      }
      list[next]?.focus({ preventScroll: true });
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      for (const el of inerted) el.removeAttribute('inert');
      previous.current?.focus({ preventScroll: true });
    };
  }, [open, panelRef]);
}