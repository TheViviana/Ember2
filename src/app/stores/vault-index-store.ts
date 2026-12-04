/**
 * 全库文档元数据索引与惰性链接索引。
 *
 * index 由 core 发布；linkIndex 是绑定当前库/会话的派生缓存。
 * 构建批次、并发和代际保护与原 ember-store 保持一致。
 */
import { create } from 'zustand';
import { buildLinkIndex, type LinkIndex } from '../../core/link-index';
import type { VaultIndexSnapshot } from '../../core/vault-index';
import { docApi } from '../../data/app-api.ts';
import { coreRuntime } from './core-runtime';

export interface LinkIndexSource {
  readonly path: string;
  readonly sha256: string;
  readonly text: string;
}

export interface LinkIndexReader {
  (paths: readonly string[]): Promise<readonly LinkIndexSource[]>;
}

const LINK_INDEX_BATCH_SIZE = 32;
const LINK_INDEX_CONCURRENCY = 4;

const readVaultDocuments: LinkIndexReader = async (paths) =>
  (await docApi.readMany(paths)).map((dto) => ({
    path: dto.path,
    sha256: dto.sha256,
    text: dto.text,
  }));

/**
 * 分批 + 最多 4 个 worker 并发读取。
 *
 * - 任一批次失败：置 failed，停止领取新批次；已在途结果不再保存，并抛出首个错误。
 * - 会话代际变化：isActive 为 false，不再领取新批次，返回 null。
 * - 成功批次按批次下标保存，最后按原路径顺序展开，避免完成顺序影响链接顺序。
 */
async function readAllLinkSources(
  paths: readonly string[],
  reader: LinkIndexReader,
  isActive: () => boolean,
): Promise<readonly LinkIndexSource[] | null> {
  const batches: (readonly string[])[] = [];
  for (let start = 0; start < paths.length; start += LINK_INDEX_BATCH_SIZE) {
    batches.push(paths.slice(start, start + LINK_INDEX_BATCH_SIZE));
  }
  const completed: (readonly LinkIndexSource[] | undefined)[] = Array.from(
    { length: batches.length },
    () => undefined,
  );
  let nextBatch = 0;
  let failed = false;

  const worker = async (): Promise<void> => {
    while (!failed && isActive()) {
      const batchIndex = nextBatch;
      nextBatch += 1;
      if (batchIndex >= batches.length) return;
      try {
        const result = await reader(batches[batchIndex] ?? []);
        if (failed || !isActive()) return;
        completed[batchIndex] = result;
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };

  const workerCount = Math.min(LINK_INDEX_CONCURRENCY, batches.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (failed || !isActive()) return null;
  return completed.flatMap((batch) => batch ?? []);
}

/** 会话代际变化，或同一会话内索引对象变化时，链接缓存必须失效。 */
export function linkIndexNeedsReset(
  previousGeneration: number,
  currentGeneration: number,
  nextIndex: VaultIndexSnapshot,
  currentIndex: VaultIndexSnapshot,
): boolean {
  return previousGeneration !== currentGeneration || nextIndex !== currentIndex;
}

export interface VaultIndexState {
  readonly index: VaultIndexSnapshot;
  readonly linkIndex: LinkIndex | null;
  readonly linkIndexStatus: 'idle' | 'building' | 'ready' | 'error';
  /** 幂等触发后台构建：已有索引/构建中/空库直接返回；索引随库变更事件失效。 */
  readonly ensureLinkIndex: (reader?: LinkIndexReader) => void;
  readonly reconcilePaths: (paths: readonly string[]) => Promise<void>;
}

export const useVaultIndexStore = create<VaultIndexState>()((set, get) => ({
  index: coreRuntime.getCore().getIndex(),
  linkIndex: null,
  linkIndexStatus: 'idle',
  ensureLinkIndex: (reader = readVaultDocuments) => {
    const state = get();
    if (state.linkIndexStatus === 'building' || state.linkIndexStatus === 'ready') return;
    if (state.index.docs.size === 0) return;
    const generation = coreRuntime.getGeneration();
    const isActive = (): boolean => coreRuntime.getGeneration() === generation;
    set({ linkIndexStatus: 'building' });
    void (async () => {
      try {
        const paths = [...get().index.docs.values()].map((entry) => entry.path);
        const sources = await readAllLinkSources(paths, reader, isActive);
        // 切库/重建后旧批次直接丢弃，不写任何状态。
        if (!isActive() || sources === null) return;
        set({ linkIndex: buildLinkIndex(sources), linkIndexStatus: 'ready' });
      } catch {
        // 旧会话失败不污染新库；当前会话失败仍进入 error。
        if (!isActive()) return;
        set({ linkIndex: null, linkIndexStatus: 'error' });
      }
    })();
  },
  reconcilePaths: (paths) => coreRuntime.getCore().reconcilePaths(paths),
}));
