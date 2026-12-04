import assert from 'node:assert/strict';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

interface DialogProps {
  readonly path: string;
  readonly deleting: boolean;
  readonly cleanupCount: number | null;
  readonly cleanupChecked?: boolean;
  readonly onCleanupChange?: (checked: boolean) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

void test('reading 不完整时删除框显示未知标注且不提供清理勾选', async () => {
  let vite: ViteDevServer | null = null;
  try {
    vite = await createServer({
      root: process.cwd(),
      configFile: false,
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    const mod = await vite.ssrLoadModule('/src/app/panels/media/DeleteConfirmDialog.tsx') as {
      DeleteConfirmDialog: ComponentType<DialogProps>;
    };
    const html = renderToStaticMarkup(createElement(mod.DeleteConfirmDialog, {
      path: 'media/doc/a.pdf',
      deleting: false,
      cleanupCount: null,
      cleanupChecked: true,
      onCleanupChange: () => undefined,
      onCancel: () => undefined,
      onConfirm: () => undefined,
    }));
    assert.match(html, /阅读标注数量未知/);
    assert.doesNotMatch(html, /同时删除这本书的 0 条阅读标注/);
    assert.doesNotMatch(html, /type="checkbox"/);
    assert.match(html, /确认删除/);
  } finally {
    await vite?.close();
  }
});
