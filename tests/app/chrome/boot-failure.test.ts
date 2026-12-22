import assert from 'node:assert/strict';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

interface BootFailureProps {
  readonly message: string;
  readonly onRetry: () => void;
}

void test('H13：启动失败页同时提供重试与切换库入口', async () => {
  let vite: ViteDevServer | null = null;
  try {
    vite = await createServer({
      root: process.cwd(),
      configFile: false,
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    const mod = (await vite.ssrLoadModule('/src/app/chrome/BootFailure.tsx')) as {
      BootFailure: ComponentType<BootFailureProps>;
    };
    const html = renderToStaticMarkup(
      createElement(mod.BootFailure, { message: 'E_IO 权限不足', onRetry: () => undefined }),
    );
    assert.match(html, /启动失败 · E_IO 权限不足/);
    assert.match(html, /重试/);
    assert.match(html, /切换库…/);
  } finally {
    await vite?.close();
  }
});

void test('App 启动失败分支委托给 BootFailure 组件', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../../../src/app/App.tsx', import.meta.url), 'utf8');
  assert.match(source, /<BootFailure message=\{lastError\?\.message \?\? '未知错误'\} onRetry=\{/);
});
