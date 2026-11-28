# M4：split 卡片块数预览 · 实施任务

对应规格：[spec.md](./spec.md)
状态图例：pending / in_progress / done

---

## 任务 1：共享纯函数 + runner 改造

- 状态：done
- 文件：
  - `src/app/canvas/split-preview.ts`（新增）
  - `src/app/canvas/split-node-run.ts`
- 内容：
  1. 新增 `buildSplitFullText`、`computeSplitChunks`、`computeSplitChunkCount`、`SplitPreview`、`splitPreviewLabel`、`splitPreviewSignature`、`SPLIT_PREVIEW_DEBOUNCE_MS`。
  2. runner 删除本地 `sections`，改用 `buildSplitFullText` + `computeSplitChunks`；读取顺序、失败提示、`SPLIT_MAX_TOTAL_CHARS` 判定、guard、命令批次不变。
- 验收：
  - 新测试断言 runner 生成的块数 === `computeSplitChunkCount`。
  - `pnpm run typecheck` 通过。

## 任务 2：预览投影控制器

- 状态：done
- 文件：
  - `src/app/canvas/use-split-previews.ts`（新增）
- 内容：
  1. `createSplitPreviewProjection`：debounce、结构签名跳过、逐 split 异步读全文、三态、过期结果丢弃。
  2. `startSplitPreviewProjection`：接 engine 文档变更、`useEmberStore.docs`、`useAiChatStore.config`，返回清理函数。
- 验收：
  - 三态、provider 变化、docPath 变化、签名跳过、过期结果测试通过。

## 任务 3：engine 瞬态存储与文档变更订阅

- 状态：done
- 文件：
  - `src/app/canvas/engine.ts`
- 内容：
  1. `splitPreviews` Map + `documentChangeListeners`。
  2. `setSplitPreviews` / `readSplitPreview`：只存瞬态、dirty split 节点并 scheduleFrame。
  3. `subscribeDocumentChanges`；`afterDocumentMutation`、`applyExternalDocument` 发通知；`dispose` 清理。
- 验收：
  - 不写文档、不入历史；`typecheck` 通过。

## 任务 4：卡片三态渲染

- 状态：done
- 文件：
  - `src/app/canvas/step-node-card.ts`
  - `src/app/canvas/node-layer.ts`
  - `src/app/canvas/node-class-names.ts`
  - `src/app/canvas/canvas.module.css`
  - `src/app/canvas/engine.ts`（装配 `readSplitPreview`）
- 内容：
  1. split 卡片新增预览行，文案来自 `splitPreviewLabel`。
  2. `data-empty='true'` 时隐藏。
  3. 样式复用现有令牌，不新增裸值。
- 验收：
  - node-layer 测试覆盖 `预计 N 块` / `块数待计算` / `素材过长` / 隐藏。

## 任务 5：CanvasView 接线 + 门禁

- 状态：done
- 文件：
  - `src/app/canvas/CanvasView.tsx`
  - `scripts/size-budget.json`（如需）
- 内容：
  1. 抽出 `docSource` 变量，engine 创建后 `startSplitPreviewProjection(engine, docSource)`。
  2. 清理函数并入 `session.unsubscribe`。
  3. 串行跑 `typecheck` / `lint` / `test` / `build`；行数超限时按 spec 第 9 节上调并记录理由。
- 验收：
  - 四项门禁全绿。
  - 回报改动文件、新增测试、门禁结果、预算调整与理由。