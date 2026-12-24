// Auto-refresh on a slow connection: refreshes must not overlap, duplicate cards or blank the list.
import { test, expect } from '@playwright/test';

test('auto-refresh on a slow RPC never duplicates or drops payment cards', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Load latest demo run' }).click();
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  const total = await page.locator('article.card').count();
  await page.route('https://soroban-testnet.stellar.org/**', async (r) => { await new Promise((ok) => setTimeout(ok, 600)); await r.continue(); });
  await page.getByLabel('Refresh every 5 seconds').check();
  const counts = await page.evaluate(async () => {
    const seen: { cards: number; distinct: number }[] = [];
    const end = Date.now() + 25_000;
    while (Date.now() < end) {
      const ids = [...document.querySelectorAll('article.card h3')].map((h) => h.id);
      seen.push({ cards: ids.length, distinct: new Set(ids).size });
      await new Promise((ok) => setTimeout(ok, 100));
    }
    return seen;
  });
  // other tests may add real payments to this contract meanwhile, so the list may grow, but never shrink or repeat
  expect(counts.filter((c) => c.cards < total || c.cards !== c.distinct)).toEqual([]);
});
