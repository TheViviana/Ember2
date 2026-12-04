import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EmberIpcError } from '../../../src/core/errors.ts';
import type { DocMeta } from '../../../src/core/vault-index.ts';
import {
  loadPaletteTags,
  type PaletteTagCache,
} from '../../../src/app/shell/palette-tag-loader.ts';

function doc(path: string): DocMeta {
  return { path, bytes: 1, sha256: `${path}-sha`, modifiedMs: 1 };
}

function notFound(path: string): EmberIpcError {
  return new EmberIpcError('vault_read', 'E_NOT_FOUND', `${path} missing`, 'E_NOT_FOUND');
}

void test('成功文档保留 tags，NOT_FOUND 忽略，其它失败聚合且不伪装为空标签', async () => {
  const docs = [doc('ok.md'), doc('missing.md'), doc('io.md')];
  const cache: PaletteTagCache = new Map();
  const result = await loadPaletteTags(docs, cache, (path) => {
    if (path === 'ok.md') {
      return Promise.resolve('---\ntags: [project, inbox]\n---\n正文');
    }
    if (path === 'missing.md') return Promise.reject(notFound(path));
    return Promise.reject(new Error('disk unavailable'));
  });

  assert.deepEqual(result.tags.get('ok.md'), ['project', 'inbox']);
  assert.deepEqual(result.tags.get('missing.md'), []);
  assert.equal(result.tags.has('io.md'), false);
  assert.deepEqual(result.failedPaths, ['io.md']);
  assert.deepEqual(result.notFoundPaths, ['missing.md']);
  assert.deepEqual(cache.get('ok.md')?.tags, ['project', 'inbox']);
  assert.equal(cache.has('io.md'), false);
});

void test('相同 SHA 使用缓存，不重复读取；变化的文档重新读取', async () => {
  const first = doc('a.md');
  const cache: PaletteTagCache = new Map();
  let reads = 0;
  const readText = (): Promise<string> => {
    reads += 1;
    return Promise.resolve('---\ntags: [one]\n---');
  };

  await loadPaletteTags([first], cache, readText);
  const cached = await loadPaletteTags([first], cache, readText);
  assert.equal(reads, 1);
  assert.deepEqual(cached.tags.get('a.md'), ['one']);

  const changed = { ...first, sha256: 'new-sha' };
  await loadPaletteTags([changed], cache, () => {
    reads += 1;
    return Promise.resolve('---\ntags: [two]\n---');
  });
  assert.equal(reads, 2);
  assert.deepEqual(cache.get('a.md')?.tags, ['two']);
});
