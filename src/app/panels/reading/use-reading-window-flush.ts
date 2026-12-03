/**
 * 阅读器关窗 flush 注册（PDF / EPUB 共用）。
 *
 * 负责：
 * - 挂载时向 reading-flush-registry 登记；
 * - 关窗守卫调用时清定时器、await saveNow，并等待 queuedRef 重入落盘；
 * - 卸载时先 unregister，再保留一次 fire-and-forget 补写。
 */
import { useEffect, useRef } from 'react';

import { registerReadingFlusher } from '../../reading-flush-registry.ts';

interface RefBox<T> {
  current: T;
}

interface ReadingWindowFlushOptions {
  readonly windowId: string;
  readonly timerRef: RefBox<number | null>;
  readonly savingRef: RefBox<boolean>;
  readonly queuedRef: RefBox<boolean>;
  readonly saveNowRef: RefBox<() => Promise<void>>;
  readonly shouldSaveOnUnmount: () => boolean;
}

export function useReadingWindowFlush({
  windowId,
  timerRef,
  savingRef,
  queuedRef,
  saveNowRef,
  shouldSaveOnUnmount,
}: ReadingWindowFlushOptions): void {
  const shouldSaveRef = useRef(shouldSaveOnUnmount);
  shouldSaveRef.current = shouldSaveOnUnmount;

  useEffect(() => {
    const clearTimer = (): void => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const saveNow = (): Promise<void> => saveNowRef.current();
    const unregister = registerReadingFlusher(windowId, async () => {
      clearTimer();
      await saveNow();
      // 保存中再次进入会走 queuedRef 排队并立即 resolve；等排队重入真正落盘。
      while (savingRef.current || queuedRef.current) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 0);
        });
      }
    });
    return () => {
      unregister();
      clearTimer();
      if (shouldSaveRef.current()) void saveNow();
    };
  }, [windowId, timerRef, savingRef, queuedRef, saveNowRef]);
}
