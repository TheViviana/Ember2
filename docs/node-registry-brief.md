# 节点注册表架构 · Design Brief（D4）

- 状态：待确认（shape 产物，不含实现代码）
- 日期：2026-12-01
- 触发依据：`Ember2 术后复查报告` §6 —— 新增可运行节点触点已达 **16 个生产文件**，ADR 0003 决策三的「单次改动 ≥6 文件且跨层」门槛已被 `fetch` 满足。

## 1. 任务与受众

把「新增一个节点类型」从跨 16 个文件的散点修改，收敛为改 **2–3 个核心文件**。

受众是维护本仓库的工程师（首先是你自己）：在已经理解画布执行模型的前提下，加节点时不必再逐文件搜索 `node.kind ===`、近似 `createAdd*` 工厂和拉线 `choose*` 回调。

## 2. 成果与验收（Definition of Done）

- 新增一个「纯静态表格类」节点：只改 `纯规格表` + `运行时适配表` 两个文件。
- 新增一个「带新持久字段 + 可运行」节点：再加 `types.ts` / `document.ts` 的 schema 一处，即 3 个文件。
- `node-type-coverage` 从声明 5 个触点升级为声明「注册表已覆盖的全部触点」，并用 `Record<CanvasNodeType, …>` 让类型系统在漏注册时直接报错。
- 迁移完成后，`fetch` 在所有散点文件中的分支被删除，触点计数从 16 降到 ≤3（仅算生产文件）。
- `pnpm check` 全绿。

## 3. 选定方向

**分层双表 + 绞杀者式逐类型迁移。**

- **纯规格（packages/canvas-format）**：类型白名单、默认 label、盒尺寸、菜单分组、纯工厂 `createInput`。禁止 React / DOM。
- **运行时适配（src/app/canvas）**：卡片渲染、class 名、运行分派、拉线选择、菜单项。允许 React / DOM。
- 迁移不一次性重写：先 `fetch`，再 `ai / split / merge / route`，最后 `text / prompt / document / media / group`；每迁一个类型即删旧分支 + 补断言。

## 4. 注册表形态（草案）

纯规格（`packages/canvas-format/src/node-registry.ts`）：

```ts
export interface CanvasNodeSpec {
  readonly type: CanvasNodeType;
  readonly label: string;            // 新建默认标题
  readonly width: number;            // 世界单位
  readonly height: number;
  readonly menuGroup: 'basic' | 'ai' | 'flow';
  /** 纯函数：由落点与类型专属参数构造 CanvasNodeInput。 */
  readonly createInput: (point: Point, extra?: NodeCreateExtra) => CanvasNodeInput;
}
export const NODE_SPECS: Readonly<Record<CanvasNodeType, CanvasNodeSpec>> = { /* … */ };
```

运行时适配（`src/app/canvas/node-registry.ts`）：

```ts
export interface CanvasNodeAdapter {
  readonly type: CanvasNodeType;
  readonly classNames: keyof CanvasNodeClassNames;
  readonly renderCard?: (ctx: NodeCardContext) => void;
  readonly run?: (id: string, handlers: NodeRunHandlers) => boolean;
  readonly connectionChoice?: (point: Point) => CanvasNodeInput;
  readonly menuItems?: readonly NodeMenuItem[];
}
export const NODE_ADAPTERS: Readonly<Record<CanvasNodeType, CanvasNodeAdapter>> = { /* … */ };
```

`node-types.ts` 的 `CANVAS_NODE_TYPES` 改为从 `NODE_SPECS` 的键派生，消除白名单与表双写。

## 5. 消费点收编映射（16 → 3）

