/**
 * 画布媒体节点命名：库内媒体路径是内容寻址的（`media/doc/<2位>/<hash>.<ext>`），
 * 直接用文件名会把一串 hash 显示到节点上。这里统一按「与媒体库同源」的展示名
 * （PDF/EPUB 取阅读记录标题）建节点，并兼容修复旧画布里的哈希占位 label。
 */
import type { CanvasCommand } from '#canvas-format';
import { isPlaceholderMediaLabel } from '../../core/media-kind.ts';
import { readingFormatForPath } from '../../features/media/reading-record.ts';
import { mediaDisplayTitle } from '../../features/media/media-display-title.ts';
import { createAddMediaNodeCommand, createUpdateLabelCommand } from './canvas-interactions.ts';
import type { CanvasEngine } from './engine.ts';

type MediaNodeKind = 'image' | 'audio' | 'video' | 'doc';

interface MediaDocNodeRef {
  readonly id: string;
  readonly label: string | undefined;
  readonly path: string;
}

/** 先解析展示名再建节点；返回 executeCommands 的结果。 */
export async function addMediaNodeWithDisplayTitle(
  engine: CanvasEngine,
  x: number,
  y: number,
  path: string,
  kind: MediaNodeKind,
): Promise<boolean> {
  const label = await mediaDisplayTitle(path);
  return engine.executeCommands([createAddMediaNodeCommand(x, y, path, kind, label)]);
}

/** 旧画布兼容：只修「label 仍是库内文件名/哈希」的占位节点，用户改过名的保持原样。 */
export async function healMediaNodeLabels(engine: CanvasEngine): Promise<void> {
  if (engine.isReadOnly()) return;
  const targets = collectPlaceholderMediaNodes(engine);
  if (targets.length === 0) return;
  const commands: CanvasCommand[] = [];
  for (const node of targets) {
    const title = await mediaDisplayTitle(node.path);
    if (title === node.label || isPlaceholderMediaLabel(title, node.path)) continue;
    commands.push(createUpdateLabelCommand(node.id, title));
  }
  if (commands.length > 0) engine.executeCommands(commands);
}

/** 文档型媒体节点（PDF/EPUB）且 label 仍是占位文件名。 */
function collectPlaceholderMediaNodes(engine: CanvasEngine): MediaDocNodeRef[] {
  const out: MediaDocNodeRef[] = [];
  for (const node of engine.getDocument().nodes) {
    if (typeof node !== 'object' || node === null) continue;
    const { id, type, path, label } = node as {
      id?: unknown;
      type?: unknown;
      path?: unknown;
      label?: unknown;
    };
    if (typeof id !== 'string' || type !== 'media' || typeof path !== 'string') continue;
    if (readingFormatForPath(path) === null) continue;
    const current = typeof label === 'string' ? label : '';
    if (!isPlaceholderMediaLabel(current, path)) continue;
    out.push({ id, label: typeof label === 'string' ? label : undefined, path });
  }
  return out;
}