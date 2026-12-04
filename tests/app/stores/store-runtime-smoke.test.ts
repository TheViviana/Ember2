/**
 * P1-07 运行时冒烟：真实 core + 真实 store 订阅桥，仅替换宿主端口。
 *
 * 覆盖切库 reset/hydrate、文件变更后的链接索引失效/重建、关窗时文档与阅读 flush。
 * 不访问 Tauri、真实磁盘或系统定时器。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import type {
  MediaEntryDto,
  ReadingSummaryDto,
} from '../../../src/types/ipc.ts';
import { ipcClient } from '../../../src/data/ipc-client.ts';
import { FakeCanvasPort, FakeEventPort, FakeVaultPort } from '../../kernel/fakes.ts';

interface StoreSmokePorts {
  vault: FakeVaultPort;
  events: FakeEventPort;
  canvas: FakeCanvasPort;
}

const initialPorts: StoreSmokePorts = {
  vault: new FakeVaultPort(),
  events: new FakeEventPort(),
  canvas: new FakeCanvasPort(),
};
const globalWithPorts = globalThis as typeof globalThis & {
  __emberStoreSmokePorts?: StoreSmokePorts;
};
globalWithPorts.__emberStoreSmokePorts = initialPorts;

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
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const key = '__emberStoreSmokePorts';
    if (url.endsWith('/src/data/vault-port.ts')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export function createTauriVaultPort() { return globalThis.${key}.vault; }`,
      };
    }
    if (url.endsWith('/src/data/event-port.ts')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export function createTauriEventPort() { return globalThis.${key}.events; }`,
      };
    }
    if (url.endsWith('/src/data/canvas-port.ts')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export function createTauriCanvasPort() {
          return {
            list: () => globalThis.${key}.canvas.list(),
            read: (id) => globalThis.${key}.canvas.read(id),
            write: (...args) => globalThis.${key}.canvas.write(...args),
          };
        }`,
      };
    }
    return nextLoad(url, context);
  },
});

const { useCoreSessionStore } = await import('../../../src/app/stores/core-session-store.ts');
const { useVaultIndexStore } = await import('../../../src/app/stores/vault-index-store.ts');
const { useDocSessionStore } = await import('../../../src/app/stores/doc-session-store.ts');
const { useCanvasSessionStore } = await import('../../../src/app/stores/canvas-session-store.ts');
const { useLibraryDataStore } = await import('../../../src/app/stores/library-data-store.ts');
const { registerReadingFlusher, flushAllReadings } = await import(
  '../../../src/app/reading-flush-registry.ts'
);
const { installCloseGuard } = await import('../../../src/app/close-guard.ts');
const { createCanvasCloseHooks } = await import('../../../src/app/canvas/close-hooks.ts');

let ports = initialPorts;

beforeEach(async () => {
  await useCoreSessionStore.getState().disposeCore();
  ports = {
    vault: new FakeVaultPort(),
    events: new FakeEventPort(),
    canvas: new FakeCanvasPort(),
  };
  globalWithPorts.__emberStoreSmokePorts = ports;
});

afterEach(async () => {
  await useCoreSessionStore.getState().disposeCore();
});

async function startCurrentCore(): Promise<void> {
  await useCoreSessionStore.getState().rebuildCore();
  assert.equal(useCoreSessionStore.getState().status, 'ready');
}

async function waitFor(predicate: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.fail(message);
}

function libraryLists(mediaPath: string, title: string): {
  readonly media: MediaEntryDto[];
  readonly reading: ReadingSummaryDto[];
} {
  const media: MediaEntryDto[] = [{
    path: mediaPath,
    hash: `hash-${mediaPath}`,
    kind: 'doc',
    bytes: 10,
    modifiedMs: 1,
  }];
  const reading: ReadingSummaryDto[] = [{
    hash: `hash-${mediaPath}`,
    mediaPath,
    format: 'pdf',
    title,
    author: null,
    bytes: 10,
    annotationCount: 1,
    progressPercent: 0.5,
    orphan: false,
    modifiedMs: 1,
  }];
  return { media, reading };
}

void test('切库：清空 A 库状态，rebuild 后发布 B 库索引/文档并重置缓存与 registry', async (context) => {
  let lists = libraryLists('media/a.pdf', 'A 阅读');
  context.mock.method(ipcClient, 'invoke', <T>(command: string): Promise<T> => {
    if (command === 'media_list') return Promise.resolve(lists.media as T);
    if (command === 'reading_list') return Promise.resolve(lists.reading as T);
    return Promise.reject(new Error(`unexpected command: ${command}`));
  });

  ports.vault.seed('a.md', 'A [[target]]');
  await startCurrentCore();
  await useDocSessionStore.getState().openDoc('a.md');
  useVaultIndexStore.setState({
    linkIndex: { entries: new Map(), backlinks: new Map(), sourceCount: 1 },
    linkIndexStatus: 'ready',
  });
  const registryA = useCanvasSessionStore.getState().canvasRegistry;

  await useLibraryDataStore.getState().load();
  assert.equal(useLibraryDataStore.getState().media[0]?.path, 'media/a.pdf');
  assert.equal(useLibraryDataStore.getState().reading[0]?.title, 'A 阅读');

  await useCoreSessionStore.getState().disposeCore();
  assert.equal(useVaultIndexStore.getState().index.docs.size, 0);
  assert.equal(useDocSessionStore.getState().docs.size, 0);
  assert.equal(useVaultIndexStore.getState().linkIndex, null);
  assert.equal(useLibraryDataStore.getState().media.length, 0);
  assert.equal(useLibraryDataStore.getState().reading.length, 0);
  assert.notEqual(useCanvasSessionStore.getState().canvasRegistry, registryA);

  const vaultB = new FakeVaultPort();
  const eventsB = new FakeEventPort();
  vaultB.identityValue = {
    ...vaultB.identityValue,
    vaultId: 'vault-b',
    root: '/tmp/ember-vault-b',
  };
  vaultB.seed('b.md', 'B 文档');
  ports = { vault: vaultB, events: eventsB, canvas: new FakeCanvasPort() };
  globalWithPorts.__emberStoreSmokePorts = ports;
  lists = libraryLists('media/b.pdf', 'B 阅读');

  await useCoreSessionStore.getState().rebuildCore();
  assert.equal(useCoreSessionStore.getState().identity?.vaultId, 'vault-b');
  assert.deepEqual([...useVaultIndexStore.getState().index.docs.keys()], ['b.md']);
  assert.equal(useDocSessionStore.getState().docs.size, 0);
  assert.equal(useVaultIndexStore.getState().linkIndex, null);

  const openedB = await useDocSessionStore.getState().openDoc('b.md');
  assert.equal(openedB.text, 'B 文档');
  await useLibraryDataStore.getState().load();
  assert.equal(useLibraryDataStore.getState().media[0]?.path, 'media/b.pdf');
  assert.equal(useLibraryDataStore.getState().reading[0]?.title, 'B 阅读');
});

void test('外部文档变更使链接索引失效，随后可用新正文重建', async () => {
  ports.vault.seed('source.md', '[[old-target]]');
  ports.vault.seed('old-target.md', 'old');
  await startCurrentCore();

  const reader = (paths: readonly string[]) => Promise.resolve(paths.map((path) => ({
    path,
    sha256: `sha-${path}`,
    text: ports.vault.files.get(path)?.text ?? '',
  })));
  useVaultIndexStore.getState().ensureLinkIndex(reader);
  await waitFor(
    () => useVaultIndexStore.getState().linkIndexStatus === 'ready',
    '初次链接索引未就绪',
  );
  assert.deepEqual(
    useVaultIndexStore.getState().linkIndex?.entries.get('source.md')?.targets,
    ['old-target'],
  );

  ports.vault.seed('source.md', '[[new-target]]', 100);
  ports.events.emitFileChanged({
    changes: [{
      kind: 'updated',
      path: 'source.md',
      bytes: Buffer.byteLength('[[new-target]]'),
      sha256: 'new-source-sha',
      modifiedMs: 100,
    }],
  });
  await waitFor(
    () => useVaultIndexStore.getState().linkIndex === null,
    'file-changed 未使命中链接索引失效',
  );
  assert.equal(useVaultIndexStore.getState().linkIndexStatus, 'idle');

  useVaultIndexStore.getState().ensureLinkIndex(reader);
  await waitFor(
    () => useVaultIndexStore.getState().linkIndexStatus === 'ready',
    '变更后链接索引未重建',
  );
  assert.deepEqual(
    useVaultIndexStore.getState().linkIndex?.entries.get('source.md')?.targets,
    ['new-target'],
  );
});

void test('关窗 flush：脏文档落盘且阅读 flusher 完成后才 close', async () => {
  ports.vault.seed('a.md', 'base');
  await startCurrentCore();
  await useDocSessionStore.getState().openDoc('a.md');
  useDocSessionStore.getState().editDoc('a.md', 'final text before close');
  await useCanvasSessionStore.getState().openCanvas('canvas-smoke');
  const canvasSave = useCanvasSessionStore.getState().saveCanvas('canvas-smoke', 'canvas final');
  void canvasSave.catch(() => undefined);

  const calls: string[] = [];
  const readingControl: { release: (() => void) | null } = { release: null };
  const readingGate = new Promise<void>((resolve) => {
    readingControl.release = resolve;
  });
  const unregister = registerReadingFlusher('smoke-window', async () => {
    calls.push('reading:start');
    await readingGate;
    calls.push('reading:done');
  });

  let closeCount = 0;
  let textAtClose: string | undefined;
  let readingDoneAtClose = false;
  let canvasFlushedAtClose = false;
  const handlerControl: {
    current: ((event: { preventDefault(): void }) => void | Promise<void>) | null;
  } = { current: null };
  const stopGuard = installCloseGuard({
    onCloseRequested: (next) => {
      handlerControl.current = next;
      return Promise.resolve(() => undefined);
    },
    close: () => {
      closeCount += 1;
      textAtClose = ports.vault.files.get('a.md')?.text;
      readingDoneAtClose = calls.includes('reading:done');
      canvasFlushedAtClose = ports.canvas.writeCalls.some(
        (call) => call.id === 'canvas-smoke' && call.text === 'canvas final',
      );
      return Promise.resolve();
    },
  }, {
    flush: () => useDocSessionStore.getState().flushDocs(),
    canvas: createCanvasCloseHooks(
      useCanvasSessionStore.getState().canvasRegistry,
      {
        flush: (options) => useCanvasSessionStore.getState().flushCanvases(options),
        beginClosing: () => useCanvasSessionStore.getState().beginCanvasClosing(),
        cancelClosing: () => useCanvasSessionStore.getState().cancelCanvasClosing(),
      },
    ),
    reading: { flush: flushAllReadings },
    onFlushError: (message) => assert.fail(message),
    onRegisterError: (message) => assert.fail(message),
  });

  assert.ok(handlerControl.current !== null);
  const closing = Promise.resolve(handlerControl.current({ preventDefault: () => undefined }));
  await waitFor(() => calls.includes('reading:start'), '阅读 flush 未开始');
  assert.equal(closeCount, 0);
  readingControl.release?.();
  await closing;

  assert.equal(closeCount, 1);
  assert.equal(textAtClose, 'final text before close');
  assert.equal(readingDoneAtClose, true);
  assert.equal(canvasFlushedAtClose, true);
  await canvasSave;
  assert.ok(ports.vault.writeCalls.some((call) => call.text === 'final text before close'));
  unregister();
  stopGuard();
});
