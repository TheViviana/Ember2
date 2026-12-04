/**
 * 命令面板标签索引：首次打开时惰性构建，按 T0 文档 SHA 缓存。
 * 只在面板打开且库索引变化或显式重试时刷新；正文不进入常驻状态。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { docApi } from '../../data/app-api.ts';
import type { DocMeta } from '../../core/vault-index.ts';
import {
  loadPaletteTags,
  type PaletteTagCache,
} from './palette-tag-loader.ts';

export type PaletteTagMap = ReadonlyMap<string, readonly string[]>;

export interface PaletteTagState {
  readonly tags: PaletteTagMap;
  readonly failedCount: number;
  readonly loading: boolean;
  readonly retry: () => void;
}

interface TagSnapshot {
  readonly source: ReadonlyMap<string, DocMeta>;
  readonly tags: PaletteTagMap;
  readonly failedCount: number;
}

const EMPTY_TAGS: PaletteTagMap = new Map();
const EMPTY_STATE: Omit<PaletteTagState, 'retry'> = {
  tags: EMPTY_TAGS,
  failedCount: 0,
  loading: false,
};

export function usePaletteTags(
  enabled: boolean,
  docs: ReadonlyMap<string, DocMeta>,
): PaletteTagState {
  const cache = useRef<PaletteTagCache>(new Map());
  const [snapshot, setSnapshot] = useState<TagSnapshot | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    void loadPaletteTags(
      [...docs.values()],
      cache.current,
      async (path) => (await docApi.read(path)).text,
    ).then((result) => {
      if (cancelled) return;
      if (result.failedPaths.length > 0) {
        console.warn(
          `[palette-tags] ${result.failedPaths.length} 篇文档标签读取失败`,
          result.failedPaths,
        );
      }
      setSnapshot({ source: docs, tags: result.tags, failedCount: result.failedPaths.length });
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [enabled, docs, attempt]);

  if (!enabled) return { ...EMPTY_STATE, retry };
  if (snapshot?.source !== docs) return { ...EMPTY_STATE, loading, retry };
  return {
    tags: snapshot.tags,
    failedCount: snapshot.failedCount,
    loading,
    retry,
  };
}
