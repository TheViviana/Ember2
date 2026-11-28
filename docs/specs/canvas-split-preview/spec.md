# M4：split 卡片块数预览（阻塞收口）实施规格

状态：已审核并实施
关联任务卡：M4 split 卡片块数预览
前置：M1 重跑二次确认、M1.5 结构化确认信号（`existingBlockCount` 仅表示旧块数）

> 文档定位：本篇是 **M4 实现过程文档 / 实施规格**，不是产品语义主文档。
> 产品语义以 [split-merge-product-spec.md](../../split-merge-product-spec.md) 为主；本篇只记录 M4 的预览实现口径、缓存失效与边界，冲突时以产品 spec 为准。

---

## 1. 目标与非目标

### 目标

1. split 卡片在**运行前**显示本次切分将产生的块数，三态：
   - `预计 N 块`（可精确计算）
   - `块数待计算`（读取失败 / 尚无素材 / 无法计算）
   - `素材过长`（`fullText.length > SPLIT_MAX_TOTAL_CHARS`）
2. 预览与 runner 使用**同一套全文拼接与切分口径**，块数恒等于执行时的 `chunks.length`。
3. 预览只做只读投影，engine 只存瞬态结果，不写节点、不新增 schema 字段。
4. 缓存按失效源重新计算：文档保存/外部变更、上游 `docPath` 变化、split 配置变化、连线变化、provider/模型变化。

### 非目标

- 不复用确认信号的 `existingBlockCount`（那是旧子块数）。
- 不复用 runner 运行时 `chunks`（预览在运行前，runner 结果在运行后）。
- 不新增阈值；超限判定复用 `SPLIT_MAX_TOTAL_CHARS`。
- 不新增 schema 字段、不改格式层、不改 runner 判定与命令批次。
- 不显示「约 N 块」或任何近似值。

---

## 2. 已锁定决策

| 决策 | 结论 |
| --- | --- |
| 块数口径 | 新切分块数 = `splitTextByBudget(fullText, clampChunkChars(chunkChars, provider)).length` |
| 共享函数位置 | 新增 `src/app/canvas/split-preview.ts`（纯函数，零 React / 零 IPC） |
| runner 改造 | 仅把「拼接全文 + clamp + 切分」替换为共享函数；读取顺序、失败提示、命令批次、guard 判定全部不变 |
| 预览计算 | 独立异步投影；不接触 runner 实例与运行时状态 |
| 瞬态存储 | engine 内存 `Map<nodeId, SplitPreview>`；`setSplitPreviews` / `readSplitPreview` |
| 卡片三态 | `count` / `pending` / `too-long`；无预览（`null`）时隐藏该行 |
| 空素材 | `chunks.length === 0` → `预计 0 块`（与执行口径一致，不猜测） |
| 读取失败 | 任一文档读取抛错 → 该 split 为 `pending`（块数待计算） |
| debounce | 300ms，合并同一轮多次失效通知 |
| 缓存粒度 | 每轮按 split 结构签名决定是否跳过；文档正文变化强制重算 |

---

## 3. 数据流

```
CanvasView（engine 创建后）
  └── startSplitPreviewProjection(engine, docSource)
        ├── createSplitPreviewProjection(deps)          纯控制器（可 fake 测试）
        │     ├── getDocument / readLiveText / readSnapshot / getProvider / publish
        │     ├── debounce 300ms
        │     ├── 结构签名比较（跳过无关键变化）
        │     └── 逐 split 异步读全文 → 三态 → publish(Map)
        ├── engine.subscribeDocumentChanges(...)        配置/docPath/连线变化
        ├── useEmberStore.subscribe(docs 引用变化)       文档保存 / 外部变更
        └── useAiChatStore.subscribe(provider/model)     clampChunkChars 变化
              └── engine.setSplitPreviews(map)          瞬态，不写节点
                    └── node-layer → step-node-card 三态文案
```

预览只读：不调用 `executeCommands`、不修改文档、不进入历史。

---

## 4. 共享纯函数（`src/app/canvas/split-preview.ts`，新增）

