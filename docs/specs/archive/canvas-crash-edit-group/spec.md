# 画布三问题修复（闪退 / 文本原位编辑 / 分组框拖动删除）

## 状态

待用户确认后执行。

## 目标

修复用户报告的 3 个画布问题：

1. **FR-1 知识库拖拽到主界面画布导致软件闪退**：拖拽只允许一条事件链（HTML5 DnD），不得与 Tauri 系统拖拽并发。
2. **FR-2 文本节点原位编辑永远无外框，且节点内滚轮只滚内容**：
   - 编辑态下文本节点不得出现边框、描边、投影、选中环、橙色环境光斑、端口圆点；
   - 鼠标位于文本节点内容区（展示态或编辑态）时，滚轮滚动节点内容，不缩放画布。
3. **FR-3 分组框可整体拖动且可单独删除**：
   - 拖动分组框时，框内节点一起移动；单独拖动框内节点不移动分组框；
   - 分组框可单独选中并通过删除键/右键删除，不级联删除框内节点。

## 非目标

- 不新增节点 schema、不改画布文件格式；
- 不新增用户功能，不切版本、不打 tag、不触发 Release（遵循 `.trae/rules/release.md`）；
- 不改 Rust 侧逻辑。

## 现状证据（已确认）

### FR-1

- `src/app/panels/KnowledgeLibraryBody.tsx` 的 `handleCardDragStart` 已移除 `startFileDrag(...)`，只写 `LIBRARY_DRAG_MIME`；桌面拖出改由独立手柄触发。
- 仍需回归验证：拖入画布不闪退，拖到桌面手柄仍可用。

### FR-2

- `src/app/canvas/use-canvas-editing.ts#L89-L95` 已在编辑状态变化时调用 `engine.setEditingNode(...)`（提示词编辑除外）。
- `src/app/canvas/node-layer.ts#L637-L650` 的 `applyFlags` 会写入 `data-editing="true"`。
- `src/app/canvas/canvas.module.css#L218-L227` 已对 `.node[data-editing='true']` 关闭 border/outline/box-shadow。
- **剩余可见外框来源**：
  1. `canvas.module.css#L89-L102` 的 `.ambientGlow`（橙色径向光斑）在编辑时仍显示；
  2. `node-layer.ts#L332-L348` 的 `updateGlow()` 只按 `selected` 判断，未考虑 `editing`，且 `setEditingNode` 未调用它；
  3. 编辑态节点自身仍保留 `background`（`.node` 默认 `--ember-node-bg`）与 `::before/::after` 端口圆点，视觉上仍像有外框。
- 滚轮链路已具备：
  - `CanvasMenus.tsx` 文本 textarea 带 `data-node-scroll="true"`；
  - `node-layer.ts` 文本展示内容 `content.dataset.nodeScroll='true'`；
  - `engine.onWheel` 命中 `[data-node-scroll]` 时直接返回、不缩放画布；
  - `canvas.module.css` 文本内容区已 `overflow-y:auto; overscroll-behavior:contain`。

### FR-3

- `src/app/canvas/interaction.ts` 已新增 `expandGroupDragOrigins(allNodes, selectedIds)`，并在 pointerDown 生成拖拽 origins 时使用：选中的 group 按中心点包含关系把框内节点加入移动集合。
- 分组框复用 `group` 节点类型；`canvas.module.css#L140-L160` 已设置透明虚线、`z-index: var(--z-base)` 置底。
- 删除沿用 `createRemoveNodeCommands([groupId])`，仅删 group 自身。
- 交互层测试已覆盖“拖动分组框时框内节点一起移动，框外节点保持不动”。

## 方案（决策完成）

### 1. 文本编辑态彻底去框（FR-2）

**`src/app/canvas/node-layer.ts`**

