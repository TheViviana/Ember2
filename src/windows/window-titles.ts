/**
 * 浮窗标题注册表。
 *
 * 窗口记录只带 id / contentType；阅读器这类「标题来自业务数据」的窗口
 * 在打开时写入标题，WindowLayer 渲染时优先读取，避免把 hash 直接显示成标题。
 */
const titles = new Map<string, string>();

export function setWindowTitle(id: string, title: string): void {
  const trimmed = title.trim();
  if (trimmed === '') {
    titles.delete(id);
    return;
  }
  titles.set(id, trimmed);
}

export function getWindowTitle(id: string): string | null {
  return titles.get(id) ?? null;
}

export function clearWindowTitle(id: string): void {
  titles.delete(id);
}