| 层 | 文件 | 迁移后职责 |
| --- | --- | --- |
| 纯规格 | `packages/canvas-format/src/node-registry.ts` | 唯一新增点：类型 + 默认值 + 纯工厂 |
| 运行时 | `src/app/canvas/node-registry.ts` | 唯一新增点：渲染 / 运行 / 菜单 / class 适配 |
| schema（条件） | `types.ts` + `document.ts` | 仅当新增持久字段时修改 |
| 派生 | `node-types.ts` | 从 `NODE_SPECS` 派生白名单 |
| 投影 | `node-layout.ts` | 通用投影读 `spec.width/height`；专属字段仍按类型读 |
| 渲染 | `node-layer.ts` | 按 `adapter.renderCard` 分派，删除 `node.kind ===` 散点 |
| 工厂 | `canvas-interactions.ts` | 收敛为 `spec.createInput` 的薄封装 |
| 菜单 | `CanvasMenus.tsx` | 消费声明式 `menuItems`，不再逐类型写 JSX 分叉 |
| 拉线 | `use-connection-node-choice.ts` | 由 `adapter.connectionChoice` 生成通用 `choose` |
| class | `node-class-names.ts` | 按 `adapter.classNames` 取值 |
| 接线 | `CanvasView.tsx` / `use-canvas-session.ts` | 遍历注册表注入回调，删除逐类型 wiring |
| 运行 | `node-run-dispatch.ts` / `use-canvas-ai-runs.ts` | 统一走 `adapter.run` |
| 引擎 | `engine.ts` | 不再持有节点类型分支 |

## 6. 范围与边界

- v1 覆盖四个生命周期面：**静态描述、创建与接线、渲染与样式、运行管线**。
- 不动：节点业务语义（AI 调用、split/merge 算法、fetch 网络管线）、持久化格式、看板层。
- 非目标：不追求「零 schema 改动」。新增持久字段必然要改 `types.ts` / `document.ts`，这是被接受的第 3 个文件。
- 非目标：不做可视化配置 UI；注册表是代码契约，不是运行时插件系统。

## 7. 迁移序列

1. 建两张表与穷尽性断言（此时无消费者，测试红转绿）。
2. 迁 `fetch`：spec + adapter，删 `node-layer` / `node-run-dispatch` / `use-connection-node-choice` / `CanvasMenus` / `CanvasView` / `use-canvas-session` / `node-class-names` 中的 fetch 分支。
3. 迁 `ai / split / merge / route`，每次一个类型一个 commit。
4. 迁 `text / prompt / document / media / group`，处理 `type → kind` 多态。
5. 收尾：`node-types.ts` 改派生；`node-type-coverage` 改声明注册表触点；更新 ADR 0003 决策三的触点计数。

## 8. 风险与待拍板

- **type 与 kind 不是一一对应**：`node-layer` 目前按 `node.kind` 分派（`document` 可投影为 `doc/image/audio/video`，`text` 可投影为 `text/prompt/split/merge`）。适配表以 `type` 为键，渲染内层仍可按 `kind` 二分；需在实现前确认 `kind` 的归属层（建议留在投影层）。
- **`createInput` 的专属参数**：`document` 需要 `docPath`、`media` 需要 `kind+path`。用判别式 `NodeCreateExtra` 联合类型表达，避免 `any`。
- **两套运行入口**：`node-run-dispatch` 与 `use-canvas-ai-runs` 目前并存，需先确认是否合并为单一 `adapter.run`，否则注册表会分叉。
- **菜单 JSX 纯度**：菜单项若含图标/条件，纯规格放不下；建议纯规格只给 `menuGroup + label`，JSX 细节留在运行时适配。

## 9. 验证与门禁

- `Record<CanvasNodeType, CanvasNodeSpec>` / `Record<CanvasNodeType, CanvasNodeAdapter>` 提供编译期穷尽性。
- `tests/app/canvas/node-type-coverage.test.ts` 的 `TOUCHPOINTS` 扩展为注册表实际统一的触点，并断言每个类型的 spec 与 adapter 都存在。
- 每步迁移后跑 `pnpm check`；`fetch` 迁移作为第一个可回退检查点。