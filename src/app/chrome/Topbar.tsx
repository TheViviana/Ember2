/**
 * 顶栏（2026-12-22 全档）：一条贯通标题栏，按朋友原型的 any-gui 顶栏槽位排布。
 *
 *   左：品牌标记（火焰）+ 「Ember 笔记」+ 面包屑 · 库名
 *   中：我的知识库（篇数）｜ 画布 / 知识看板胶囊开关 ｜ 当前画布选择器
 *   右：搜索条（⌘K）→ AI → 知识库抽屉 → 事件面板（未读角标）→ 使用说明 → 连接状态 → 设置
 *
 * 交通灯=系统原生（tauri.conf titleBarStyle:'Overlay' + hiddenTitle，悬浮于顶栏之上，
 * 关闭经 close-guard 的 onCloseRequested 两阶段拦截）；左侧让出 72px 给三灯。
 * 空档区域是窗口拖拽区，交互元素各自恢复指针事件。
 */
import type { RefObject } from 'react';
import { useCoreSessionStore } from '../stores/core-session-store';
import type { WorkspaceMode } from '../stores/canvas-session-store';
import { Icon } from '../../ui/icon.tsx';
import { BishopIcon, RookIcon } from '../../ui/piece-icons.tsx';
import styles from './Topbar.module.css';

export interface TopbarProps {
  readonly mode: WorkspaceMode;
  readonly onModeChange: (mode: WorkspaceMode) => void;
  /** 打开命令面板（§8.5：顶栏搜索指向唯一全局搜索入口）。 */
  readonly onOpenSearch?: () => void;
  /** 打开使用说明与新手引导。 */
  readonly onOpenHelp?: () => void;
  /** 打开设置壳（由 AppShell 持有壳状态）。 */
  readonly onOpenSettings?: () => void;
  /** 设置壳是否展开（aria-expanded）。 */
  readonly settingsOpen?: boolean;
  /** 设置关闭后由 AppShell 把焦点还给这个按钮。 */
  readonly settingsButtonRef?: RefObject<HTMLButtonElement | null>;
  /** 专注模式（CR-20261121-45 项6）：编辑器/浮窗阅读时顶栏淡出 30%，悬停恢复。 */
  readonly focusFade?: boolean;
  /** 当前知识库名（面包屑 + 我的知识库按钮说明）。 */
  readonly vaultName?: string | null;
  /** 已索引文档数（「我的知识库 N 篇」）。 */
  readonly docCount?: number;
  /** 当前画布 id（画布选择器标题）。 */
  readonly canvasId?: string | null;
  /** 目录列是否展开（顶栏「我的知识库」按钮 aria-pressed）。 */
  readonly documentsOpen?: boolean;
  /** 展开/收起卡片内的目录列。 */
  readonly onToggleDocuments?: () => void;
  /** AI 对话浮窗是否打开。 */
  readonly aiOpen?: boolean;
  readonly onToggleAi?: () => void;
  /** 底部知识库抽屉是否打开。 */
  readonly knowledgeOpen?: boolean;
  readonly onToggleKnowledge?: () => void;
  /** 右栏事件小卡是否展开（2026-12-23 事件中心）。 */
  readonly eventsOpen?: boolean;
  /** 未读事件数；0 时不显示角标。 */
  readonly unreadEvents?: number;
  readonly onToggleEvents?: () => void;
}

/* 棋子线稿只给 4 个核心功能：车=画布、象=看板、后=搜索、王=设置。
 * 其余入口用统一线性图标（12/14/16 三档，有效描边恒 1.25px）。 */
const CANVAS_ICON = <RookIcon size={14} />;
const BOARD_ICON = <BishopIcon size={14} />;
/* 搜索与设置用通用线性图标：棋子只保留给「画布 / 看板」两个视图开关与品牌。 */
const SEARCH_ICON = (
  <Icon size={14}>
    <circle cx="10.8" cy="10.8" r="5.6" />
    <path d="m15 15 4 4" />
  </Icon>
);

const SETTINGS_ICON = (
  <Icon size={16}>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M19.4 14.2a7.6 7.6 0 0 0 0-4.4l-1.9-.5-.9-1.5.6-1.8a7.6 7.6 0 0 0-3.8-2.2l-1.3 1.4h-1.8L8.4 3.8a7.6 7.6 0 0 0-3.8 2.2l.6 1.8-.9 1.5-1.9.5a7.6 7.6 0 0 0 0 4.4l1.9.5.9 1.5-.6 1.8a7.6 7.6 0 0 0 3.8 2.2l1.3-1.4h1.8l1.3 1.4a7.6 7.6 0 0 0 3.8-2.2l-.6-1.8.9-1.5 1.9-.5Z" />
  </Icon>
);

