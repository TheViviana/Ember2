/**
 * 知识库条目拖出到系统（Finder / 桌面）。
 *
 * 仅 Tauri 运行时可用；浏览器预览或插件不可用时返回 false，由调用方回退到
 * 现有 HTML5 拖拽（库内移动 / 收藏）。`icon` 是拖拽预览图，使用内置的
 * 32×32 橙色方块 PNG data URI，避免依赖发布包里的图标文件路径。
 */
const DRAG_ICON =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAL0lEQVR42u3OIQEAAAgDMAJQiuoUgxg3E/Ornb6kEhAQEBAQEBAQEBAQEBAQSAcebjo4efRoZ10AAAAASUVORK5CYII=';

export async function startFileDrag(absolutePath: string): Promise<boolean> {
  if (absolutePath === '') return false;
  try {
    const { startDrag } = await import('@crabnebula/tauri-plugin-drag');
    await startDrag({ item: [absolutePath], icon: DRAG_ICON, mode: 'copy' });
    return true;
  } catch {
    return false;
  }
}