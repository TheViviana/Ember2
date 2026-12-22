# 任务清单：画布三问题修复

- [x] T1 文本编辑态隐藏环境光斑（FR-2）
  - `src/app/canvas/node-layer.ts`
    - `updateGlow()`：`editing !== null` 时 `glow.style.opacity='0'; glowShown=false; return`
    - `setEditingNode(id)`：应用 flags 后调用 `updateGlow()`
  - 验证：单测或本地 UI 确认编辑时无橙色光斑

- [x] T2 文本编辑态彻底去框（FR-2）
  - `src/app/canvas/canvas.module.css`
    - `.node[data-editing='true']` / `.node[data-editing='true'].selected` 增加 `background: transparent`
    - 新增 `.node[data-editing='true']::before/::after { opacity: 0 }`
  - `tests/app/canvas/edit-overlay-css.test.ts`
    - 断言编辑态背景透明、伪元素透明、textarea 无框且可滚动

- [x] T3 节点内滚轮回归（FR-2）
  - 确认 `data-node-scroll` 链路与文本内容区 `overflow-y:auto` / `overscroll-behavior:contain`
  - 本地 UI：节点内滚轮只滚内容，节点外仍缩放画布

- [x] T4 分组框拖动与删除回归（FR-3）
  - 复用 `expandGroupDragOrigins` 与现有删除命令，不改 schema
  - `tests/app/canvas/interaction.test.ts` 已有“分组框拖动带动框内节点”用例，确认通过
  - 本地 UI：拖动分组框整体移动；单独拖动子节点不动框；删除仅删框

- [x] T5 知识库拖拽闪退回归（FR-1）
  - 确认 `KnowledgeLibraryBody.tsx` 的 HTML5 dragstart 不再调用系统拖拽
  - 本地 UI：卡片拖入画布不闪退；拖桌面手柄仍可用

- [x] T6 全量验收
  - `pnpm typecheck && pnpm lint && pnpm gate && pnpm test`
  - `pnpm check`
  - 恢复 `/tmp/Zero.canvas.moved.json` 到 `.workbench/canvas/`
  - 汇总变更并等待用户指示是否提交 push（内部改进按发布规则不单独发版）