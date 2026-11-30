/**
 * 画布左侧 AI 对话圆形入口（CR-20261120-35）。
 * 点击展开对话面板，再次点击关闭；不因点击空白自动关闭。
 */
import { Icon } from '../../ui/icon.tsx';
import { KnightIcon } from '../../ui/piece-icons.tsx';
import styles from './ai-chat-button.module.css';

export interface AiChatButtonProps {
  readonly open: boolean;
  readonly onToggle: () => void;
}

export function AiChatButton({ open, onToggle }: AiChatButtonProps) {
  return (
    <button
      type="button"
      className={`${styles.button} ${open ? styles.active : ''}`}
      aria-label={open ? '收起 AI 对话' : '展开 AI 对话'}
      aria-expanded={open}
      aria-controls="ai-panel"
      onClick={onToggle}
    >
      {open ? (
        /* 打开态=关闭（×）：面板自身的关闭按钮已移除（CR-20261121-57），本钮承担开合 */
        <Icon size={16}>
          <path d="M6 6l12 12M18 6L6 18" />
        </Icon>
      ) : (
        <KnightIcon size={16} />
      )}
    </button>
  );
}
