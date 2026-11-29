/**
 * pdf-session：G3 清理契约（只 destroy loadingTask）与幂等关闭。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPdfSession } from '../../../src/features/reading/pdf-session.ts';

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

void test('close 只调用 loadingTask.destroy，不调用 pdf.destroy，且幂等', async () => {
  let destroyed = 0;
  let pdfDestroyed = 0;
  const pdf = {
    numPages: 1,
    destroy(): void {
      pdfDestroyed += 1;
    },
  };
  const session = createPdfSession({
    load: () =>
      Promise.resolve({
        loadingTask: {
          destroy: () => {
            destroyed += 1;
            return Promise.resolve();
          },
        },
        pdf,
      }),
  });

  assert.equal(await session.open('media://localhost/a.pdf'), pdf);
  await session.close();
  await session.close();

  assert.equal(destroyed, 1);
  assert.equal(pdfDestroyed, 0);
});

void test('关闭后 open 拒绝', async () => {
  const session = createPdfSession({
    load: () => Promise.resolve({ loadingTask: { destroy: () => Promise.resolve() }, pdf: {} }),
  });
  await session.close();
  await assert.rejects(() => session.open('media://localhost/a.pdf'), /已关闭/);
});

void test('挂起加载期间关闭：加载完成后销毁并拒绝', async () => {
  let destroyed = 0;
  const pending = deferred<{ loadingTask: { destroy(): Promise<void> }; pdf: { id: string } }>();
  const session = createPdfSession({ load: () => pending.promise });

  const opening = session.open('media://localhost/a.pdf');
  await session.close();
  pending.resolve({
    loadingTask: {
      destroy: () => {
        destroyed += 1;
        return Promise.resolve();
      },
    },
    pdf: { id: 'late' },
  });

  await assert.rejects(() => opening, /已关闭/);
  assert.equal(destroyed, 1);
});

void test('重复 open 先销毁上一份任务', async () => {
  let destroyed = 0;
  const session = createPdfSession({
    load: (url) =>
      Promise.resolve({
        loadingTask: {
          destroy: () => {
            destroyed += 1;
            return Promise.resolve();
          },
        },
        pdf: { url },
      }),
  });
  await session.open('media://localhost/a.pdf');
  await session.open('media://localhost/b.pdf');
  assert.equal(destroyed, 1);
  await session.close();
  assert.equal(destroyed, 2);
});