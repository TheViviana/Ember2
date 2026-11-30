/**
 * 选区相关的轻量节流器。
 *
 * 拖动选择时 CodeMirror / 原生 selectionchange 会按指针频率触发；动作浮层的位置
 * 与文本收集（coordsAtPos、selection.toString）不必每帧都算，停顿后再更新即可。
 */
export interface DebouncedTask {
  (run: () => void): void;
  readonly cancel: () => void;
}

export function createDebouncer(delay = 120): DebouncedTask {
  let timer: number | null = null;

  const task = ((run: () => void): void => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      run();
    }, delay);
  }) as DebouncedTask;

  const cancel = (): void => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };

  return Object.assign(task, { cancel });
}