- `updateGlow()` 增加编辑态短路：当 `editing !== null` 时，把 `glow.style.opacity` 置 `0`、`glowShown = false` 并返回，不显示环境光斑。
- `setEditingNode(id)` 在更新完节点 flags 后调用 `updateGlow()`，确保进入/退出编辑时立即同步光斑。

**`src/app/canvas/canvas.module.css`**

- 扩展既有 `.node[data-editing='true']` 规则：增加 `background: transparent;`（含 `.selected` 组合），并保留 `border-color: transparent; outline: none; box-shadow: none; animation: none;`。
- 新增编辑态伪元素隐藏：
  ```css
  .node[data-editing='true']::before,
  .node[data-editing='true']::after {
    opacity: 0;
  }
  ```
- `.editTextarea` / `.editTextarea.editNodeText` 保持现有无框约束（`border:0; border-radius:0; background:transparent; box-shadow:none; outline:none`），不做回退。

**不改**：`use-canvas-editing.ts` 的提示词排除逻辑（本轮用户只要求文本节点；提示词编辑沿用既有行为）。

### 2. 节点内滚轮（FR-2）

保持现有 `data-node-scroll` 链路；仅补充 CSS 契约测试，确保：

- `.nodeCardContent[data-simple-kind='text']` 具备 `overflow-y: auto` 与 `overscroll-behavior: contain`；
- `.editTextarea.editNodeText` 具备 `overflow-y: auto` 与 `overscroll-behavior: contain`。

若本地 UI 自查发现展示态仍无法滚动，则仅在 `canvas.module.css` 修正文本节点内容区盒模型（不触碰 engine 滚轮分发逻辑）。

### 3. 分组框拖动与删除（FR-3）

- 保留 `interaction.ts` 的 `expandGroupDragOrigins` 方案；仅做回归与 UI 验证，不再改交互模型。
- 删除路径复用现有删除命令：分组框被选中时删除只移除 group 节点，不删除其内部节点。
- 若 UI 自查发现分组框因置底而无法点选，则只调整分组框命中优先级/空白区域命中（纯交互层或 CSS `pointer-events`），不改变 z-index 视觉层级。

### 4. 知识库拖拽（FR-1）

- 保留 `KnowledgeLibraryBody.tsx` 当前实现（HTML5 dragstart 不调用系统拖拽）。
- 回归验证：库内卡片拖入画布创建节点/文档不闪退；卡片左上角拖出手柄仍能把文件拖到桌面。

## 验收标准

1. 从知识库把文档/画布/媒体卡片拖入画布：应用不退出、节点正常创建。
2. 双击文本节点进入原位编辑：
   - 节点无边框、无描边、无投影、无橙色光斑、无端口圆点；
   - 输入与选中文本正常；
   - 退出编辑后节点恢复原卡片外观。
3. 鼠标在文本节点内容区内滚动：内容滚动，画布缩放比例不变；在节点外滚动仍缩放画布。
4. 新建分组框后拖动分组框：框内节点同步位移，框外节点不动；单独拖动框内节点时分组框不动。
5. 选中分组框按删除键/右键删除：仅分组框消失，框内节点保留。
6. `pnpm typecheck && pnpm lint && pnpm gate && pnpm test` 通过；`pnpm check` 通过。

## 验证步骤

1. `pnpm typecheck`
2. `pnpm lint`
3. `pnpm gate`
4. `pnpm test`
5. `pnpm check`
6. `pnpm tauri dev` 本地 UI 自查（覆盖验收 1–5）
7. 恢复临时移动的画布文件：把 `/tmp/Zero.canvas.moved.json` 放回 `.workbench/canvas/`，确认库内画布完整。

## 风险与回滚

- 编辑态 `background: transparent` 会让节点在编辑时融入画布背景；退出编辑即恢复，符合“原位编辑无外框”的要求。
- 环境光斑只影响选中单节点的装饰层，编辑态隐藏不影响其他状态。
- 分组框逻辑已限定在纯交互层，可单独回滚 `interaction.ts`。