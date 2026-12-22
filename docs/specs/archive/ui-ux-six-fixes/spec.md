# UI/UX 六项修复与优化 — 实施规格

状态：待用户批准后执行
范围：只做以下 6 项，不新增其他功能、不重构无关模块。
约束：遵循 `.trae/rules/architecture.md`（core 无 React/Tauri；画布编排不进 React；Rust 只做必要 IPC）。

## 0. 现状核查结论

- 文本编辑浮层：`src/app/canvas/CanvasView.module.css` 的 `.editInput` 与 `.editTextarea` 使用
  `border: 1px solid var(--ember-primary)`，这是新建/编辑文本节点时出现的「粗外框」来源。
- 示例画布：`src/app/canvas/sample-canvas.ts` 中 `NODES` 坐标手工排布，存在
  caption 高度 52 放不下两行、AI/文本节点相互重叠、第三段链条横向过长等问题。
- 帮助按钮：`src/app/canvas/CanvasView.tsx` 约 1785 行，`styles.helpButton` 定位在画布右下角。
- AI 按钮：`src/app/shell/ai-chat-button.module.css`，`right: var(--space-md)`、
  `bottom: calc(var(--statusbar-height) + 12px)`，两侧边距不一致。
- 拖拽感应区：`src/app/chrome/Topbar.module.css` 的 `.dragHandle` 高度仅 24px。
- 知识库抽屉：`src/app/panels/KnowledgeDrawer.tsx` 的 `DEFAULT_HEIGHT = 380`。
- 设置首页：`src/app/shell/SettingsShell.module.css` 的 `.list/.group/.row` 间距偏紧、无分组容器。
- 底部知识库：`KnowledgeLibraryBody.tsx` 仅媒体条目可删除；拖拽仅写自定义 MIME，不能拖到桌面；
  卡片网格没有「新建文章」入口。
- 画布分组：已有 `group` 节点类型，但仅作文本渲染，没有「框选后套外框」的命令与样式。
- 检索节点：`recall-node-card.ts` 有证据勾选与页脚，但没有「送入 AI」动作；
  `use-canvas-recall.ts` 已持有引擎、选中证据与画布命令能力。

## 1. 文本节点外框 + 示例画布

### 1.1 去掉粗外框
文件：`src/app/canvas/CanvasView.module.css`

- `.editInput`、`.editTextarea`：
  - `border: 1px solid var(--ember-border-subtle)`（由 primary 降为中性细线）；
  - 增加极淡焦点提示：`box-shadow: 0 0 0 3px var(--ember-primary-tint-soft)`；
  - 保留 `outline: none`，避免系统焦点环叠加。
- 文本节点原位编辑（`.editNodeText`）保持无边框、透明底不变。
- 校验：新建文本节点、双击编辑文本节点时截图确认无粗橙/黑外框。

### 1.2 重排示例画布
文件：`src/app/canvas/sample-canvas.ts`（仅改数据坐标与尺寸，不改 schema）

- 统一网格：组标题 y=0，节点行 y=72；每组结束后至少留 96px 空白再进入下一组。
- 串行组：
  - caption `x=40,y=0,w=760,h=44`；
  - source `x=40,y=72,w=240,h=150`；
  - AI `x=340,y=72`（默认 360×140）；
  - result `x=760,y=72,w=260,h=110`。
- 重跑说明放在串行组下方 `x=40,y=260,w=760,h=44`。
- 并联组：
  - caption `x=40,y=344,w=820,h=44`；
  - source `x=40,y=416,w=240,h=150`；
  - AI-A `x=360,y=400`，AI-B `x=360,y=572`（纵向间距 ≥ 164，避免 140 高卡片相碰）。
- 串行多段组：
  - caption `x=40,y=800,w=900,h=44`；
  - source `x=40,y=872,w=240,h=150`；
  - AI-A `x=340,y=872`；result-A `x=740,y=872,w=220,h=110`；
  - AI-B `x=1000,y=872`；result-B `x=1400,y=872,w=220,h=110`。
