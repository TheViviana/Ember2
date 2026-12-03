/**
 * 链接索引基准的独立子进程。由 link-index-ipc.mjs 以 --expose-gc 启动。
 *
 * 这里驱动真实 ensureLinkIndex() / docApi / ipcClient，只替换最底层的
 * Tauri invoke。旧版 ember-store 源码从 git 读取，不 checkout、不写工作树。
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

import type { EmberAppState } from '../../src/app/stores/ember-store.ts';

interface PerfInvokeArgs {
  readonly path?: unknown;
  readonly paths?: unknown;
}

interface PerfInvokeResult {
  readonly path: string;
  readonly text: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly modifiedMs: number;
}

interface PerfSample {
  readonly version: string;
  readonly source: string;
  readonly docs: number;
  readonly docsBytes: number;
  readonly maxInflightIpc: number;
  readonly ipc: {
    readonly vault_read: number;
    readonly vault_read_many: number;
    readonly totalCalls: number;
    readonly requestedDocs: number;
    readonly batchSizeHistogram: Record<string, number>;
  };
  readonly sourceCount: number;
  readonly harnessElapsedMs: number;
  readonly heapBeforeBytes: number;
  readonly heapAfterReadyBytes: number;
  readonly heapAfterGcBytes: number;
  readonly sampledPeakHeapUsedBytes: number;
  readonly peakHeapDeltaBytes: number;
}

type PerfGlobal = typeof globalThis & {
  __emberPerfInvoke?: (command: string, args?: unknown) => Promise<unknown>;
  gc?: () => void;
};

const OLD_STORE_SPEC = '67e3d9a^';
const STORE_RELATIVE_PATH = 'src/app/stores/ember-store.ts';
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const storePath = resolve(repoRoot, STORE_RELATIVE_PATH);
const storeUrl = pathToFileURL(storePath).href;
const tauriCoreUrl = 'perf:tauri-core';

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? undefined : process.argv[index + 1];
  if (value === undefined) throw new Error(`missing argument ${name}`);
  return value;
}

const fixtureRoot = argument('--root');
const version = argument('--version');
const docs = Number(argument('--docs'));
const docsBytes = Number(argument('--bytes'));
const oldSource = version === 'before_67e3d9a'
  ? readOldStoreSource()
  : null;

function readOldStoreSource(): string {
  return execFileSync('git', ['show', `${OLD_STORE_SPEC}:${STORE_RELATIVE_PATH}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tauri-apps/api/core') {
      return { url: tauriCoreUrl, shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      extname(specifier) === '' &&
      context.parentURL !== undefined
    ) {
      const candidate = fileURLToPath(new URL(`${specifier}.ts`, context.parentURL));
      if (existsSync(candidate)) return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === tauriCoreUrl) {
      return {
        format: 'module',
        shortCircuit: true,
        source: [
          'export const invoke = (...args) => globalThis.__emberPerfInvoke(...args);',
          'export class Channel {}',
        ].join('\n'),
      };
    }
    const loaded = nextLoad(url, context);
    if (url === storeUrl && oldSource !== null) {
      return { ...loaded, source: oldSource, shortCircuit: true };
    }
    return loaded;
  },
});

const expectedPaths = Array.from(
  { length: docs },
  (_, index) => `documents/doc-${String(index + 1).padStart(4, '0')}.md`,
);

let inflight = 0;
let maxInflightIpc = 0;
let requestedDocs = 0;
let heapPeakBytes = 0;
const callCounts: Record<string, number> = { vault_read: 0, vault_read_many: 0 };
const pathCounts = new Map<string, number>();
const batchSizes: number[] = [];

function observeHeap(): void {
  const used = process.memoryUsage().heapUsed;
  if (used > heapPeakBytes) heapPeakBytes = used;
}

function recordPaths(paths: readonly string[]): void {
  requestedDocs += paths.length;
  for (const path of paths) {
    pathCounts.set(path, (pathCounts.get(path) ?? 0) + 1);
  }
}

async function fakeInvoke(command: string, rawArgs?: unknown): Promise<PerfInvokeResult | PerfInvokeResult[]> {
  if (command !== 'vault_read' && command !== 'vault_read_many') {
    throw new Error(`unexpected IPC command: ${command}`);
  }
  const args = (rawArgs ?? {}) as PerfInvokeArgs;
  const singlePath = typeof args.path === 'string' ? args.path : null;
  const batchPaths = Array.isArray(args.paths)
    ? args.paths.filter((path): path is string => typeof path === 'string')
    : null;

  if (command === 'vault_read') {
    if (singlePath === null || batchPaths !== null) {
      throw new Error('invalid vault_read request');
    }
  } else if (batchPaths === null || singlePath !== null) {
    throw new Error('invalid vault_read_many request');
  }

  const paths = command === 'vault_read'
    ? [singlePath as string]
    : (batchPaths as readonly string[]);
  callCounts[command] = (callCounts[command] ?? 0) + 1;
  if (command === 'vault_read_many') batchSizes.push(paths.length);
  recordPaths(paths);

  inflight += 1;
  if (inflight > maxInflightIpc) maxInflightIpc = inflight;
  observeHeap();
  try {
    const reads = await Promise.all(paths.map(async (path) => {
      const absolute = resolve(fixtureRoot, path);
      if (!absolute.startsWith(`${fixtureRoot}/`)) throw new Error(`path escapes fixture: ${path}`);
      const text = await readFile(absolute, 'utf8');
      return {
        path,
        text,
        bytes: Buffer.byteLength(text, 'utf8'),
        sha256: 'benchmark-fixed-sha',
        modifiedMs: 1,
      } satisfies PerfInvokeResult;
    }));
    observeHeap();
    return command === 'vault_read' ? (reads[0] as PerfInvokeResult) : reads;
  } finally {
    inflight -= 1;
    observeHeap();
  }
}

const perfGlobal = globalThis as PerfGlobal;
perfGlobal.__emberPerfInvoke = fakeInvoke;

interface PerfStore {
  getState: () => EmberAppState;
  setState: (partial: Partial<EmberAppState>) => void;
}

const { useEmberStore } = (await import(storeUrl)) as { useEmberStore: PerfStore };

function gcTwice(): void {
  if (typeof perfGlobal.gc !== 'function') throw new Error('node --expose-gc is required');
  perfGlobal.gc();
  perfGlobal.gc();
}

const docsMap = new Map(expectedPaths.map((path) => [path, {
  path,
  bytes: docsBytes,
  sha256: '',
  modifiedMs: 1,
}]));
useEmberStore.setState({
  index: Object.freeze({ docs: docsMap }),
  linkIndex: null,
  linkIndexStatus: 'idle',
});

gcTwice();
const heapBeforeBytes = process.memoryUsage().heapUsed;
heapPeakBytes = heapBeforeBytes;
const sampler = setInterval(observeHeap, 1);

const startedAt = performance.now();
useEmberStore.getState().ensureLinkIndex();
while (useEmberStore.getState().linkIndexStatus === 'building') {
  if (performance.now() - startedAt > 60_000) throw new Error('link index build timed out');
  await new Promise<void>((resolve) => setTimeout(resolve, 1));
  observeHeap();
}
const harnessElapsedMs = performance.now() - startedAt;
clearInterval(sampler);
observeHeap();

const finalState = useEmberStore.getState();
if (finalState.linkIndexStatus !== 'ready' || finalState.linkIndex === null) {
  throw new Error(`link index did not become ready: ${finalState.linkIndexStatus}`);
}
if (finalState.linkIndex.sourceCount !== docs) {
  throw new Error(`sourceCount ${finalState.linkIndex.sourceCount} != ${docs}`);
}
const heapAfterReadyBytes = process.memoryUsage().heapUsed;
if (heapAfterReadyBytes > heapPeakBytes) heapPeakBytes = heapAfterReadyBytes;
gcTwice();
const heapAfterGcBytes = process.memoryUsage().heapUsed;

validateAndSummarize();

function validateAndSummarize(): void {
  const expectedMaxInflight = version === 'before_67e3d9a' ? docs : 4;
  if (maxInflightIpc !== expectedMaxInflight) {
    throw new Error(`maxInflightIpc ${maxInflightIpc} != ${expectedMaxInflight}`);
  }

  if (version === 'before_67e3d9a') {
    if (callCounts.vault_read !== docs || callCounts.vault_read_many !== 0) {
      throw new Error(`unexpected old-version IPC counts: ${JSON.stringify(callCounts)}`);
    }
  } else {
    if (callCounts.vault_read !== 0 || callCounts.vault_read_many !== 63) {
      throw new Error(`unexpected batch IPC counts: ${JSON.stringify(callCounts)}`);
    }
    if (requestedDocs !== docs) throw new Error(`requestedDocs ${requestedDocs} != ${docs}`);
    if (batchSizes.some((size) => size > 32)) throw new Error('batch exceeds 32 paths');
  }

  for (const path of expectedPaths) {
    const count = pathCounts.get(path) ?? 0;
    if (count !== 1) throw new Error(`path ${path} requested ${count} times, expected exactly 1`);
  }
  if (pathCounts.size !== docs) throw new Error(`path union ${pathCounts.size} != ${docs}`);

  const histogram: Record<string, number> = {};
  for (const size of batchSizes) histogram[String(size)] = (histogram[String(size)] ?? 0) + 1;

  const sample: PerfSample = {
    version,
    source: version === 'before_67e3d9a' ? `${OLD_STORE_SPEC}:${STORE_RELATIVE_PATH}` : 'worktree',
    docs,
    docsBytes,
    maxInflightIpc,
    ipc: {
      vault_read: callCounts.vault_read ?? 0,
      vault_read_many: callCounts.vault_read_many ?? 0,
      totalCalls: (callCounts.vault_read ?? 0) + (callCounts.vault_read_many ?? 0),
      requestedDocs,
      batchSizeHistogram: histogram,
    },
    sourceCount: finalState.linkIndex?.sourceCount ?? 0,
    harnessElapsedMs,
    heapBeforeBytes,
    heapAfterReadyBytes,
    heapAfterGcBytes,
    sampledPeakHeapUsedBytes: heapPeakBytes,
    peakHeapDeltaBytes: heapPeakBytes - heapBeforeBytes,
  };
  console.log(`EMBER_PERF_RESULT:${JSON.stringify(sample)}`);
}
