import { test, expect } from '@playwright/test';

test.describe('编辑器保存与冲突', () => {
  test('输入写回 → 未保存 → 已保存 → 冲突横幅 → 保留本地 / 重新加载', async ({ page }) => {
    await page.goto('/tests/e2e/editor-harness.html');

    const editor = page.locator('.cm-content');
    await expect(editor).toBeVisible();
    const phase = page.locator('[title="保存状态"]');
    await expect(phase).toHaveText('已保存');

    // 输入 → writeBack → 未保存 → 自动保存完成
    await editor.click();
    await page.keyboard.type(' E2E append');
    await expect(phase).toHaveText('未保存');
    await expect(phase).toHaveText('已保存', { timeout: 10_000 });

    const logAfterSave = await page.evaluate(() => window.__emberE2e?.log ?? []);
    const writeBacks = logAfterSave.filter((entry) => entry.type === 'writeBack');
    expect(writeBacks.length).toBeGreaterThan(0);
    expect(writeBacks.at(-1)?.path).toBe('e2e-window');
    expect(writeBacks.at(-1)?.text).toContain('E2E append');

    // 外部修改 → 冲突横幅
    await page.locator('#simulate-external').click();
    const banner = page.getByRole('alert');
    await expect(banner).toContainText('磁盘内容已被外部修改');
    await expect(phase).toHaveText('有冲突');

    // 保留本地：外部冲突解除，编辑内容保留
    await banner.getByRole('button', { name: '保留本地' }).click();
    await expect(phase).toHaveText('已保存');
    await expect(banner).toHaveCount(0);
    await expect(editor).toContainText('E2E append');

    // 再次外部修改 → 重新加载：正文切换为磁盘版本
    await editor.click();
    await page.keyboard.type(' reload');
    await page.locator('#simulate-external').click();
    await expect(banner).toContainText('磁盘内容已被外部修改');
    await banner.getByRole('button', { name: '重新加载' }).click();
    await expect(phase).toHaveText('已保存');
    await expect(banner).toHaveCount(0);
    await expect(editor).toContainText('外部修改后的正文');
    await expect(editor).not.toContainText('reload');

    const finalLog = await page.evaluate(() => window.__emberE2e?.log ?? []);
    const choices = finalLog
      .filter((entry) => entry.type === 'resolveConflict')
      .map((entry) => entry.choice);
    expect(choices).toEqual(['overwrite', 'reload']);
  });
});