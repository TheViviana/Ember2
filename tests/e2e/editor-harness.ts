/**
 * E2E 回归页：编辑器保存与冲突（由 tests/e2e/editor-save-conflict.spec.ts 驱动）。
 *
 * 以最小 EditorHost 宿主挂载真实 EditorView（CodeMirror 6），验证：
 * 输入 → writeBack → 自动保存三态；模拟外部修改 → 冲突横幅 → 保留本地 / 重新加载。
 */
import { createElement, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { EditorView } from '../../src/editor/EditorView.tsx';
import type {
  EditorConflictChoice,
  EditorDocSnapshot,
  EditorHost,
} from '../../src/editor/host.ts';

const INITIAL_TEXT = '# E2E 文档\n\n初始正文。\n';
const DISK_TEXT = '# 磁盘版本\n\n外部修改后的正文。\n';
const SAVE_DEBOUNCE_MS = 500;
const SAVE_WRITE_MS = 250;

export interface HarnessLogEntry {
  readonly type: string;
  readonly path?: string;
  readonly text?: string;
  readonly choice?: string;
}

interface HarnessApi {
  readonly log: HarnessLogEntry[];
  simulateExternal(): void;
}

declare global {
  interface Window {
    __emberE2e?: HarnessApi;
  }
}

function EditorHarness(): ReturnType<typeof createElement> {
  const [doc, setDoc] = useState<EditorDocSnapshot>({
    path: 'Notes/e2e.md',
    text: INITIAL_TEXT,
    dirty: false,
    saving: false,
    externalKind: null,
    errorMessage: null,
  });
  const logRef = useRef<HarnessLogEntry[]>([]);
  const timerRef = useRef<number | null>(null);

  function clearTimer(): void {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function scheduleSave(): void {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      setDoc((prev) => ({ ...prev, saving: true, dirty: true }));
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setDoc((prev) => ({ ...prev, saving: false, dirty: false }));
        logRef.current.push({ type: 'saved' });
      }, SAVE_WRITE_MS);
    }, SAVE_DEBOUNCE_MS);
  }

  function simulateExternal(): void {
    setDoc((prev) => ({ ...prev, dirty: true, externalKind: 'updated', errorMessage: null }));
  }

  useEffect(() => {
    window.__emberE2e = {
      log: logRef.current,
      simulateExternal: () => {
        setDoc((prev) => ({ ...prev, dirty: true, externalKind: 'updated', errorMessage: null }));
      },
    };
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      delete window.__emberE2e;
    };
  }, []);

  const host: EditorHost = {
    writeBack(windowId, text) {
      logRef.current.push({ type: 'writeBack', path: windowId, text });
      setDoc((prev) => ({ ...prev, text, dirty: true, errorMessage: null }));
      scheduleSave();
    },
    resolveConflict(path, choice: EditorConflictChoice) {
      logRef.current.push({ type: 'resolveConflict', path, choice });
      clearTimer();
      if (choice === 'reload') {
        setDoc((prev) => ({
          ...prev,
          text: DISK_TEXT,
          dirty: false,
          saving: false,
          externalKind: null,
          errorMessage: null,
        }));
      } else {
        setDoc((prev) => ({
          ...prev,
          dirty: false,
          saving: false,
          externalKind: null,
          errorMessage: null,
        }));
      }
      return Promise.resolve();
    },
    requestCloseWindow() {
      logRef.current.push({ type: 'requestCloseWindow' });
    },
    requestAcceptDeletion() {
      logRef.current.push({ type: 'requestAcceptDeletion' });
    },
    reportNotice(message) {
      logRef.current.push({ type: 'notice', text: message });
    },
    resolveFileReference() {
      return Promise.resolve(null);
    },
  };

  return createElement(
    'div',
    { style: { height: '100vh', display: 'flex', flexDirection: 'column' } },
    createElement(
      'div',
      { style: { padding: '6px 12px', display: 'flex', gap: '8px', alignItems: 'center' } },
      createElement('button', { id: 'simulate-external', type: 'button', onClick: simulateExternal }, '模拟外部修改'),
      createElement('span', { id: 'harness-state' }, JSON.stringify({ dirty: doc.dirty, saving: doc.saving, external: doc.externalKind })),
    ),
    createElement(
      'div',
      { style: { flex: '1 1 auto', minHeight: '0' } },
      createElement(EditorView, {
        windowId: 'e2e-window',
        loadState: 'ready',
        doc,
        loadError: null,
        host,
        actions: [],
        libraryName: 'E2E 库',
        documentTitle: 'e2e.md',
      }),
    ),
  );
}

const container = document.querySelector<HTMLDivElement>('#root');
if (container === null) throw new Error('缺少 #root');
const root = createRoot(container);
flushSync(() => {
  root.render(createElement(EditorHarness));
});