/**
 * PDF.js 文档会话（零 React / 零 IPC）。
 *
 * 清理契约（G3）：只调用 `loadingTask.destroy()`，它负责释放 worker 与文档；
 * 不调用 `pdf.destroy()`（PDF.js 6.x 没有可靠的公开销毁语义，重复销毁会抛错）。
 */

export interface PdfLoadingTask {
  destroy(): Promise<void>;
}

export interface PdfSessionDeps<TPdf> {
  load(url: string): Promise<{ loadingTask: PdfLoadingTask; pdf: TPdf }>;
}

export interface PdfSession<TPdf> {
  open(url: string): Promise<TPdf>;
  close(): Promise<void>;
}

export function createPdfSession<TPdf>(deps: PdfSessionDeps<TPdf>): PdfSession<TPdf> {
  let current: { loadingTask: PdfLoadingTask; pdf: TPdf } | null = null;
  let closed = false;

  async function closeCurrent(): Promise<void> {
    if (current === null) return;
    const task = current.loadingTask;
    current = null;
    await task.destroy();
  }

  return {
    async open(url: string): Promise<TPdf> {
      if (closed) throw new Error('PDF 会话已关闭');
      await closeCurrent();
      const loaded = await deps.load(url);
      if (closed) {
        await loaded.loadingTask.destroy();
        throw new Error('PDF 会话已关闭');
      }
      current = loaded;
      return loaded.pdf;
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await closeCurrent();
    },
  };
}