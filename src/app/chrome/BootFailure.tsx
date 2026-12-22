/**
 * 启动失败页（H13）：给出失败原因与「重试」「切换库」两个出口。
 *
 * 库权限损坏/目录不可读时只重试会永远失败；这里直接列出注册表中的库并
 * 调 `library_current` 切到另一个可用库，再重建内核重新启动。
 */
import { useCallback, useState } from 'react';
import { libraryApi } from '../../data/app-api.ts';
import type { LibraryDto } from '../../types/ipc.ts';
import { useCoreSessionStore } from '../stores/core-session-store.ts';

function describeError(error: unknown): string {
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message !== '') return record.message;
    if (typeof record.description === 'string' && record.description !== '') return record.description;
  }
  return error instanceof Error ? error.message : String(error);
}

type PanelState = 'closed' | 'loading' | 'open' | 'error';

export interface BootFailureProps {
  readonly message: string;
  readonly onRetry: () => void;
}

export function BootFailure({ message, onRetry }: BootFailureProps) {
  const [panel, setPanel] = useState<PanelState>('closed');
  const [items, setItems] = useState<readonly LibraryDto[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggleLibraries = useCallback(async (): Promise<void> => {
    if (panel === 'open' || panel === 'loading') {
      setPanel('closed');
      return;
    }
    setError(null);
    setPanel('loading');
    try {
      const list = await libraryApi.list();
      setItems(list);
      setPanel('open');
    } catch (cause) {
      setError(`读取库列表失败：${describeError(cause)}`);
      setPanel('error');
    }
  }, [panel]);

  const switchTo = useCallback(async (item: LibraryDto): Promise<void> => {
    if (item.current || !item.available || busyId !== null) return;
    setBusyId(item.id);
    setError(null);
    try {
      await libraryApi.current({ id: item.id });
      await useCoreSessionStore.getState().rebuildCore();
    } catch (cause) {
      setBusyId(null);
      setError(`切换库失败：${describeError(cause)}`);
    }
  }, [busyId]);

  return (
    <div className="boot-shell">
      <p className="boot-shell__title">Ember 2.0</p>
      <p className="boot-shell__hint">启动失败 · {message}</p>
      <div className="boot-shell__actions">
        <button type="button" className="boot-shell__retry" onClick={onRetry}>
          重试
        </button>
        <button
          type="button"
          className="boot-shell__retry"
          onClick={() => { void toggleLibraries(); }}
          disabled={panel === 'loading' || busyId !== null}
        >
          {panel === 'loading' ? '读取库列表…' : '切换库…'}
        </button>
      </div>
      {panel === 'open' ? (
        <div className="boot-shell__libraries" role="list" aria-label="选择要切换的知识库">
          {items.length === 0 ? (
            <p className="boot-shell__hint">没有已登记的库，请修复当前库或重新添加库。</p>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="listitem"
                className="boot-shell__library"
                disabled={item.current || !item.available || busyId !== null}
                title={item.available ? item.path : `目录不存在：${item.path}`}
                onClick={() => { void switchTo(item); }}
              >
                <span className="boot-shell__library-name">{item.name}</span>
                <span className="boot-shell__library-path">
                  {busyId === item.id
                    ? '切换中…'
                    : item.current
                      ? '当前库（启动失败）'
                      : item.available
                        ? item.path
                        : '目录不存在'}
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}
      {error !== null ? (
        <p className="boot-shell__hint boot-shell__error" role="alert">{error}</p>
      ) : null}
    </div>
  );
}
