/**
 * S3：⌘/Ctrl+A 焦点守卫（纯逻辑，可在 node 下测试）。
 *
 * 焦点不在画布 host（例如刚点过顶栏按钮）时，键盘事件不会冒泡到画布，
 * 浏览器会把 ⌘A 当作「全选整页文本」，进而出现整页高亮/白屏。
 * 本模块只判定「当前焦点是否属于文本编辑」，路由决策由调用方据此完成。
 */

interface EditableTargetShape {
  readonly tagName?: unknown;
  readonly isContentEditable?: unknown;
  readonly closest?: unknown;
}

/** 文本输入、可编辑区与 CodeMirror 内部都应保留原生 ⌘A。 */
export function isTextEditingTarget(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const candidate = target as EditableTargetShape;
  const tag = typeof candidate.tagName === 'string' ? candidate.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  if (candidate.isContentEditable === true) return true;
  return (
    typeof candidate.closest === 'function' &&
    (candidate.closest as (selector: string) => unknown)('.cm-editor') !== null
  );
}
