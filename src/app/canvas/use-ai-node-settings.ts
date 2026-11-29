/** AI 卡片内联设置（提示词/输出形态）：只读守卫与可逆命令提交。 */
import { useCallback } from 'react';
import type { RefObject } from 'react';
import type { CanvasAiOutput } from '#canvas-format';
import type { CanvasEngine } from './engine.ts';
import {
  createUpdateAiOutputCommand,
  createUpdateAiTextCommand,
  createUpdateFetchUrlCommand,
  createUpdateRouteMatchCommand,
  createUpdateRouteTextCommand,
} from './canvas-interactions.ts';
import { pushNotice } from '../stores/notice-store';

export function useAiNodeSettings(
  sessionRef: RefObject<{ readonly engine: CanvasEngine } | null>,
): {
  readonly updateText: (id: string, text: string) => boolean;
  readonly updateOutput: (id: string, output: CanvasAiOutput) => void;
  readonly updateRouteMatch: (id: string, match: 'keyword' | 'ai') => void;
  readonly updateRouteText: (id: string, text: string) => boolean;
  readonly updateFetchUrl: (id: string, url: string) => void;
} {
  const updateText = useCallback(
    (id: string, text: string): boolean => {
      const session = sessionRef.current;
      if (session === null || session.engine.isReadOnly()) {
        pushNotice('画布只读，无法编辑提示词', 'warning');
        return false;
      }
      const ok = session.engine.executeCommands([createUpdateAiTextCommand(id, text)]);
      if (!ok) pushNotice('提示词保存失败，请查看画布通知', 'error');
      return ok;
    },
    [sessionRef],
  );

  const updateOutput = useCallback(
    (id: string, output: CanvasAiOutput): void => {
      const session = sessionRef.current;
      if (session === null || session.engine.isReadOnly()) {
        pushNotice('画布只读，无法切换输出格式', 'warning');
        return;
      }
      if (!session.engine.executeCommands([createUpdateAiOutputCommand(id, output)])) {
        pushNotice('输出格式保存失败，请查看画布通知', 'error');
      }
    },
    [sessionRef],
  );

  const updateRouteMatch = useCallback(
    (id: string, match: 'keyword' | 'ai'): void => {
      const session = sessionRef.current;
      if (session === null || session.engine.isReadOnly()) {
        pushNotice('画布只读，无法切换判定方式', 'warning');
        return;
      }
      if (!session.engine.executeCommands([createUpdateRouteMatchCommand(id, match)])) {
        pushNotice('判定方式保存失败，请查看画布通知', 'error');
      }
    },
    [sessionRef],
  );

  const updateRouteText = useCallback(
    (id: string, text: string): boolean => {
      const session = sessionRef.current;
      if (session === null || session.engine.isReadOnly()) {
        pushNotice('画布只读，无法编辑路由规则', 'warning');
        return false;
      }
      const ok = session.engine.executeCommands([createUpdateRouteTextCommand(id, text)]);
      if (!ok) pushNotice('路由规则保存失败，请查看画布通知', 'error');
      return ok;
    },
    [sessionRef],
  );

  const updateFetchUrl = useCallback(
    (id: string, url: string): void => {
      const session = sessionRef.current;
      if (session === null || session.engine.isReadOnly()) {
        pushNotice('画布只读，无法修改抓取链接', 'warning');
        return;
      }
      if (!session.engine.executeCommands([createUpdateFetchUrlCommand(id, url)])) {
        pushNotice('抓取链接保存失败，请查看画布通知', 'error');
      }
    },
    [sessionRef],
  );

  return { updateText, updateOutput, updateRouteMatch, updateRouteText, updateFetchUrl };
}