const FLAME_ICON = (
  <Icon size={14}>
    <path d="M12 3.5c2.6 2.2 4.4 4.4 4.4 7.1a4.4 4.4 0 0 1-8.8 0c0-2.7 1.8-4.9 4.4-7.1Z" />
    <path d="M12 12.6c1 .8 1.6 1.7 1.6 2.7a1.6 1.6 0 0 1-3.2 0c0-1 .6-1.9 1.6-2.7Z" />
  </Icon>
);

const BOOK_OPEN_ICON = (
  <Icon size={14}>
    <path d="M12 6.5c-1.7-1.2-3.7-1.7-6-1.5v11c2.3-.2 4.3.3 6 1.5 1.7-1.2 3.7-1.7 6-1.5v-11c-2.3-.2-4.3.3-6 1.5Z" />
    <path d="M12 6.5v12" />
  </Icon>
);

const LAYERS_ICON = (
  <Icon size={14}>
    <path d="m12 3.5 8 4.2-8 4.2-8-4.2 8-4.2Z" />
    <path d="m4 12.4 8 4.2 8-4.2" />
    <path d="m4 16.4 8 4.2 8-4.2" />
  </Icon>
);

const SPARKLES_ICON = (
  <Icon size={16}>
    <path d="M12 4.2 13.3 8l3.8 1.3-3.8 1.3L12 14.4l-1.3-3.8L6.9 9.3l3.8-1.3L12 4.2Z" />
    <path d="M17.6 14.4l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9Z" />
  </Icon>
);

const BELL_ICON = (
  <Icon size={16}>
    <path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 2.2.7 3.5 1.5 4.3H5c.8-.8 1.5-2.1 1.5-4.3Z" />
    <path d="M10 17a2 2 0 0 0 4 0" />
  </Icon>
);

const BOOK_ICON = (
  <Icon size={16}>
    <path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H18v13.5H6.5A1.5 1.5 0 0 0 5 19V5.5Z" />
    <path d="M5 17.5A1.5 1.5 0 0 1 6.5 16H18v4H6.5A1.5 1.5 0 0 1 5 18.5Z" />
  </Icon>
);

const HELP_ICON = (
  <Icon size={16}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.6 9.2a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.9-1.1 1.6v.6" />
    <path d="M12 17h.01" />
  </Icon>
);

const CHEVRON_ICON = (
  <Icon size={12}>
    <path d="m7 10 5 5 5-5" />
  </Icon>
);

/** 顶栏提示：第一行名称，第二行可选快捷键（如 ⌘K）。 */
function Tip({ label, shortcut }: { readonly label: string; readonly shortcut?: string }) {
  return (
    <span className={styles.tooltip} aria-hidden="true">
      {label}
      {shortcut !== undefined ? <kbd className={styles.tooltipShortcut}>{shortcut}</kbd> : null}
    </span>
  );
}

function connectionOf(status: string): { readonly label: string; readonly tone: string } {
  if (status === 'ready') return { label: '本地 · 已连接', tone: 'ok' };
  if (status === 'failed' || status === 'disposed') return { label: '本地 · 未连接', tone: 'bad' };
  return { label: '本地 · 连接中', tone: 'wait' };
}