```ts
export interface SplitSourceDoc {
  readonly nodeId: string;
  readonly docPath: string;
  readonly label: string;
}

export function buildSplitFullText(
  docs: readonly SplitSourceDoc[],
  contents: readonly (string | null)[],
): string;
// 与当前 runner 完全一致：
// docs.map((doc, i) => `【文章 ${i + 1}：${doc.label}】 ${contents[i] ?? ''}`).join('\n\n')

export function computeSplitChunks(
  fullText: string,
  chunkChars: number | undefined,
  provider: AiProvider,
): readonly TextChunk[];
// splitTextByBudget(fullText, clampChunkChars(chunkChars, provider))

export function computeSplitChunkCount(
  fullText: string,
  chunkChars: number | undefined,
  provider: AiProvider,
): number;
// computeSplitChunks(...).length

export type SplitPreview =
  | { readonly kind: 'count'; readonly count: number }
  | { readonly kind: 'pending' }
  | { readonly kind: 'too-long' };

export function splitPreviewLabel(preview: SplitPreview | null | undefined): string;
// count → `预计 ${count} 块`
// pending → '块数待计算'
// too-long → '素材过长'
// null/undefined → ''

export const SPLIT_PREVIEW_DEBOUNCE_MS = 300;

export function splitPreviewSignature(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  provider: AiProvider,
): string;
// 遍历 type === 'split' 节点，复用 collectSplitConfig；
// 签名 = provider + 每个 split 的 (id, chunkChars ?? 'auto', docs 的 nodeId/docPath/label，按连线顺序)。
// 仅结构相关字段，不含节点坐标/尺寸；正文变化不在签名内（由 docs 变更强制重算）。
```

### runner 改造（`src/app/canvas/split-node-run.ts`）

- 删除本地 `sections` 数组与 `sections.join('\n\n')`。
- 读取循环只收集 `contents: (string | null)[]`（live 优先、snapshot 兜底、失败提示不变）。
- `const fullText = buildSplitFullText(config.docs, contents);`
- `const chunks = computeSplitChunks(fullText, config.chunkChars, deps.aiConfig.provider);`
- 其余顺序、`SPLIT_MAX_TOTAL_CHARS` 判定、空内容判定、确认 guard、命令批次保持不变。

---

## 5. 预览投影控制器（`src/app/canvas/use-split-previews.ts`，新增）

```ts
export interface SplitPreviewDeps {
  readonly getDocument: () => {
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
  };
  readonly readLiveText: (path: string) => string | null;
  readonly readSnapshot: (path: string) => Promise<{ readonly text: string }>;
  readonly getProvider: () => AiProvider;
  readonly publish: (previews: ReadonlyMap<string, SplitPreview>) => void;
  readonly debounceMs?: number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export interface SplitPreviewProjection {
  refresh(options?: { readonly force?: boolean }): Promise<void>;
  dispose(): void;
}

export function createSplitPreviewProjection(
  deps: SplitPreviewDeps,
): SplitPreviewProjection;

/** app 层装配：接 engine 文档变更、ember docs、AI 配置，返回清理函数。 */
export function startSplitPreviewProjection(
  engine: CanvasEngine,
  source: { readonly readLiveText: (path: string) => string | null;
            readonly readSnapshot: (path: string) => Promise<{ readonly text: string }> },
): () => void;
```

行为：

1. `refresh()` 启动/复用 debounce 计时器；计时器到点才计算。
2. 计算前取 `splitPreviewSignature`；非 `force` 且与上次签名相同 → 跳过，不读取正文。
3. 枚举所有 `type === 'split'` 节点，`collectSplitConfig` 得到 `docs/chunkChars`：
   - `docs.length === 0` → `pending`。
   - 逐文档 `readLiveText(path)`，`null` 时 `await readSnapshot(path)`；任一抛错 → `pending`。
   - `fullText = buildSplitFullText(...)`。
   - `fullText.length > SPLIT_MAX_TOTAL_CHARS` → `too-long`（复用常量，不新增阈值）。
   - 否则 `count = computeSplitChunkCount(fullText, chunkChars, provider)`。
4. 用代数计数丢弃过期异步结果；只发布最后一次计算。
5. `dispose()` 清计时器、代数自增、后续结果不再发布。
6. `debounceMs <= 0` 时同步启动计算（仅测试用），返回的 Promise 在发布后 resolve。

### 缓存失效矩阵

