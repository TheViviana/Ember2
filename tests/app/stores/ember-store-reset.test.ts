/**
 * 切库会话重置：disposeCore 必须清空旧库索引、文档与链接索引，
 * 且 beforeEach 显式回到初始态，不依赖测试文件之间的进程隔离。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import { beforeEach, test } from 'node:test';

import type { DocState } from '../../../src/core/doc-store.ts';
import type { LinkIndex } from '../../../src/core/link-index.ts';
import type { DocMeta } from '../../../src/core/vault-index.ts';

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

const { useEmberStore } = await import('../../../src/app/stores/ember-store.ts');

const DOC: DocState = {
  path: 'a.md',
  text: 'hello',
  baseSha: 'sha',
  dirty: false,
  saving: false,
  error: null,
  external: null,
  conflictCopy: null,
  conflictCopyFailed: false,
};

beforeEach(async () => {
  // 显式回到初始态：disposeCore 会清空会话状态并递增代际。
  await useEmberStore.getState().disposeCore();
});

void test('disposeCore 清空旧库索引、文档与链接索引', async () => {
  const indexDocs = new Map<string, DocMeta>([
    ['a.md', { path: 'a.md', bytes: 5, sha256: 'sha', modifiedMs: 1 }],
  ]);
  const linkIndex: LinkIndex = {
    entries: new Map(),
    backlinks: new Map(),
    sourceCount: 0,
  };
  useEmberStore.setState({
    index: Object.freeze({ docs: indexDocs }),
    docs: new Map([['a.md', DOC]]),
    linkIndex,
    linkIndexStatus: 'ready',
  });

  await useEmberStore.getState().disposeCore();

  const state = useEmberStore.getState();
  assert.equal(state.index.docs.size, 0);
  assert.equal(state.docs.size, 0);
  assert.equal(state.linkIndex, null);
  assert.equal(state.linkIndexStatus, 'idle');
  assert.equal(state.status, 'starting');
});