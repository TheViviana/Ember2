/**
 * M26：AI 节点运行状态的读屏播报文案（开始 / 结束）。
 *
 * 纯状态观察：不参与执行、不改变任何运行语义；返回值写入 `aria-live` 区域。
 * 抽成 hook 以保持 CanvasView 的行数预算。
 */
import { useEffect, useRef, useState } from 'react';
import type { CanvasEngine } from './engine.ts';

export function useAiRunAnnouncement(
  runningNodeId: string | null,
  engine: CanvasEngine | null,
): string {
  const announcedRef = useRef<string | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (runningNodeId === announcedRef.current) return;
    if (runningNodeId !== null) {
      const label =
        engine?.getNodeViews().find((node) => node.id === runningNodeId)?.label ?? null;
      setMessage(label === null ? 'AI 节点开始运行' : `AI 节点「${label}」开始运行`);
    } else if (announcedRef.current !== null) {
      setMessage('AI 节点运行结束');
    }
    announcedRef.current = runningNodeId;
  }, [engine, runningNodeId]);
  return message;
}