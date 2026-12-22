import { test, expect } from '@playwright/test';

test.describe('画布拖拽', () => {
  test('文档树指针拖拽落点生成文档节点', async ({ page }) => {
    await page.goto('/tests/app/canvas/browser-dnd-harness.html');
    const result = page.locator('#result');
    await expect(result).toContainText('DONE', { timeout: 20_000 });

    const raw = (await result.textContent()) ?? '';
    const payload = JSON.parse(raw.replace(/^DONE\s*/, '')) as {
      pass: boolean;
      dragStarted: boolean;
      dropEventSeen: boolean;
      created: { x: number; y: number; docPath: string } | null;
    };
    expect(payload.pass).toBe(true);
    expect(payload.dragStarted).toBe(true);
    expect(payload.dropEventSeen).toBe(true);
    expect(payload.created).toEqual({ x: 120, y: 160, docPath: 'Notes/a.md' });
  });
});