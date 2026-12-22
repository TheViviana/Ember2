import { test, expect } from '@playwright/test';

interface ReaderResult {
  readonly ready: boolean;
  readonly selections: readonly {
    readonly page: number;
    readonly quote: string;
    readonly rects: readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number }[];
  }[];
  readonly warnings: readonly string[];
}

test.describe('PDF 阅读器', () => {
  test('渲染页面与文本层、显示既有高亮，选区回调生成新标注', async ({ page }) => {
    await page.goto('/tests/e2e/reader-harness.html');

    const pageEl = page.locator('[data-page="1"]');
    await expect(pageEl).toBeVisible();
    await expect(pageEl.locator('canvas')).toBeVisible();
    await expect(pageEl.locator('.textLayer')).toContainText('Ember reader', { timeout: 20_000 });

    const highlights = pageEl.locator('div[aria-hidden="true"] > span');
    await expect(highlights).toHaveCount(1);

    await page.evaluate(() => {
      window.__emberReaderE2e?.selectText();
    });
    await expect
      .poll(
        async () => ((await page.locator('#result').textContent()) ?? '').includes('"selections":[{"page"'),
        { timeout: 10_000 },
      )
      .toBe(true);

    const raw = (await page.locator('#result').textContent()) ?? '{}';
    const result = JSON.parse(raw) as ReaderResult;
    expect(result.ready).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.selections).toHaveLength(1);
    expect(result.selections[0]?.page).toBe(1);
    expect(result.selections[0]?.quote).toContain('Ember reader');
    const rects = result.selections[0]?.rects.length ?? 0;
    expect(rects).toBeGreaterThan(0);
    // 既有 1 个高亮 + 本次选区的每个归一化矩形各 1 个高亮块
    await expect(highlights).toHaveCount(1 + rects);
  });
});