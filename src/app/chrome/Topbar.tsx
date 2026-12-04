/**
 * 顶栏：中部模式切换（画布/看板），右侧搜索 → 连接状态 → 设置。
 * 交通灯=系统原生（tauri.conf titleBarStyle:'Overlay' + hiddenTitle，悬浮于顶栏之上，
 * 关闭经 close-guard 的 onCloseRequested 两阶段拦截）；整条作为窗口拖拽区，交互元素显式排除拖拽。
 */
import type { RefObject } from 'react';
import { useCoreSessionStore } from '../stores/core-session-store';
import type { WorkspaceMode } from '../stores/canvas-session-store';
import {
  BishopIcon,
  KingIcon,
  QueenIcon,
  RookIcon,
} from '../../ui/piece-icons.tsx';
import { Icon } from '../../ui/icon.tsx';
import styles from './Topbar.module.css';

export interface TopbarProps {
  readonly mode: WorkspaceMode;
  readonly onModeChange: (mode: WorkspaceMode) => void;
  /** 打开命令面板（§8.5：顶栏搜索指向唯一全局搜索入口）。 */
  readonly onOpenSearch?: () => void;
  /** 打开使用说明与新手引导（2026-12-02：由画布右下角迁到搜索旁）。 */
  readonly onOpenHelp?: () => void;
  /** 打开设置壳（由 AppShell 持有壳状态）。 */
  readonly onOpenSettings?: () => void;
  /** 设置壳是否展开（aria-expanded）。 */
  readonly settingsOpen?: boolean;
  /** 设置关闭后由 AppShell 把焦点还给这个按钮。 */
  readonly settingsButtonRef?: RefObject<HTMLButtonElement | null>;
  /** 专注模式（CR-20261121-45 项6）：编辑器/浮窗阅读时顶栏淡出 30%，悬停恢复。 */
  readonly focusFade?: boolean;
}

/* 棋子线稿只给 6 个核心功能：车=画布、象=看板、后=搜索、王=设置。 */
const CANVAS_ICON = <RookIcon size={14} />;
const BOARD_ICON = <BishopIcon size={14} />;
const SEARCH_ICON = <QueenIcon size={16} />;
const SETTINGS_ICON = <KingIcon size={16} />;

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
}: TopbarProps) {
  const readonly = useCoreSessionStore((state) => state.identity?.readonly ?? false);
  const coreStatus = useCoreSessionStore((state) => state.status);
  const connection = connectionOf(coreStatus);
  const active = mode === 'docs' ? 'docs' : 'canvas';

  return (
    <header className={`${styles.topbar} ${focusFade ? styles.focusFade : ''}`}>
      {/* 只保留顶部一条窄拖拽带：顶栏下方的内容仍可被选中/拖拽。 */}
      <span className={styles.dragHandle} data-tauri-drag-region aria-hidden="true" />

      <div className={styles.center} data-no-drag-region="true">
        <div
          className={styles.modeSwitch}
          data-active={active}
          role="group"
          aria-label="主区模式"
        >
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

      <div className={styles.trailing} data-no-drag-region="true">
        {readonly ? <span className={styles.readonly}>只读</span> : null}
        {onOpenSearch ? (
          <button
            type="button"
            className={styles.iconButton}
            aria-label="搜索"
            onClick={onOpenSearch}
          >
            {SEARCH_ICON}
            <Tip label="搜索" shortcut="⌘K" />
          </button>
        ) : null}
        {onOpenHelp ? (
          <button
            type="button"
            className={styles.iconButton}
            aria-label="使用说明"
            onClick={onOpenHelp}
          >
            <Icon size={16}>
              <circle cx="12" cy="12" r="9" />
              <path d="M9.6 9.2a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.9-1.1 1.6v.6" />
              <path d="M12 17h.01" />
            </Icon>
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
          {connection.label}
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