| 失效源 | 触发点 | 方式 |
| --- | --- | --- |
| 文档保存 / 外部变更 | `useEmberStore` 的 `docs` 引用变化 | `refresh({ force: true })` |
| 上游 `docPath` 变化 | engine 文档变更（updateNode/命令） | engine 文档变更订阅 → 签名变化 |
| split 配置变化 | `mode`/`chunkChars` 更新命令 | engine 文档变更订阅 → 签名变化 |
| 连线变化 | addEdge/removeNode 等命令、外部文档替换 | engine 文档变更订阅 → 签名变化 |
| provider 变化 | `useAiChatStore.config.provider` | `refresh({ force: true })`（签名也含 provider） |
| 模型变化 | `useAiChatStore.config.model` | `refresh({ force: true })`（保守重算） |

---

## 6. engine 瞬态接口（`src/app/canvas/engine.ts`）

新增私有字段：

```ts
private splitPreviews: ReadonlyMap<string, SplitPreview> = new Map();
private readonly documentChangeListeners = new Set<() => void>();
```

新增公开方法：

```ts
/** 瞬态预览结果；不写文档、不入历史。 */
setSplitPreviews(previews: ReadonlyMap<string, SplitPreview>): void;
// 保存引用；mounted 时把 key 并入 dirtyNodeIds 并 scheduleFrame。

readSplitPreview(id: string): SplitPreview | null;
// this.splitPreviews.get(id) ?? null

/** 文档真值变化通知（命令提交、撤销/重做、外部替换）；只用于投影失效。 */
subscribeDocumentChanges(listener: () => void): () => void;
```

调用点：

- `afterDocumentMutation()`：`syncViewsFromDocument()` 后 `notifyDocumentChanges()`。
- `applyExternalDocument()`：视图重建后 `notifyDocumentChanges()`。
- `dispose()`：清空 `documentChangeListeners` 与 `splitPreviews`（防泄漏）。

不新增 schema 字段，不写 store，不触发保存。

---

## 7. 卡片渲染（`step-node-card.ts` + `node-layer.ts` + CSS）

- `StepNodeCardClassNames` 新增 `readonly preview: string`。
- `StepNodeCardView` 新增 `readonly splitPreview?: SplitPreview | null`。
- split 卡片 body 在 mode/chunk chip 后新增一行预览元素：
  - `splitPreviewLabel(...)` 输出文案；
  - 空串时设置 `dataset.empty = 'true'`（CSS 隐藏）。
- `node-layer.ts`：
  - `NodeLayerOptions` 新增 `readonly readSplitPreview?: (id: string) => SplitPreview | null`。
  - `renderStepCard` 的 split 分支传入 `splitPreview: options.readSplitPreview?.(node.id) ?? null`。
  - 缺省 class names 增加 `preview: 'step-preview'`。
- `node-class-names.ts`：`step` 映射增加 `preview: classOf('stepPreview')`。
- `canvas.module.css`：新增 `.stepPreview`，沿用 `--font-mono`、`--text-2xs`、`--ember-text-muted`，行高紧凑；`.stepPreview[data-empty='true'] { display: none; }`。不新增裸色值/裸间距。
- engine 装配 `readSplitPreview: (id) => this.readSplitPreview(id)`。

---

## 8. 测试

### 8.1 共享函数与 runner 口径一致

`tests/app/canvas/split-preview.test.ts`（新增）

- `buildSplitFullText` 输出与旧 runner 格式逐字一致（多文档、含空内容）。
- `computeSplitChunkCount` 等于 `splitTextByBudget(fullText, clampChunkChars(...)).length`。
- 用 fake `SplitRunDeps` 跑 `createSplitNodeRunner.start`：
  - 文档两条、`chunkChars = 500`；
  - 断言 `addNode` 命令数 === `computeSplitChunkCount(fullText, 500, provider)`；
  - 断言成功通知 `已切分为 N 块` 的 N 与共享函数一致。

### 8.2 控制器三态与失效

`tests/app/canvas/split-preview-projection.test.ts`（新增）