- 所有 `meta.tutorial` caption 的 `w` 必须容纳文案；`h=44` 只允许一行，文案超过约 42 个全角字符时缩短文案。
- 「无法选中」：确认 `.node` 未对 tutorial 节点设置 `pointer-events: none`；如存在则移除，
  保证 caption 可点选、可拖动。示例节点仍为普通文本节点，不写入知识库。

## 2. 按钮位置

### 2.1 帮助按钮移到顶栏搜索旁
文件：`src/app/canvas/CanvasView.tsx`、`src/app/canvas/CanvasView.module.css`、
`src/app/chrome/Topbar.tsx`、`src/app/chrome/Topbar.module.css`、`src/app/shell/AppShell.tsx`

- `CanvasView` 删除右下角 `?` 按钮及 `.helpButton` 样式，保留 `onOpenHelp` prop 但不再在此渲染。
- `Topbar` 新增 `onOpenHelp?: () => void` prop，在右侧 trailing 的搜索按钮之后、连接状态之前
  渲染一枚 `?` 图标按钮（复用 `.iconButton` + `Tip label="使用说明"`）。
- `AppShell.tsx` 的 `<Topbar>` 传入 `onOpenHelp={() => openSettingsAt('help')}`。
- 保留 `CanvasView` 的 `onOpenHelp` 传参（供未来命令面板使用），避免大范围改签名。

### 2.2 AI 按钮等距
文件：`src/app/shell/ai-chat-button.module.css`

- `right: calc(var(--statusbar-height) + 12px)`；
- `bottom: calc(var(--statusbar-height) + 12px)`；
- 两值必须完全一致，使按钮距右边缘与距底边缘相等；视觉上自然左移。

## 3. 布局尺寸

### 3.1 顶部拖拽区加高（不改视觉）
文件：`src/app/chrome/Topbar.module.css`
- `.dragHandle` 高度 24px → `var(--topbar-height)`（保持 `pointer-events: auto`；
  中部模式切换与右侧操作簇仍因 DOM 先后顺序覆盖其上，交互不变）。

### 3.2 知识库默认高度
文件：`src/app/panels/KnowledgeDrawer.tsx`
- `DEFAULT_HEIGHT` 380 → 480；`MIN_HEIGHT` 200、`MAX_RATIO` 0.8 不变。

### 3.3 设置界面分组重排
文件：`src/app/shell/SettingsShell.module.css`
- `.list` 增加顶部/左右 padding（`16px`），分组之间 `gap: var(--space-md)`。
- `.group` 改为卡片容器：`padding: var(--space-sm); border: 1px solid var(--ember-border-subtle);
  border-radius: var(--radius-md); background: var(--ember-bg-elevated);`，组之间留 12px。
- `.groupLabel` 增加左侧 2px 强调条（复用现有 `::before`）与 `padding: 4px 10px 8px`。
- `.row` 行高与内边距略增（`padding: 10px 12px`），`.rowDescription` 保持单行省略。
- 不改 `settings-nav.ts` 的分组数据。

## 4. 底部知识库增强

### 4.1 拖文章到桌面（Tauri startDrag）
依赖：
- `src-tauri/Cargo.toml` 增加 `tauri-plugin-drag = "2.1.1"`。
- `package.json` 增加 `@crabnebula/tauri-plugin-drag`（npm 包名，2.1.0）。
- `src-tauri/src/lib.rs` 注册 `.plugin(tauri_plugin_drag::init())`。
- `src-tauri/capabilities/default.json` 增加 `drag:default`（若插件权限名不同，以运行时校验为准）。

新增：`src/app/dnd/tauri-file-drag.ts`
- `export async function startFileDrag(path: string): Promise<boolean>`：
  - 动态 `import('@crabnebula/tauri-plugin-drag')`；
  - `startDrag({ item: [path] })`；
  - 失败返回 `false`，不抛错（浏览器/无 Tauri 环境自动降级）。
