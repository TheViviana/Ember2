import assert from 'node:assert/strict';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

void test('媒体子菜单错误状态显示警告与重试，loading 不显示重试', async () => {
  let vite: ViteDevServer | null = null;
  try {
    vite = await createServer({
      root: process.cwd(),
      configFile: false,
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    const mod = await vite.ssrLoadModule('/src/app/canvas/DocSubmenuStatusRow.tsx') as {
      DocSubmenuStatusRow: ComponentType<{
        status: { kind: 'loading' | 'error'; label: string };
        onRetry?: () => void;
      }>;
    };
    const loading = renderToStaticMarkup(createElement(mod.DocSubmenuStatusRow, {
      status: { kind: 'loading', label: '正在读取媒体库…' },
    }));
    assert.match(loading, /正在读取媒体库/);
    assert.doesNotMatch(loading, /重试/);

    const error = renderToStaticMarkup(createElement(mod.DocSubmenuStatusRow, {
      status: { kind: 'error', label: '媒体列表读取失败' },
      onRetry: () => undefined,
    }));
    assert.match(error, /媒体列表读取失败/);
    assert.match(error, /重试/);
    assert.match(error, /role="status"/);
  } finally {
    await vite?.close();
  }
});
