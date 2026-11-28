/**
 * fetch 执行链：预检（URL/目标/只读）、成功写回、标题兜底、截断、错误映射与取消。
 * 取消口径与 route 一致：abort 后立即结算 failed/cancelled，晚到结果不写不提示。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect, mutate, type CanvasCommand, type CanvasDocument } from '#canvas-format';
import { EmberIpcError } from '../../../src/core/errors.ts';
import type { HtmlArticle } from '../../../src/core/html-to-markdown.ts';
import type { WebFetchDto } from '../../../src/types/ipc.ts';
import { AI_RUN_MAX_CHARS } from '../../../src/app/canvas/ai-node-execution.ts';
import { createUpdateFetchUrlCommand } from '../../../src/app/canvas/canvas-interactions.ts';
import { runFetchNode, type FetchRunNode } from '../../../src/app/canvas/fetch-node-run.ts';

const DTO: WebFetchDto = {
  url: 'https://example.com/a',
  status: 200,
  contentType: 'text/html; charset=utf-8',
  text: '<p>正文</p>',
  bytes: 12,
  truncated: false,
};

interface HarnessOptions {
  readonly node?: Partial<FetchRunNode>;
  readonly targetId?: string | null;
  readonly count?: number;
  readonly readOnly?: boolean;
  readonly signal?: AbortSignal;
  readonly dto?: WebFetchDto;
  readonly fetch?: (signal?: AbortSignal) => Promise<WebFetchDto>;
  readonly convert?: (html: string) => HtmlArticle;
  readonly failWrite?: boolean;
}

interface HarnessResult {
  readonly outcome: Awaited<ReturnType<typeof runFetchNode>>;
  readonly notices: readonly string[];
  readonly flashes: readonly ('ok' | 'fail')[];
  readonly commands: readonly CanvasCommand[];
  readonly fetches: number;
  readonly converts: number;
}

async function run(options: HarnessOptions = {}): Promise<HarnessResult> {
  const notices: string[] = [];
  const flashes: ('ok' | 'fail')[] = [];
  const commands: CanvasCommand[] = [];
  let fetches = 0;
  let converts = 0;
  const node: FetchRunNode = {
    id: 'f',
    type: 'fetch',
    url: 'https://example.com/a',
    ...options.node,
  };
  const count = options.count ?? (options.targetId === null ? 0 : 1);
  const outcome = await runFetchNode('f', {
    isReadOnly: () => options.readOnly === true,
    signal: options.signal,
    readNode: (id) => (id === 'f' ? node : null),
    findTarget: () => ({ targetId: options.targetId === undefined ? 'out' : options.targetId, count }),
    fetchUrl: (_request, signal) => {
      fetches += 1;
      return options.fetch?.(signal) ?? Promise.resolve(options.dto ?? DTO);
    },
    convert: (html) => {
      converts += 1;
      return (
        options.convert?.(html) ?? { title: '', body: html, markdown: html }
      );
    },
    notice: (message) => notices.push(message),
    flash: (_id, kind) => flashes.push(kind),
    executeCommands: (cmds) => {
      if (options.failWrite === true) throw new Error('write failed');
      commands.push(...cmds);
    },
  });
  return { outcome, notices, flashes, commands, fetches, converts };
}

void test('HTML 成功：写入转换后的 Markdown，绿色闪示', async () => {
  const markdown = '# 标题\n\n正文';
  const result = await run({
    convert: () => ({ title: '标题', body: '正文', markdown }),
  });
  assert.deepEqual(result.outcome, {
    kind: 'ok',
    targetNodeId: 'out',
    chars: markdown.length,
    truncated: false,
  });
  assert.deepEqual(result.commands, [
    { kind: 'updateNode', id: 'out', changes: { label: markdown } },
  ]);
  assert.deepEqual(result.flashes, ['ok']);
  assert.deepEqual(result.notices, []);
});

void test('纯文本原样（trim）写入，不调用转换器', async () => {
  const result = await run({
    dto: { ...DTO, contentType: 'text/plain', text: '  hello \n' },
  });
  assert.equal(result.converts, 0);
  assert.equal(result.outcome.kind, 'ok');
  assert.deepEqual(result.commands, [
    { kind: 'updateNode', id: 'out', changes: { label: 'hello' } },
  ]);
});

void test('正文为空但有标题：写入标题并提示', async () => {
  const result = await run({
    convert: () => ({ title: '孤立标题', body: '', markdown: '# 孤立标题' }),
  });
  assert.equal(result.outcome.kind, 'ok');
  assert.deepEqual(result.commands, [
    { kind: 'updateNode', id: 'out', changes: { label: '# 孤立标题' } },
  ]);
  assert.deepEqual(result.notices, ['未抽取到正文，已写入页面标题']);
});

void test('正文与标题都为空：不写、提示、红色闪示', async () => {
  const result = await run({
    convert: () => ({ title: '', body: '', markdown: '' }),
  });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'empty' });
  assert.equal(result.commands.length, 0);
  assert.deepEqual(result.notices, ['未抽取到正文，目标保持不变']);
  assert.deepEqual(result.flashes, ['fail']);
});

void test('输出超长：截断后写入并提示，不是拒绝', async () => {
  const body = 'x'.repeat(AI_RUN_MAX_CHARS + 10);
  const result = await run({ convert: () => ({ title: '', body, markdown: body }) });
  assert.equal(result.outcome.kind, 'ok');
  if (result.outcome.kind === 'ok') {
    assert.equal(result.outcome.chars, AI_RUN_MAX_CHARS);
    assert.equal(result.outcome.truncated, true);
  }
  const write = result.commands[0];
  assert.equal(write?.kind, 'updateNode');
  if (write?.kind === 'updateNode') {
    assert.equal(String(write.changes.label).length, AI_RUN_MAX_CHARS);
  }
  assert.match(result.notices[0] ?? '', /已截断/);
});

void test('无目标：不发起抓取，提示且不写', async () => {
  const result = await run({ targetId: null });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'no-target' });
  assert.equal(result.fetches, 0);
  assert.equal(result.commands.length, 0);
  assert.deepEqual(result.notices, ['抓取节点需要连接一个文本输出目标']);
});

void test('多目标：提示不唯一，不发起抓取', async () => {
  const result = await run({ targetId: null, count: 2 });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'no-target' });
  assert.equal(result.fetches, 0);
  assert.deepEqual(result.notices, ['抓取节点的文本输出目标不唯一，请只连一个']);
});

void test('URL 预检：空 / 非 HTTPS / 含凭据 / 非法协议都在 IPC 前拒绝', async () => {
  for (const [url, reason] of [
    ['', 'no-url'],
    ['http://example.com/a', 'invalid-url'],
    ['https://user:pass@example.com/a', 'invalid-url'],
    ['javascript:alert(1)', 'invalid-url'],
    ['not a url', 'invalid-url'],
  ] as const) {
    const result = await run({ node: { url } });
    assert.deepEqual(result.outcome, { kind: 'failed', reason }, url);
    assert.equal(result.fetches, 0, url);
    assert.equal(result.commands.length, 0, url);
  }
});

void test('卡片清空 URL：命令提交 null 删除字段，画布不进入只读，再运行走 no-url 预检', async () => {
  const doc: CanvasDocument = {
    schemaVersion: 4,
    nodes: [{ id: 'f', type: 'fetch', x: 0, y: 0, url: 'https://a.test/' }],
    edges: [],
  };
  const command = createUpdateFetchUrlCommand('f', '   ');
  assert.deepEqual(command, { kind: 'updateNode', id: 'f', changes: { url: null } });
  const cleared = mutate(doc, [command]);
  assert.equal(cleared.ok, true);
  if (!cleared.ok) return;
  assert.deepEqual(inspect(cleared.document).issues, []);
  assert.equal('url' in (cleared.document.nodes[0] as Record<string, unknown>), false);

  const result = await run({ node: { url: undefined } });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'no-url' });
  assert.equal(result.fetches, 0);
});

void test('只读画布：抓取前拒绝', async () => {
  const result = await run({ readOnly: true });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'readonly' });
  assert.equal(result.fetches, 0);
  assert.deepEqual(result.notices, ['画布只读，无法运行抓取']);
});

void test('Rust 错误码映射到可读原因', async () => {
  const result = await run({
    fetch: () =>
      Promise.reject(
        new EmberIpcError(
          'web_fetch',
          'E_FETCH_BLOCKED_HOST',
          '目标主机不允许访问',
          'E_FETCH_BLOCKED_HOST',
        ),
      ),
  });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'blocked-host' });
  assert.equal(result.commands.length, 0);
  assert.deepEqual(result.notices, ['目标主机不允许访问']);
  assert.deepEqual(result.flashes, ['fail']);
});

void test('写回失败：报 apply，不闪绿', async () => {
  const result = await run({ failWrite: true });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'apply' });
  assert.deepEqual(result.flashes, ['fail']);
  assert.deepEqual(result.notices, ['写入失败，未做任何修改']);
});

void test('已取消：不发起抓取、不写、不闪、不提示', async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await run({ signal: controller.signal });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'cancelled' });
  assert.equal(result.fetches, 0);
  assert.deepEqual(result.commands, []);
  assert.deepEqual(result.flashes, []);
  assert.deepEqual(result.notices, []);
});

void test('运行中取消：永不 resolve 的抓取也在 N ms 内结算，晚到结果不写', async () => {
  const controller = new AbortController();
  const lateResolvers: ((dto: WebFetchDto) => void)[] = [];
  const started = Date.now();
  const pending = run({
    signal: controller.signal,
    fetch: () =>
      new Promise<WebFetchDto>((resolve) => {
        lateResolvers.push(resolve);
      }),
  });
  setTimeout(() => controller.abort(), 10);
  const result = await pending;
  const elapsed = Date.now() - started;
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'cancelled' });
  assert.ok(elapsed < 500, `取消后应在短时间内结算，实际 ${elapsed}ms`);
  assert.equal(result.commands.length, 0);
  assert.deepEqual(result.flashes, []);
  assert.deepEqual(result.notices, []);
  // 晚到结果被丢弃，不写回。
  lateResolvers[0]?.({ ...DTO, text: '<p>晚到</p>' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(result.commands.length, 0);
});

void test('取消后晚到拒绝被消费，不产生 unhandledRejection', async () => {
  const controller = new AbortController();
  let unhandled = 0;
  const onUnhandled = (): void => {
    unhandled += 1;
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const result = await run({
      signal: controller.signal,
      fetch: () => {
        queueMicrotask(() => controller.abort());
        return Promise.reject(new Error('late rejection'));
      },
    });
    assert.deepEqual(result.outcome, { kind: 'failed', reason: 'cancelled' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(unhandled, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});