import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AI_CHAT_CONFIG_INITIAL } from '../../../src/features/ai/ai-chat-store.ts';
import { createRouteAiJudge } from '../../../src/app/canvas/route-ai-judge.ts';
import { runRouteNode } from '../../../src/app/canvas/route-node-run.ts';

void test('取消 route AI 判定：永不 resolve 的 stream 在 abort 后结算为 cancelled', async () => {
  const controller = new AbortController();
  let streamCalls = 0;
  let cancelCalls = 0;
  const judge = createRouteAiJudge({
    readConfig: () => ({ ...AI_CHAT_CONFIG_INITIAL, model: 'test-model' }),
    stream: () => {
      streamCalls += 1;
      // 模拟在途请求：不主动 onDone/onError，只能靠 abort 结束。
      return new Promise<void>(() => undefined);
    },
    cancel: () => {
      cancelCalls += 1;
    },
  });
  const notices: string[] = [];
  const flashes: string[] = [];
  let commands = 0;
  const running = runRouteNode('r', {
    isReadOnly: () => false,
    signal: controller.signal,
    readNode: () => ({
      id: 'r',
      type: 'route',
      label: '路由',
      text: '判断相关性',
      match: 'ai',
    }),
    collectInputs: () => ({ fragments: ['成本内容'], targetId: 'out' }),
    judgeByAi: judge,
    notice: (message) => notices.push(message),
    flash: (_id, kind) => flashes.push(kind),
    executeCommands: () => {
      commands += 1;
    },
  });

  const deadline = Date.now() + 1000;
  while (streamCalls === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(streamCalls, 1);

  controller.abort();
  const settled = await Promise.race([
    running,
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 500)),
  ]);
  assert.notEqual(settled, 'timeout');
  assert.deepEqual(settled, { kind: 'failed', reason: 'cancelled' });
  assert.equal(commands, 0);
  assert.equal(cancelCalls, 1);
  assert.deepEqual(notices, []);
  assert.deepEqual(flashes, []);
});