- 路径必须是绝对路径：调用方用库根 `root` + 相对路径拼接。

修改：`src/app/panels/KnowledgeLibraryBody.tsx`
- `handleCardDragStart`：对 `doc`/`canvas`/媒体条目，若 `path !== ''`：
  - 先调用 `startFileDrag(absolutePath)`；
  - 成功则 `event.preventDefault()`（由系统拖拽接管）；
  - 失败保留现有 HTML5 MIME 逻辑（用于库内移动/收藏）。
- 画布条目对应文件路径来自 `canvas:` 前缀与 `item.path`；无真实路径时只保留 HTML5 拖拽。

### 4.2 删除文章
文件：`src/app/panels/KnowledgeLibraryBody.tsx`、`src/app/data/app-api.ts`（如需）
- 对 `doc` 条目显示与媒体一致的删除按钮（当前 `isMediaItem` 限制改为 `isDeletableItem`：
  `doc` 与媒体可删；`canvas` 也可删但文案不同）。
- `handleConfirmDelete` 分支：
  - 媒体：沿用 `deleteMediaEntry`；
  - 文档：`vaultApi.remove(path)` → `useEmberStore.getState().reconcilePaths([path])` →
    `loadLibraryData()`；提示「已移入回收站」；
  - 画布：`vaultApi.remove(item.path)` → 刷新画布清单。
- 删除确认框复用 `DeleteConfirmDialog`，文案区分「删除文章 / 删除画布 / 删除媒体」。

### 4.3 新建文章 + 方格子
文件：`src/app/panels/KnowledgeLibraryBody.tsx`、`src/app/panels/knowledge-library.module.css`
- 在网格第一格渲染「+ 新建文章」方形卡片（与 LibraryCard 同尺寸、虚线边框、居中 + 号）。
- 点击逻辑：生成不与现有 docs 冲突的根目录文件名（`未命名.md`、`未命名 2.md`…），
  调用 `useEmberStore.getState().createDoc(rel)`；成功后打开编辑器窗口并刷新索引。
- 新样式类 `.newCard`，hover 仅加深边框/背景，不使用橙色大面积填充。

## 5. 分组外框（Frame）

复用现有 `group` 节点类型，不新增 schema。

文件：
- `src/app/canvas/canvas-interactions.ts`：新增
  `createGroupFrameCommand(nodes: readonly {id,x,y,w,h}[], label: string)`：
  - 计算所有选中节点包围盒，外扩 `padding = 40`（左右）与 `top = 56`（标题区）、`bottom = 40`；
  - 生成 `type:'group'` 节点，`w/h` 为包围盒尺寸，插入到 `nodes` 数组**最前**（保证绘制在最底层）；
  - 原本选中的节点位置不变。
- `src/app/canvas/CanvasView.tsx`：
  - `executeMenuAction` 增加 `addGroupFrame`：读取当前选中节点视图（`engine.getNodeViews()` +
    `engine.getSelection()`），无选中时提示「先框选节点」；有选中则执行上述命令。
- `src/app/canvas/CanvasMenus.tsx`：
  - 空白画布右键菜单与节点右键菜单各增加一项「新建分组框」（放在 flow 分组附近）。
- `src/app/canvas/node-layer.ts` + `src/app/canvas/node-registry.ts`：
  - `group` 的 `cardFactory` 改为渲染框：创建 `.groupTitle` 标题栏，显示 `node.label`；
  - 容器写 `data-node-type="group"`。
- `src/app/canvas/canvas.module.css`：
  - `.node[data-node-type='group']`：透明背景、1px 虚线边框、`border-radius: var(--radius-lg)`、
    `box-shadow: none`、`z-index: 0`、`padding: 0`；
  - `.node[data-node-type='group'] .groupTitle`：顶部 40px 标题条，左对齐、弱化文字；
  - 其他节点默认 `z-index: 1`（`.nodeLayer > .node:not([data-node-type='group'])`），
    确保外框始终在节点下方；
  - 选中分组框时只加深虚线边框，不遮挡内部节点点击。
