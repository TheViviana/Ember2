import type { ReactElement } from 'react';
import { DocSubmenu } from './DocSubmenu.tsx';
import type { CanvasMediaMenu } from './use-canvas-media-menu.ts';

interface CanvasMediaSubmenuProps {
  readonly mediaMenu: CanvasMediaMenu;
  readonly disabled: boolean;
  readonly disabledReason?: string;
  readonly onPick: (path: string) => void;
  readonly onMenuEnter?: () => void;
  readonly onMenuLeave?: () => void;
}

/** 媒体子菜单：加载/错误是菜单内状态，不把空列表与读取失败混为一谈。 */
export function CanvasMediaSubmenu({
  mediaMenu,
  disabled,
  disabledReason,
  onPick,
  onMenuEnter,
  onMenuLeave,
}: CanvasMediaSubmenuProps): ReactElement {
  const hasEntries = mediaMenu.entries.length > 0;
  const status = mediaMenu.error !== null
    ? {
        kind: 'error' as const,
        label: hasEntries ? '媒体列表刷新失败，可能不是最新' : '媒体列表读取失败',
      }
    : mediaMenu.status === 'loading' && !hasEntries
      ? { kind: 'loading' as const, label: '正在读取媒体库…' }
      : undefined;
  return (
    <DocSubmenu
      label="媒体库"
      tree={hasEntries ? mediaMenu.tree : []}
      disabled={disabled}
      disabledReason={disabledReason}
      onPick={onPick}
      emptyLabel={mediaMenu.status === 'loading' ? '正在读取媒体库…' : '媒体库暂无内容'}
      status={status}
      onRetry={mediaMenu.status === 'loading' ? undefined : mediaMenu.retry}
      onMenuEnter={onMenuEnter}
      onMenuLeave={onMenuLeave}
    />
  );
}
