import test from 'node:test';
import assert from 'node:assert/strict';
import {
  launchReader,
  type ReaderLaunchDeps,
} from '../../../src/features/reading/reader-launch.ts';
import type { MediaEntryDto } from '../../../src/types/ipc.ts';

const HASH = 'a'.repeat(64);
const MEDIA_PATH = `media/doc/aa/${HASH}.epub`;
const PDF_PATH = `media/doc/aa/${HASH}.pdf`;
const VIEWPORT = { width: 1200, height: 800 };

function mediaEntry(path = MEDIA_PATH): MediaEntryDto {
  return { path, hash: HASH, kind: 'doc', bytes: 1234, modifiedMs: 1 };
}

function ipcError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

interface FakeOptions {
  readonly entry?: MediaEntryDto | null;
  readonly readError?: Error;
  readonly writeError?: Error;
  readonly backfillError?: Error;
  readonly path?: string;
}

function fakeDeps(options: FakeOptions = {}) {
  const calls: string[] = [];
  const written: Array<{ hash: string; expectedSha: string; format: string }> = [];
  const opened: Array<{ id: string; content: string; viewport: typeof VIEWPORT }> = [];
  const titles: Array<{ id: string; title: string }> = [];
  const deps: ReaderLaunchDeps = {
    listMedia: () => {
      calls.push('list');
      return Promise.resolve(
        options.entry === null ? [] : [options.entry ?? mediaEntry(options.path)],
      );
    },
    readRecord: () => {
      calls.push('read');
      if (options.readError !== undefined) return Promise.reject(options.readError);
      return Promise.resolve({});
    },
    writeRecord: (hash, record, expectedSha) => {
      calls.push('write');
      if (options.writeError !== undefined) return Promise.reject(options.writeError);
      written.push({ hash, expectedSha, format: record.media.format });
      return Promise.resolve({});
    },
    backfillTitle: () => {
      calls.push('backfill');
      if (options.backfillError !== undefined) return Promise.reject(options.backfillError);
      return Promise.resolve(true);
    },
    setWindowTitle: (id, title) => {
      calls.push('title');
      titles.push({ id, title });
    },
    openWindow: (id, content, viewport) => {
      calls.push('open');
      opened.push({ id, content, viewport });
    },
    getViewport: () => {
      calls.push('viewport');
      return VIEWPORT;
    },
    now: () => '2026-12-04T00:00:00.000Z',
    readerContent: 'reader',
  };
  return { deps, calls, written, opened, titles };
}

void test('路径不存在：返回 false，不读记录、不回填、不开窗', async () => {
  const fake = fakeDeps({ entry: null });
  const result = await launchReader(fake.deps, MEDIA_PATH, '标题');
  assert.equal(result, false);
  assert.deepEqual(fake.calls, ['list']);
  assert.equal(fake.opened.length, 0);
});

void test('记录已存在：不 write、不回填，直接设置标题并开窗', async () => {
  const fake = fakeDeps();
  const result = await launchReader(fake.deps, MEDIA_PATH, '书名');
  assert.equal(result, true);
  assert.deepEqual(fake.calls, ['list', 'read', 'title', 'viewport', 'open']);
  assert.equal(fake.written.length, 0);
  assert.deepEqual(fake.opened, [{ id: `reader/${HASH}`, content: 'reader', viewport: VIEWPORT }]);
  assert.deepEqual(fake.titles, [{ id: `reader/${HASH}`, title: '书名' }]);
});

void test('read 抛 E_NOT_FOUND：补建 write 后回填并开窗', async () => {
  const fake = fakeDeps({ readError: ipcError('E_NOT_FOUND') });
  const result = await launchReader(fake.deps, MEDIA_PATH, '文件名');
  assert.equal(result, true);
  assert.deepEqual(fake.calls, ['list', 'read', 'write', 'backfill', 'title', 'viewport', 'open']);
  assert.deepEqual(fake.written, [{ hash: HASH, expectedSha: '', format: 'epub' }]);
});

void test('write 抛 E_CONFLICT：静默继续，不回填并开窗', async () => {
  const fake = fakeDeps({
    readError: ipcError('E_NOT_FOUND'),
    writeError: ipcError('E_CONFLICT'),
  });
  const result = await launchReader(fake.deps, MEDIA_PATH, '文件名');
  assert.equal(result, true);
  assert.deepEqual(fake.calls, ['list', 'read', 'write', 'title', 'viewport', 'open']);
  assert.equal(fake.written.length, 0);
});

void test('EPUB 回填失败：吞掉回填错误，仍按原顺序开窗', async () => {
  const fake = fakeDeps({
    readError: ipcError('E_NOT_FOUND'),
    backfillError: new Error('OPF broken'),
  });
  const result = await launchReader(fake.deps, MEDIA_PATH, '文件名');
  assert.equal(result, true);
  assert.deepEqual(fake.calls, ['list', 'read', 'write', 'backfill', 'title', 'viewport', 'open']);
  assert.equal(fake.opened.length, 1);
});

void test('read 抛非 E_NOT_FOUND：原样抛出，不 write、不开窗', async () => {
  const failure = ipcError('E_IO');
  const fake = fakeDeps({ readError: failure });
  await assert.rejects(launchReader(fake.deps, MEDIA_PATH, '书名'), (error) => error === failure);
  assert.deepEqual(fake.calls, ['list', 'read']);
  assert.equal(fake.written.length, 0);
  assert.equal(fake.opened.length, 0);
});

void test('read E_NOT_FOUND + write E_CONFLICT 与其它写错误不混淆', async () => {
  const conflict = fakeDeps({
    readError: ipcError('E_NOT_FOUND'),
    writeError: ipcError('E_CONFLICT'),
  });
  assert.equal(await launchReader(conflict.deps, MEDIA_PATH, '书名'), true);
  assert.deepEqual(conflict.calls, ['list', 'read', 'write', 'title', 'viewport', 'open']);

  const failure = ipcError('E_IO');
  const failed = fakeDeps({ readError: ipcError('E_NOT_FOUND'), writeError: failure });
  await assert.rejects(
    launchReader(failed.deps, MEDIA_PATH, '书名'),
    (error) => error === failure,
  );
  assert.deepEqual(failed.calls, ['list', 'read', 'write']);
  assert.equal(failed.opened.length, 0);
});

void test('PDF 记录不存在：补建后不执行 EPUB 回填，直接开窗', async () => {
  const fake = fakeDeps({ path: PDF_PATH, readError: ipcError('E_NOT_FOUND') });
  const result = await launchReader(fake.deps, PDF_PATH, 'PDF 标题');
  assert.equal(result, true);
  assert.deepEqual(fake.calls, ['list', 'read', 'write', 'title', 'viewport', 'open']);
  assert.equal(fake.written[0]?.format, 'pdf');
});
