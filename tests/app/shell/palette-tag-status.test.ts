import assert from 'node:assert/strict';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

interface NoticeProps {
  readonly status?: {
    readonly failedCount: number;
    readonly loading: boolean;
    readonly retry: () => void;
  };
}

void test('标签状态只在存在失败时渲染一次聚合提示', async () => {
  let vite: ViteDevServer | null = null;
  try {
    vite = await createServer({
      root: process.cwd(),
      configFile: false,
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    const mod = await vite.ssrLoadModule('/src/features/commands/PaletteTagStatus.tsx') as {
      PaletteTagStatusNotice: ComponentType<NoticeProps>;
    };
    const empty = renderToStaticMarkup(createElement(mod.PaletteTagStatusNotice, {
      status: { failedCount: 0, loading: false, retry: () => undefined },
    }));
    assert.equal(empty, '');

    const html = renderToStaticMarkup(createElement(mod.PaletteTagStatusNotice, {
      status: { failedCount: 3, loading: false, retry: () => undefined },
    }));
    assert.match(html, /部分文档标签读取失败/);
    assert.match(html, /重试/);
    assert.equal((html.match(/role="status"/g) ?? []).length, 1);
  } finally {
    await vite?.close();
  }
});
