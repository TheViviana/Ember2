/**
 * CR-R2-10：链接索引单源——ember-store 是唯一建立点。
 * 注入 fake 批量 reader 验证：分批读取、限流、状态 idle→building→ready、失败转 error。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import { beforeEach, test } from 'node:test';

import { backlinksOf } from '../../../src/core/link-index.ts';
import type { DocMeta, VaultIndexSnapshot } from '../../../src/core/vault-index.ts';

// app 生产模块沿用 Vite 的无扩展名导入；仅为本测试进程补齐 Node 原生 .ts 解析。
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      extname(specifier) === '' &&
      context.parentURL !== undefined &&
      existsSync(new URL(`${specifier}.ts`, context.parentURL))
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier);
  },
});

const { linkIndexNeedsReset, useVaultIndexStore } = await import('../../../src/app/stores/vault-index-store.ts');
const { useCoreSessionStore } = await import('../../../src/app/stores/core-session-store.ts');

type LinkIndexStatus = ReturnType<typeof useVaultIndexStore.getState>['linkIndexStatus'];
type Source = { readonly path: string; readonly sha256: string; readonly text: string };
type Reader = (paths: readonly string[]) => Promise<readonly Source[]>;

const DOCUMENTS: readonly { readonly path: string; readonly text: string }[] = [
  { path: 'a.md', text: '参看 [[b]]' },
  { path: 'b.md', text: '没有链接' },
];

beforeEach(async () => {
  // 不依赖测试文件/进程隔离：每条用例前显式回到空会话并递增代际。
  await useCoreSessionStore.getState().disposeCore();
});

/** 只替换索引与链接索引切片，其余状态保持 store 原样。 */
function seedPaths(paths: readonly string[]): void {
  const docs = new Map<string, DocMeta>();
  for (const path of paths) {
    const text = DOCUMENTS.find((entry) => entry.path === path)?.text ?? '';
    docs.set(path, {
      path,
      bytes: text.length,
      sha256: `${path}-sha`,
      modifiedMs: 1,
    });
  }
  const index: VaultIndexSnapshot = Object.freeze({ docs });
  useVaultIndexStore.setState({
    index,
    linkIndex: null,
    linkIndexStatus: 'idle',
    linkIndexError: null,
  });
}

function seedIndex(): void {
  seedPaths(DOCUMENTS.map((doc) => doc.path));
}

function sourceOf(path: string): Source {
  const text = DOCUMENTS.find((entry) => entry.path === path)?.text;
  if (text === undefined) throw new Error(`未知路径：${path}`);
  return { path, sha256: `${path}-sha`, text };
}

function waitForStatus(target: LinkIndexStatus): Promise<void> {
  return new Promise<void>((resolve) => {
    if (useVaultIndexStore.getState().linkIndexStatus === target) {
      resolve();
      return;
    }
    const unsubscribe = useVaultIndexStore.subscribe((state) => {
      if (state.linkIndexStatus !== target) return;
      unsubscribe();
      resolve();
    });
  });
}

void test('索引失效判断：代际或引用变化才清空链接缓存', () => {
  const first = Object.freeze({ docs: new Map<string, DocMeta>() });
  const next = Object.freeze({ docs: new Map<string, DocMeta>() });
  assert.equal(linkIndexNeedsReset(1, 1, first, first), false);
  assert.equal(linkIndexNeedsReset(1, 2, first, first), true);
  assert.equal(linkIndexNeedsReset(1, 1, next, first), true);
});

void test('ensureLinkIndex 批量 reader：全库只读一批，状态 idle→building→ready', { timeout: 5000 }, async () => {
  seedIndex();
  const batches: string[][] = [];
  const reader: Reader = (paths) => {
    batches.push([...paths]);
    return Promise.resolve(paths.map(sourceOf));
  };

  assert.equal(useVaultIndexStore.getState().linkIndexStatus, 'idle');
  useVaultIndexStore.getState().ensureLinkIndex(reader);
  assert.equal(useVaultIndexStore.getState().linkIndexStatus, 'building');

  await waitForStatus('ready');
  assert.deepEqual(batches, [['a.md', 'b.md']]);

  const state = useVaultIndexStore.getState();
  assert.equal(state.linkIndex?.sourceCount, 2);
  const backlinks = state.linkIndex === null
    ? []
    : backlinksOf(state.linkIndex, 'b.md').map((entry) => entry.path);
  assert.deepEqual(backlinks, ['a.md']);

  // 已建立后再次触发是幂等的，不会重读全库。
  state.ensureLinkIndex(reader);
  assert.equal(batches.length, 1);
});

void test('任一批次抛错时状态转 error 且不保留索引', { timeout: 5000 }, async () => {
  seedIndex();
  const reader: Reader = (paths) => {
    if (paths.includes('b.md')) return Promise.reject(new Error('读盘失败'));
    return Promise.resolve(paths.map(sourceOf));
  };

  useVaultIndexStore.getState().ensureLinkIndex(reader);
  assert.equal(useVaultIndexStore.getState().linkIndexStatus, 'building');

  await waitForStatus('error');
  assert.equal(useVaultIndexStore.getState().linkIndex, null);
  assert.equal(useVaultIndexStore.getState().linkIndexError, '读盘失败');

  useVaultIndexStore.getState().ensureLinkIndex((paths) =>
    Promise.resolve(paths.map(sourceOf)));
  await waitForStatus('ready');
  assert.equal(useVaultIndexStore.getState().linkIndexError, null);
  assert.equal(useVaultIndexStore.getState().linkIndex?.sourceCount, 2);
});

