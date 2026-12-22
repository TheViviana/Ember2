import { getWindowSnapshot } from '../../windows/use-window-manager.ts';

/** 当前未被最小化的窗口 id（平铺/层叠命令的输入）。 */
export function visibleWindowIds(): string[] {
  return getWindowSnapshot()
    .windows.filter((w) => !w.minimized)
    .map((w) => w.id);
}
