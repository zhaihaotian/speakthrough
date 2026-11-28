import { expect, test } from '@playwright/test';

// A time link on the report scrolls the report's own list, never the app frame: the frame is
// overflow: clip, and the jump asks for the nearest scroller only. Before the fix, at phone width
// the jump pushed the top bar 19 px off the screen (hidden screen-reader text below the fold gave
// the frame something to scroll).

for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`report time link keeps the top bar in place at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/?demo=report');
    await page.locator('.rp-demotoggle').click();
    await page.getByRole('button', { name: 'report A' }).click();
    const link = page.locator('.rp-tlink', { hasText: '05:10' }).first();
    await link.click();
    await expect(page.locator('[aria-current="true"]')).toContainText('05:10');
    const after = await page.evaluate(() => ({
      app: document.querySelector('.app')?.scrollTop ?? -1,
      bar: document.querySelector('.appbar')?.getBoundingClientRect().top ?? -1,
      doc: document.scrollingElement?.scrollTop ?? -1,
      view: document.querySelector('.view')?.scrollTop ?? -1,
    }));
    expect(after.app).toBe(0);
    expect(after.bar).toBe(0);
    expect(after.doc).toBe(0);
    expect(after.view).toBeGreaterThan(0);
  });
}