- 正常：live text → `count`。
- 读取失败：`readSnapshot` reject 且无 live → `pending`。
- 超限：`fullText.length > SPLIT_MAX_TOTAL_CHARS` → `too-long`（不调用切分）。
- 空 split（无 docs）→ `pending`。
- provider 变化：`chunkChars === undefined`，同一文本在 local（8000）与 public（60000）下 count 不同；切换 provider 后 `refresh({ force: true })` 发布新 count。
- 上游 docPath 变化：修改文档节点 `docPath` 后 `refresh()`，签名变化 → 新 count。
- 结构无变化（仅节点坐标变化）→ 跳过，不重复读取正文。
- 过期结果：旧一轮读取晚于新一轮完成时不得覆盖新结果。

### 8.3 卡片三态渲染

扩展 `tests/app/canvas/node-layer.test.ts`（复用 fakeElement）：

- split 节点 + `readSplitPreview` 返回 `{ kind: 'count', count: 3 }` → 卡片内出现 `预计 3 块`。
- 返回 `{ kind: 'pending' }` → 出现 `块数待计算`。
- 返回 `{ kind: 'too-long' }` → 出现 `素材过长`。
- 返回 `null` → 预览行隐藏（`data-empty='true'`）。

---

## 9. 门禁与行数预算

执行顺序（串行，避免并发瞬时错误）：

```bash
pnpm run typecheck
pnpm run lint
pnpm run test
pnpm run build
```

行数预算（`scripts/size-budget.json`）：

| 文件 | 当前 | 预计 | 理由 |
| --- | --- | --- | --- |
| `src/app/canvas/engine.ts` | 2048 | +约 25 | 瞬态预览 Map + 文档变更订阅 + 2 个公开方法 |
| `src/app/canvas/CanvasView.tsx` | 1858 | +约 6 | 抽出 `docSource` 变量并启动/清理预览投影 |
| `src/app/canvas/node-layer.ts` | 1468 | +约 8 | `readSplitPreview` 选项与 split 分支传参 |

新增文件 `split-preview.ts`、`use-split-previews.ts` 不在棘轮清单内，按普通文件审查。

---

## 10. 风险与约束

- 预览读取大文档是额外 I/O：debounce + 结构签名跳过；正文未变化时不重复读取。
- 预览与执行之间文档可能变化：预览是运行前投影，执行时 runner 重新读取，口径一致但结果以执行时为准。
- engine 文档变更通知只用于失效，不改变任何执行/持久化路径。
- 不触碰 `split-rerun-confirm` 契约与 `existingBlockCount`。

---

## 11. 已知边界与 Backlog（不阻塞 M4）

- **外部磁盘编辑不经过 `docs`**：用其他编辑器修改 `.md` 时，预览走只读快照口径，直到应用收到保存/外部变更事件或重新打开文档后才更新。这是可接受边界，不在 M4 优化。
- **`docs` 变化会强制重算所有 split**：当前任何文档编辑（即使未被 split 引用）都会 `force` 重算全部 split；未打开文档的快照读取也会重复发生。单 split 无感；**触发条件：画布上 split 节点数量明显增长（如 10+）后观察性能**，届时再按 split 引用集合或正文哈希做更细失效，不在本轮优化。
- **浏览器级 E2E**：预览与运行态卡片的真实交互未做浏览器级 E2E，留 backlog。
- **预览 N 与运行时 N 不承诺强一致**：预览算完后、点运行前若上游正文被外部改动（live 编辑或磁盘），运行时会以实际切分为准，可能出现「预览 13、运行中 3/15」。两者共用 `computeSplitChunks`，正常运行下一致；出现窗口时以运行时为准，不在本轮做版本校验。
- **运行结束后仍显示「预计 N 块」**：语义为「如果重跑会生成 N 块」。新增「已生成 N 块」需要额外状态，暂不引入；若用户反馈措辞困惑再评估。
- **engine 瞬态存储抽取（已完成）**：`splitPreviews` + `stepProgress` + `failedBlocks` 已抽到 `canvas-transient-store`；失败块标记在文档同步时按现存 nodeId 裁剪，手动删除后不再残留至 dispose。
- **split 模式运行态指示（已解决）**：`runStepNode` 在启动 runner 时即写 `runningAi`（占位 requestId 为 `split`/`merge`），卡片头部圆钮在运行中切为停止图标；split 模式无逐块流事件，因此只显示停止钮、不显示 k/N，refine 仍显示 k/N。