void test('构建中索引快照变化：旧成功结果丢弃，保持 idle 等待手动重建', { timeout: 5000 }, async () => {
  seedIndex();
  const gate: { open: (() => void) | null } = { open: null };
  const opened = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  const reader: Reader = async (paths) => {
    await opened;
    return paths.map(sourceOf);
  };

  useVaultIndexStore.getState().ensureLinkIndex(reader);
  assert.equal(useVaultIndexStore.getState().linkIndexStatus, 'building');

  seedPaths(DOCUMENTS.map((doc) => doc.path));
  gate.open?.();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

  const state = useVaultIndexStore.getState();
  assert.equal(state.linkIndex, null);
  assert.equal(state.linkIndexStatus, 'idle');
  assert.equal(state.linkIndexError, null);
});

void test('新 attempt 已完成时，旧 attempt 的失败不得覆盖 ready', { timeout: 5000 }, async () => {
  seedIndex();
  const oldGate: { reject: ((error: Error) => void) | null } = { reject: null };
  const oldRead = new Promise<readonly Source[]>((_resolve, reject) => {
    oldGate.reject = reject;
  });
  const oldReader: Reader = () => oldRead;

  useVaultIndexStore.getState().ensureLinkIndex(oldReader);
  seedPaths(DOCUMENTS.map((doc) => doc.path));
  useVaultIndexStore.getState().ensureLinkIndex((paths) =>
    Promise.resolve(paths.map(sourceOf)));
  await waitForStatus('ready');

  oldGate.reject?.(new Error('old attempt failed'));
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

  const state = useVaultIndexStore.getState();
  assert.equal(state.linkIndexStatus, 'ready');
  assert.equal(state.linkIndexError, null);
  assert.equal(state.linkIndex?.sourceCount, 2);
});

void test('构建中 disposeCore：旧批次结果被丢弃，不写回新会话', { timeout: 5000 }, async () => {
  seedIndex();
  const gate: { open: (() => void) | null } = { open: null };
  const opened = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  const reader: Reader = async (paths) => {
    await opened;
    return paths.map(sourceOf);
  };

  useVaultIndexStore.getState().ensureLinkIndex(reader);
  assert.equal(useVaultIndexStore.getState().linkIndexStatus, 'building');

  await useCoreSessionStore.getState().disposeCore();
  gate.open?.();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

  const state = useVaultIndexStore.getState();
  assert.equal(state.linkIndex, null);
  assert.equal(state.linkIndexStatus, 'idle');
});

void test('130 篇文档：每批 ≤32、最大并发 4、共 5 批', { timeout: 5000 }, async () => {
  const paths = Array.from(
    { length: 130 },
    (_, index) => `d${String(index).padStart(3, '0')}.md`,
  );
  seedPaths(paths);

  const batchSizes: number[] = [];
  let active = 0;
  let maxActive = 0;
  let started = 0;
  const releaseGate: { open: (() => void) | null } = { open: null };
  const release = new Promise<void>((resolve) => {
    releaseGate.open = resolve;
  });
  const startedGate: { open: (() => void) | null } = { open: null };
  const fourStarted = new Promise<void>((resolve) => {
    startedGate.open = resolve;
  });

  const reader: Reader = async (batchPaths) => {
    batchSizes.push(batchPaths.length);
    active += 1;
    started += 1;
    maxActive = Math.max(maxActive, active);
    if (started === 4) startedGate.open?.();
    await release;
    active -= 1;
    return batchPaths.map((path) => ({ path, sha256: `${path}-sha`, text: '' }));
  };

  useVaultIndexStore.getState().ensureLinkIndex(reader);
  // 由第 4 个进入 reader 的调用显式 resolve，不依赖微任务顺序。
  await fourStarted;

  assert.equal(started, 4);
  assert.equal(maxActive, 4);
  assert.deepEqual(batchSizes, [32, 32, 32, 32]);

  releaseGate.open?.();
  await waitForStatus('ready');

  assert.equal(batchSizes.length, 5);
  assert.deepEqual([...batchSizes].sort((a, b) => b - a), [32, 32, 32, 32, 2]);
  assert.ok(batchSizes.every((size) => size <= 32));
  assert.ok(maxActive <= 4);
  assert.equal(useVaultIndexStore.getState().linkIndex?.sourceCount, 130);
});

void test('某批失败后不再领取新批次，在途结果不拼接', { timeout: 5000 }, async () => {
  const paths = Array.from(
    { length: 130 },
    (_, index) => `d${String(index).padStart(3, '0')}.md`,
  );
  seedPaths(paths);
  const batchSizes: number[] = [];
  const reader: Reader = (batchPaths) => {
    batchSizes.push(batchPaths.length);
    if (batchPaths.includes(paths[0] ?? '')) return Promise.reject(new Error('首批失败'));
    return Promise.resolve(batchPaths.map((path) => ({ path, sha256: `${path}-sha`, text: '' })));
  };

  useVaultIndexStore.getState().ensureLinkIndex(reader);
  await waitForStatus('error');

  assert.equal(useVaultIndexStore.getState().linkIndex, null);
  assert.equal(batchSizes.length, 4, '只允许最初 4 个在途批次，失败后不得领取第 5 批');
});
