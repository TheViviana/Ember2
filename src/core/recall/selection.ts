/**
 * 检索证据勾选（纯逻辑，零 React / 零 Tauri）。
 *
 * 默认勾选前 5 条（D3）；最多 10 条（D5），超限时阻止并让调用方提示
 * 「最多 10 篇，请先取消勾选」，不静默截断。
 */
export const RECALL_DEFAULT_SELECTED = 5;
export const RECALL_MAX_SELECTED = 10;

/** 默认选择：前 5 条选中，其余取消；不足 5 条时全部选中。 */
export function applyDefaultSelection<T extends { selected: boolean }>(
  items: readonly T[],
): T[] {
  return items.map((item, index) => ({ ...item, selected: index < RECALL_DEFAULT_SELECTED }));
}

/**
 * 切换单条勾选：已选则取消；新增会超过上限时原样返回并标记 blocked。
 * 未找到 chunkId 时原样返回且不阻止。
 */
export function toggleEvidenceSelection<T extends { chunkId: string; selected: boolean }>(
  items: readonly T[],
  chunkId: string,
): { items: T[]; blocked: boolean } {
  const index = items.findIndex((item) => item.chunkId === chunkId);
  if (index < 0) return { items: [...items], blocked: false };
  const target = items[index];
  if (target === undefined) return { items: [...items], blocked: false };

  if (target.selected) {
    return {
      items: items.map((item, itemIndex) =>
        itemIndex === index ? { ...item, selected: false } : item,
      ),
      blocked: false,
    };
  }

  const selectedCount = items.reduce((count, item) => count + (item.selected ? 1 : 0), 0);
  if (selectedCount >= RECALL_MAX_SELECTED) {
    return { items: [...items], blocked: true };
  }

  return {
    items: items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, selected: true } : item,
    ),
    blocked: false,
  };
}

/** 命中数与已选数汇总，供卡片页脚展示。 */
export function selectionSummary(
  items: readonly { selected: boolean }[],
): { total: number; selected: number } {
  return {
    total: items.length,
    selected: items.reduce((count, item) => count + (item.selected ? 1 : 0), 0),
  };
}