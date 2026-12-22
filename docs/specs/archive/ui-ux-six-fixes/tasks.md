# 任务清单 — UI/UX 六项修复

## T1 文本节点外框 + 示例画布
- [x] `CanvasView.module.css`：`.editInput`/`.editTextarea` 改中性细边框 + 极淡焦点光晕
- [x] `sample-canvas.ts`：按规格重排三组坐标，拉大间距，caption 高度与文案匹配
- [x] 确认 tutorial caption 可选中（无 `pointer-events:none`）
- [x] 补/改样例画布单测（坐标不重叠、节点 id/边不变）

## T2 按钮
- [x] `CanvasView.tsx` 删除右下 `?`，删除 `.helpButton` 样式
- [x] `Topbar.tsx` 接收 `onOpenHelp`，在搜索旁渲染 `?`
- [x] `AppShell.tsx` 给 Topbar 传 `onOpenHelp`
- [x] `ai-chat-button.module.css`：right = bottom = `calc(statusbar + 12px)`

## T3 布局
- [x] `Topbar.module.css`：`.dragHandle` 高度 = `var(--topbar-height)`
- [x] `KnowledgeDrawer.tsx`：`DEFAULT_HEIGHT = 480`
- [x] `SettingsShell.module.css`：分组卡片化，间距与行内边距重排

## T4 知识库
- [x] 增加 `@crabnebula/tauri-plugin-drag` + `tauri-plugin-drag`，注册插件与 capability
- [x] 新增 `src/app/dnd/tauri-file-drag.ts`，`KnowledgeLibraryBody` 拖拽优先走系统拖拽
- [x] 文档/画布条目显示删除按钮，删除分支走 `vaultApi.remove` 并刷新
- [x] 网格首格新增「+ 新建文章」方卡片，支持创建并打开编辑器

## T5 分组外框
- [x] `canvas-interactions.ts` 新增 `createGroupFrameCommand` + `groupFrameBounds`
- [x] `CanvasMenus.tsx` 两类右键菜单新增「新建分组框」
- [x] `CanvasView.tsx` 接 `addGroupFrame`，无选中时提示
- [x] `node-registry.ts`/`node-layer.ts` 将 group 渲染为标题框
- [x] `canvas.module.css` 外框置底、透明虚线、标题条样式

## T6 检索送 AI
- [x] `recall-node-card.ts` 新增「送入 AI」按钮与禁用态
- [x] 样式文件新增 `.sendAi`
- [x] `use-canvas-recall.ts` 新增 `sendToAi`
- [x] `node-layer.ts` + `CanvasView.tsx` 接线
- [x] 单测：无选中提示、有选中创建 AI 节点与边、上下文包含证据

## 验收
- [x] `pnpm typecheck && pnpm lint && pnpm gate && pnpm test`
- [x] `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`
- [x] `pnpm check`（含 cargo audit；升级 candle 0.11.1 消除 zip 漏洞）
- [x] 本地 UI 逐项截图自查
- [x] `pnpm tauri build` 打包（Ember.app 114.96 MiB / dmg 65.11 MiB）
- [x] commit + push origin main + CI macOS/Windows 双绿（run 46696948214）