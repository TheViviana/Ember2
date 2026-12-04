import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

void test('链接索引 notice 仅在 error 时出现，重试按钮调用回调', async () => {
  let vite: ViteDevServer | null = null;
  try {
    vite = await createServer({
      root: process.cwd(),
      configFile: false,
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    const mod = await vite.ssrLoadModule('/src/app/canvas/CanvasLinkIndexNotice.tsx') as {
      CanvasLinkIndexNoticeView: (props: {
        status: 'idle' | 'building' | 'ready' | 'error';
        error: string | null;
        onRetry: () => void;
      }) => unknown;
    };

    for (const status of ['idle', 'building', 'ready'] as const) {
      assert.equal(
        mod.CanvasLinkIndexNoticeView({ status, error: null, onRetry: () => undefined }),
        null,
      );
    }

    let calls = 0;
    const tree = mod.CanvasLinkIndexNoticeView({
      status: 'error',
      error: 'readMany failed',
      onRetry: () => {
        calls += 1;
      },
    }) as {
      props: {
        children: readonly unknown[];
      };
    };
    assert.match(JSON.stringify(tree), /链接索引建立失败/);
    assert.match(JSON.stringify(tree), /readMany failed/);

    const actions = tree.props.children[2] as {
      props: { children: { props: { onClick: () => void } } };
    };
    actions.props.children.props.onClick();
    assert.equal(calls, 1);
  } finally {
    await vite?.close();
  }
});