- 交互：分组框可选中、可拖动、可删除；内部节点仍可独立选中（外框不拦截空白区点击）。

## 6. 检索节点「送入 AI」

文件：
- `src/app/canvas/recall-node-card.ts`
  - `RecallNodeCardOptions` 增加 `onSendToAi: (id: string) => void`；
  - 页脚新增按钮 `classes.sendAi`，文案「送入 AI」；
  - 当选中数为 0 或证据为空时 `disabled`；
  - 点击 `stopPropagation` 后调用 `onSendToAi(id)`。
- `src/app/canvas/recall-node-card.css/module`（对应样式文件）：新增 `.sendAi` 按钮样式，
  与现有 `.run` 同高，使用次要按钮色，不占用橙色主强调。
- `src/app/canvas/use-canvas-recall.ts`
  - `CanvasRecall` 增加 `sendToAi(id): void`：
    1. 读取节点 `query` 与 `evidence`（瞬态优先，回退快照），过滤 `selected === true`；
    2. 空选中 → 设置 `notice = '先勾选证据'` 并 `redraw()`；
    3. 拼接上下文：
       ```
       请依据以下检索证据回答问题：{query}
       [1] {title}（{docPath}{heading ? ' · ' + heading : ''}）
       {snippet}
       ...
       ```
    4. 计算 AI 节点位置：`x = recall.x + NODE_BOX_SIZE.recall.width + 64`，`y = recall.y`；
    5. `engine.executeCommands([...createAddAiNodeCommand(x,y), ...createConnectNewNodeCommands(recallId, aiId)])`
       （以现有命令工厂实际签名为准，若工厂返回单命令则逐条传入）；
    6. 通过 `createUpdateAiTextCommand`（或现有 AI 文本更新命令）写入上下文；
    7. 选中新 AI 节点并 `redraw()`；失败提示「送入 AI 失败」。
- `src/app/canvas/node-layer.ts`
  - `renderRecallCard` 创建卡片时传入 `onSendToAi`，由 `options.onSendRecallToAi` 转发。
- `src/app/canvas/CanvasView.tsx`
  - 把 `recall.sendToAi` 接到 node-layer 选项 `onSendRecallToAi`。

不做：不自动调用 AI API（避免意外计费）；AI 节点创建后由用户点运行。

## 7. 验证与交付

1. 静态门禁：`pnpm typecheck && pnpm lint && pnpm gate && pnpm test`。
2. Rust 门禁：`cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`。
3. 全量：`pnpm check`。
4. 本地 UI 自查（启动 `pnpm tauri dev` 或打包后的 App）：
   - 新建/编辑文本节点无粗外框；
   - 示例画布三组无重叠、文本不溢出、caption 可选；
   - 帮助按钮在顶栏搜索旁；AI 按钮右边距=底边距；
   - 顶栏加高拖拽区后仍可切换模式/搜索/设置；
   - 知识库默认更高、设置分组不拥挤；
   - 知识库可删除文章、可拖到桌面、+ 方格子可新建文章；
   - 框选多个节点 → 右键「新建分组框」→ 带标题外框且不遮节点；
   - 检索节点勾选证据 → 「送入 AI」→ 生成下游 AI 节点并带上下文。
5. 打包：`pnpm tauri build`，确认 `src-tauri/target/release/bundle/macos/Ember.app` 与 dmg 生成。
6. 提交：一个独立 commit（`fix(ui): ...`），push `origin main`，盯 GitHub Actions macOS + Windows 双绿；
   Windows 失败立即修。

## 8. 需要用户批准

以上 6 项的实现路径、文件与验证方式已定。批准后直接执行，不再追加方案讨论。