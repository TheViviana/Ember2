/**
 * 2026-11-23：右键/拉线菜单「创建新文章」——在库根建空文章并挂到画布节点。
 *
 * H11：不再读 CanvasView/CanvasMenus 源码做正则匹配，直接调用纯函数断言
 * 重名编号、失败分支与 addNode/addEdge 命令序列。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import { test } from 'node:test';
import type { CanvasCommand } from '#canvas-format';
import type { CreateDocResult } from '../../../src/core/core.ts';

// app 生产模块沿用 Vite 的无扩展名导入；仅为本测试进程补齐 Node 原生 .ts 解析。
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

const { useDocSessionStore } = await import('../../../src/app/stores/doc-session-store.ts');
const {
  createConnectNewNodeCommands,
  createAddDocumentNodeCommand,
  createConnectionNodePorts,
  documentTitleFromPath,
} = await import('../../../src/app/canvas/canvas-interactions.ts');
const { clampMenuPoint } = await import('../../../src/app/canvas/menu-position.ts');
const { createDocumentNode, createUniqueArticle } = await import(
  '../../../src/app/canvas/use-create-empty-article.ts'
);

async function withCreateDoc(
  impl: (rel: string) => Promise<CreateDocResult>,
  run: () => Promise<void>,
): Promise<void> {
  const original = useDocSessionStore.getState().createDoc;
  useDocSessionStore.setState({ createDoc: impl });
  try {
    await run();
  } finally {
    useDocSessionStore.setState({ createDoc: original });
  }
}

void test('空文章重名时按 -2.md 递增，返回实际落盘路径', async () => {
  const candidates: string[] = [];
  await withCreateDoc(
    (rel) => {
      candidates.push(rel);
      return Promise.resolve(
        rel === '未命名文章.md'
          ? { ok: false as const, reason: 'EXISTS' as const, message: 'exists' }
          : { ok: true as const, rel },
      );
    },
    async () => {
      const rel = await createUniqueArticle('未命名文章');
      assert.equal(rel, '未命名文章-2.md');
    },
  );
  assert.deepEqual(candidates, ['未命名文章.md', '未命名文章-2.md']);
});

void test('非 EXISTS 失败返回 null 且不抛错', async () => {
  await withCreateDoc(
    () => Promise.resolve({ ok: false as const, reason: 'IO' as const, message: 'disk unavailable' }),
    async () => {
      assert.equal(await createUniqueArticle('未命名文章'), null);
    },
  );
});

void test('连续重名超过 20 次后放弃，返回 null', async () => {
  let attempts = 0;
  await withCreateDoc(
    () => {
      attempts += 1;
      return Promise.resolve({ ok: false as const, reason: 'EXISTS' as const, message: 'exists' });
    },
    async () => {
      assert.equal(await createUniqueArticle('未命名文章'), null);
    },
  );
  assert.equal(attempts, 20);
});

void test('右键创建只产出 addNode，不产生连线', () => {
  const [command] = [createAddDocumentNodeCommand(12, 34, 'notes/a.md')];
  assert.equal(command?.kind, 'addNode');
  if (command?.kind !== 'addNode') assert.fail('应为 addNode');
  assert.equal(command.node.type, 'document');
  assert.equal(command.node.docPath, 'notes/a.md');
  assert.equal(command.node.label, 'a.md');
});

void test('拉线创建产出 addNode + addEdge，边指向新节点 in 端口', () => {
  const node = createDocumentNode(100, 200, 'b.md', true);
  const commands = createConnectNewNodeCommands(node, { nodeId: 'src', portId: 'out' });
  assert.equal(commands.length, 2);

  const add = commands[0];
  assert.equal(add?.kind, 'addNode');
  if (add?.kind !== 'addNode') assert.fail('第一条应为 addNode');
  assert.equal(add.node.id, node.id);
  assert.deepEqual(add.node.ports, createConnectionNodePorts());

  const edge = commands[1];
  assert.equal(edge?.kind, 'addEdge');
  if (edge?.kind !== 'addEdge') assert.fail('第二条应为 addEdge');
  assert.deepEqual(edge.edge.from, { nodeId: 'src', portId: 'out' });
  assert.deepEqual(edge.edge.to, { nodeId: node.id, portId: 'in' });
});

void test('反向拉线时边从新节点 out 端口连回源端口', () => {
  const node = createDocumentNode(0, 0, 'b.md', true);
  const commands = createConnectNewNodeCommands(
    node,
    { nodeId: 'target', portId: 'in' },
    true,
  );
  const edge: CanvasCommand | undefined = commands[1];
  assert.equal(edge?.kind, 'addEdge');
  if (edge?.kind !== 'addEdge') assert.fail('第二条应为 addEdge');
  assert.deepEqual(edge.edge.from, { nodeId: node.id, portId: 'out' });
  assert.deepEqual(edge.edge.to, { nodeId: 'target', portId: 'in' });
});

void test('菜单靠近边缘时向内收，避免跑出可视区', () => {
  assert.deepEqual(clampMenuPoint({ x: 1000, y: 700 }, 800, 600, 240, 360), {
    x: 560,
    y: 240,
  });
  assert.deepEqual(clampMenuPoint({ x: -20, y: -30 }, 800, 600), { x: 8, y: 8 });
});

void test('文档节点标题取路径最后一段', () => {
  assert.equal(documentTitleFromPath('notes/daily/a.md'), 'a.md');
  assert.equal(documentTitleFromPath('a.md'), 'a.md');
});