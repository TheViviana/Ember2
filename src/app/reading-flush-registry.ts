/**
 * 关窗期间的阅读器写盘注册表（app 层）。
 *
 * 与 `editor-lock-registry.ts` 同构：按窗口 id 登记阅读器的 saveNow，
 * 关窗守卫在 docs/canvas flush 之后统一 await，避免 600ms 防抖窗口里的
 * 标注/进度在进程退出时被截断。
 *
 * 不引 React / Tauri / core：纯登记表，Node 环境可直接单测。
 */

export type ReadingFlusher = () => Promise<void>;

/**
 * windowId → flusher 集合。
 *
 * 窗口系统按 id 去重，正常情况下一个 id 只有一个阅读器；用 Set 是为了
 * React StrictMode 的注册/注销抖动，以及未来同一记录多窗口时不会互相覆盖。
 */
const flushers = new Map<string, Set<ReadingFlusher>>();

/** 登记阅读器写盘；返回幂等 unregister，只移除本次登记的函数。 */
export function registerReadingFlusher(
  windowId: string,
  flush: ReadingFlusher,
): () => void {
  let group = flushers.get(windowId);
  if (group === undefined) {
    group = new Set();
    flushers.set(windowId, group);
  }
  group.add(flush);
  return () => {
    group.delete(flush);
    if (group.size === 0) flushers.delete(windowId);
  };
}

/**
 * 依次等待所有已登记阅读器完成写盘。
 *
 * 单个失败不阻断其余；全部结束后如有失败，抛一个聚合 Error。
 * CloseGuard 的 onFlushError 只接收字符串，`formatUnknownError` 会取
 * Error.message，因此这个聚合 Error 可直接展示。
 */
export async function flushAllReadings(): Promise<void> {
  const pending = [...flushers.values()].flatMap((group) => [...group]);
  if (pending.length === 0) return;

  const results = await Promise.allSettled(pending.map((flush) => flush()));
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  );
  if (failures.length === 0) return;

  const messages = failures.map((failure) =>
    failure.reason instanceof Error
      ? failure.reason.message
      : String(failure.reason),
  );
  throw new Error(`阅读记录保存失败：${messages.join('；')}`);
}