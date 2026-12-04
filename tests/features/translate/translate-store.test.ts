import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTranslateStore,
  type TranslateStoreDeps,
} from '../../../src/features/translate/translate-store.ts';
import type { AiChatRequest } from '../../../src/types/ipc.ts';

function config(model: string) {
  return {
    provider: 'openai-compatible-local' as const,
    baseUrl: 'http://127.0.0.1:11434/v1',
    allowInsecureHttp: true,
    model,
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface HarnessOptions {
  readonly stream: TranslateStoreDeps['stream'];
  readonly cancel?: TranslateStoreDeps['cancel'];
  readonly initialModel?: string;
}

function createHarness(options: HarnessOptions) {
  let model = options.initialModel ?? 'old-model';
  const configReads: string[] = [];
  const cancelCalls: string[] = [];
  const store = createTranslateStore({
    readConfig: () => {
      configReads.push(model);
      return config(model);
    },
    stream: options.stream,
    cancel: (requestId) => {
      cancelCalls.push(requestId);
      return options.cancel?.(requestId);
    },
    translateOnline: () => new Promise<string>(() => undefined),
  });
  return {
    store,
    configReads,
    cancelCalls,
    setModel(next: string) {
      model = next;
    },
    close() {
      store.getState().close();
    },
  };
}

void test('每次尝试执行时读取最新配置；第一次失败后等待 400ms 重试一次', async () => {
  const requests: AiChatRequest[] = [];
  const attempts: number[] = [];
  let failureHandler: ((code: string, message: string) => void) | null = null;
  let doneHandler: (() => void) | null = null;
  const harness = createHarness({
    stream: (request, handlers) => {
      requests.push(request);
      attempts.push(Date.now());
      if (requests.length === 1) {
        failureHandler = (code, message) => handlers.onError(code, message);
        queueMicrotask(() => failureHandler?.('E_AI_NETWORK', 'network failed'));
        return Promise.resolve();
      }
      handlers.onDelta('译文');
      doneHandler = handlers.onDone;
      queueMicrotask(() => doneHandler?.());
      return Promise.resolve();
    },
  });

  const failures: string[] = [];
  harness.store.getState().start({
    text: '你好',
    sourcePath: null,
    sourceLabel: 'x',
    onFailure: (failure) => failures.push(failure.message),
  });

  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  harness.setModel('new-model');
  await new Promise<void>((resolve) => setTimeout(resolve, 450));

  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map((request) => request.model), ['old-model', 'new-model']);
  assert.deepEqual(harness.configReads, ['old-model', 'new-model']);
  assert.ok(attempts[1]! - attempts[0]! >= 350, `重试间隔过短：${attempts[1]! - attempts[0]!}ms`);
  assert.equal(harness.store.getState().status, 'done');
  assert.equal(harness.store.getState().segments[0]?.text, '译文');
  assert.deepEqual(failures, []);
  harness.close();
});

void test('连续失败两次后停止，保留 resumeRun；resume 从失败段继续', async () => {
  let requests = 0;
  const harness = createHarness({
    stream: (_request, handlers) => {
      requests += 1;
      queueMicrotask(() => handlers.onError('E_AI_NETWORK', 'still failing'));
      return Promise.resolve();
    },
  });

  harness.store.getState().start({ text: '你好', sourcePath: null, sourceLabel: 'x' });
  await new Promise<void>((resolve) => setTimeout(resolve, 500));

  const failed = harness.store.getState();
  assert.equal(failed.status, 'error');
  assert.equal(typeof failed.resumeRun, 'function');
  assert.equal(requests, 2);

  harness.store.getState().resume();
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  assert.equal(requests, 3);
  harness.store.getState().cancel();
  harness.close();
});

void test('取消进行中的 AI 请求：调用 cancel(requestId)，状态为 cancelled，旧流不再写回', async () => {
  const first = deferred();
  const streamState: {
    handlers: Parameters<TranslateStoreDeps['stream']>[1] | null;
  } = { handlers: null };
  let requestId = '';
  const harness = createHarness({
    stream: (request, handlers) => {
      requestId = request.requestId;
      streamState.handlers = handlers;
      return first.promise;
    },
    cancel: () => Promise.resolve(),
  });

  harness.store.getState().start({ text: '你好', sourcePath: null, sourceLabel: 'x' });
  await Promise.resolve();
  assert.notEqual(harness.store.getState().requestId, null);
  harness.store.getState().cancel();

  assert.equal(harness.store.getState().status, 'cancelled');
  assert.equal(harness.store.getState().requestId, null);
  assert.deepEqual(harness.cancelCalls, [requestId]);

  streamState.handlers?.onDelta('迟到内容');
  streamState.handlers?.onDone();
  assert.equal(harness.store.getState().segments.length, 0);
  assert.equal(harness.store.getState().status, 'cancelled');
  harness.close();
});

void test('requestId 为 null 的段间取消只落 cancelled，不调用底层 cancel', async () => {
  let resolveStream!: () => void;
  const stream = new Promise<void>((resolve) => {
    resolveStream = resolve;
  });
  const harness = createHarness({
    stream: () => stream,
  });

  harness.store.getState().start({ text: '你好', sourcePath: null, sourceLabel: 'x' });
  await Promise.resolve();
  harness.store.setState({ requestId: null });
  harness.store.getState().cancel();
  assert.equal(harness.store.getState().status, 'cancelled');
  assert.deepEqual(harness.cancelCalls, []);
  resolveStream();
  harness.close();
});