export function Topbar({
  mode,
  onModeChange,
  onOpenSearch,
  onOpenHelp,
  onOpenSettings,
  settingsOpen = false,
  settingsButtonRef,
  focusFade = false,
  vaultName = null,
  docCount,
  canvasId = null,
  documentsOpen = false,
  onToggleDocuments,
  aiOpen = false,
  onToggleAi,
  knowledgeOpen = false,
  onToggleKnowledge,
  eventsOpen = false,
  unreadEvents = 0,
  onToggleEvents,
}: TopbarProps) {
  const readonly = useCoreSessionStore((state) => state.identity?.readonly ?? false);
  const coreStatus = useCoreSessionStore((state) => state.status);
  const connection = connectionOf(coreStatus);
  const active = mode === 'docs' ? 'docs' : 'canvas';

  return (
    <header className={`${styles.topbar} ${focusFade ? styles.focusFade : ''}`}>
      {/* 只保留一条拖拽带：顶栏内空档可拖窗，交互元素各自覆盖其上。 */}
      <span className={styles.dragHandle} data-tauri-drag-region aria-hidden="true" />

      <div className={styles.brand}>
        <span className={styles.brandMark} aria-hidden="true">{FLAME_ICON}</span>
        <span className={styles.brandTitle}>Ember 笔记</span>
      </div>

      <div className={styles.center}>
        <div className={styles.modeSwitch} data-active={active} role="group" aria-label="主区模式">
          <span className={styles.modeIndicator} aria-hidden="true" />
          <button
            type="button"
            className={styles.iconButton}
            aria-label="画布"
            aria-pressed={active === 'canvas'}
            onClick={() => onModeChange('canvas')}
          >
            {CANVAS_ICON}
            <span className={styles.modeLabel}>画布</span>
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="看板"
            aria-pressed={active === 'docs'}
            onClick={() => onModeChange('docs')}
          >
            {BOARD_ICON}
            <span className={styles.modeLabel}>看板</span>
          </button>
        </div>
      </div>
      <div className={styles.slot}>
        <button
          type="button"
          className={styles.libButton}
          onClick={onToggleDocuments}
          aria-pressed={documentsOpen}
          title={
            vaultName === null
              ? '未连接知识库：展开/收起目录与画布列'
              : `我的知识库：${vaultName}（展开/收起目录与画布列）`
          }
        >
          {BOOK_OPEN_ICON}
          <b>我的知识库</b>
          <span className={styles.libCount}>
            {docCount === undefined ? '—' : `${docCount} 篇`}
          </span>
          {CHEVRON_ICON}
        </button>


        <button
          type="button"
          className={styles.canvasPicker}
          onClick={onToggleDocuments}
          title="当前画布（点开目录列可切换）"
        >
          {LAYERS_ICON}
          <b>{canvasId ?? '未选择画布'}</b>
          {CHEVRON_ICON}
        </button>
      </div>

      <div className={styles.trailing} data-no-drag-region="true">
        {readonly ? <span className={styles.readonly}>只读</span> : null}
        {onOpenSearch ? (
          <button type="button" className={styles.search} aria-label="搜索" onClick={onOpenSearch}>
            {SEARCH_ICON}
            <span className={styles.searchPlaceholder}>搜索页面与插件…</span>
            <kbd className={styles.searchKbd}>⌘K</kbd>
          </button>
        ) : null}
        {onToggleAi ? (
          <button
            type="button"
            className={`${styles.iconButton} ${aiOpen ? styles.iconButtonActive : ''}`}
            aria-label="AI 助手"
            aria-pressed={aiOpen}
            onClick={onToggleAi}
          >
            {SPARKLES_ICON}
            <Tip label="AI 助手" />
          </button>
        ) : null}
        {onToggleKnowledge ? (
          <button
            type="button"
            className={`${styles.iconButton} ${knowledgeOpen ? styles.iconButtonActive : ''}`}
            aria-label="知识库抽屉"
            aria-pressed={knowledgeOpen}
            onClick={onToggleKnowledge}
          >
            {BOOK_ICON}
            <Tip label="知识库抽屉" />
          </button>
        ) : null}
        {onToggleEvents ? (
          <button
            type="button"
            className={`${styles.iconButton} ${eventsOpen ? styles.iconButtonActive : ''}`}
            aria-label={unreadEvents > 0 ? `事件面板（${unreadEvents} 条未读）` : '事件面板'}
            aria-pressed={eventsOpen}
            onClick={onToggleEvents}
          >
            {BELL_ICON}
            {unreadEvents > 0 ? (
              <span className={styles.eventBadge} aria-hidden="true">
                {unreadEvents > 9 ? '9+' : unreadEvents}
              </span>
            ) : null}
            <Tip label="事件面板" />
          </button>
        ) : null}
        {onOpenHelp ? (
          <button type="button" className={styles.iconButton} aria-label="使用说明" onClick={onOpenHelp}>
            {HELP_ICON}
            <Tip label="使用说明" />
          </button>
        ) : null}
        <span
          className={styles.connection}
          data-tone={connection.tone}
          title={connection.label}
          role="status"
        >
          <span className={styles.connectionDot} aria-hidden="true" />
        </span>
        {onOpenSettings ? (
          <button
            ref={settingsButtonRef}
            type="button"
            className={`${styles.iconButton} ${settingsOpen ? styles.iconButtonActive : ''}`}
            aria-label="设置"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            onClick={onOpenSettings}
          >
            {SETTINGS_ICON}
            <Tip label="设置" />
          </button>
        ) : null}
      </div>
    </header>
  );
}
