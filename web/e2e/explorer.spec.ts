import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const NO_LINK_TAB = 'WebKit does not move focus to links with Tab by default (a browser setting)';
const latest = JSON.parse(readFileSync(new URL(process.env.E2E_URL ? '../hosted/latest.json' : '../../deployments/latest.json', import.meta.url), 'utf8'));
const scenesInRun = [...new Set((latest.txs || []).map((t: any) => t.scene))].sort() as string[];
const ALLOWED = new Set([new URL(process.env.E2E_URL || 'http://127.0.0.1:4173').host, 'soroban-testnet.stellar.org', 'horizon-testnet.stellar.org', 'friendbot.stellar.org']);

test('loads the latest demo run and shows one card per scene, with explorer links', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Load latest demo run' }).click();
  await expect(page.getByRole('status')).toContainText(/Loaded \d+ payments?/);
  await expect(page.getByLabel('Contract ID')).toHaveValue(latest.contractId);
  for (const s of scenesInRun) await expect(page.getByRole('heading', { level: 3, name: new RegExp('Scene ' + s + ':') }).first()).toBeVisible();
  const links = page.locator('ol.timeline a[href^="https://stellar.expert/explorer/testnet/tx/"]');
  expect(await links.count()).toBeGreaterThan(5);
  await expect(links.first()).toHaveAttribute('rel', 'noopener noreferrer');
});

test('keyboard only: skip link, type a contract ID, Enter loads it', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_LINK_TAB);
  await page.goto('./');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  const id = page.getByLabel('Contract ID');
  for (let i = 0; i < 15 && !(await id.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(id).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(latest.contractId);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText(/Loaded \d+ payments?/);
});

test('an invalid contract ID is announced and focus returns to the field', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Contract ID').fill('not-a-contract');
  await page.getByRole('button', { name: 'Load contract' }).click();
  await expect(page.getByRole('status')).toContainText('not a contract ID');
  await expect(page.getByLabel('Contract ID')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Contract ID')).toBeFocused();
});

test('axe: no WCAG 2.1 A/AA violations (incl. colour contrast) before and after loading', async ({ page }) => {
  await page.goto('./');
  const before = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(before.violations.map((v) => v.id + ': ' + v.nodes.length)).toEqual([]);
  await page.getByRole('button', { name: 'Load latest demo run' }).click();
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  const after = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(after.violations.map((v) => v.id + ': ' + v.nodes.length)).toEqual([]);
});

test('privacy: only this origin and Stellar testnet endpoints are contacted; CSP present; no cookies or storage', async ({ page, context }) => {
  const hosts = new Set<string>();
  page.on('request', (r) => hosts.add(new URL(r.url()).host));
  await page.goto('./');
  await page.getByRole('button', { name: 'Load latest demo run' }).click();
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  for (const h of hosts) expect(ALLOWED.has(h), 'unexpected host ' + h).toBe(true);
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test('demo mode: one click on a fresh page runs authorize 5.00 -> capture 2.00 -> void and shows the balances', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('./');
  await page.getByRole('button', { name: 'Run demo payment' }).click();
  const log = page.getByRole('list', { name: 'Demo progress' });
  await expect(log).toContainText('Done. Reloading', { timeout: 200_000 });
  await expect(log).not.toContainText('Demo stopped');
  const rows = await page.locator('#demo-balances tbody tr').allInnerTexts();
  expect(rows.map((r) => r.split(/\s*\t\s*/))).toEqual([
    ['Start', '10.00', '0.00', '0.00'], ['5.00 held', '5.00', '5.00', '0.00'],
    ['2.00 charged', '5.00', '3.00', '2.00'], ['Rest returned', '8.00', '0.00', '2.00'],
  ]);
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  const card = page.locator('article.card').filter({ hasText: 'Captured 2.00' }).filter({ hasText: 'Voided to payer: 3.00' }).filter({ hasText: 'Your payment' });
  await expect(card).toContainText('captured, rest voided');
  await expect(page.locator('article.card').first()).toContainText('Your payment');
});

test('every enabled control is reachable with Tab and has an accessible name', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_LINK_TAB);
  await page.goto('./');
  await page.getByRole('button', { name: 'Load latest demo run' }).click();
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  const controls = await page.locator('a[href], summary, button:not([disabled]), input:not([disabled]):not([type=radio]:not(:checked))').evaluateAll((els) =>
    els.filter((e) => (e as HTMLElement).offsetParent !== null && (e.tagName === 'SUMMARY' || !e.closest('details:not([open])'))).map((e) => (e as HTMLElement).outerHTML.slice(0, 80)));
  await page.locator('body').focus();
  const seen = new Set<string>();
  for (let i = 0; i < controls.length + 5; i++) {
    await page.keyboard.press('Tab');
    const html = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.outerHTML.slice(0, 80) || '');
    seen.add(html);
  }
  const missing = controls.filter((c) => !seen.has(c));
  expect(missing).toEqual([]);
  for (const role of ['button', 'textbox', 'checkbox', 'link'] as const) {
    for (const el of await page.getByRole(role).all()) {
      const name = await el.evaluate((e) => (e as HTMLElement).getAttribute('aria-label') || (e as HTMLInputElement).labels?.[0]?.textContent || e.textContent || '');
      expect(name.trim().length, role + ' without a name').toBeGreaterThan(0);
    }
  }
});

test('the published run still shows after the RPC has forgotten its events', async ({ page }) => {
  const saved = readFileSync(new URL('../hosted/latest.json', import.meta.url), 'utf8');
  await page.route('**/latest.json', (r) => r.fulfill({ contentType: 'application/json', body: saved }));
  await page.route('https://soroban-testnet.stellar.org/**', async (r) => {
    const req = r.request().postDataJSON();
    if (req?.method !== 'getEvents') return r.continue();
    await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { events: [], latestLedger: 1 } }) });
  });
  await page.goto('./');
  for (const s of 'ABCDE') await expect(page.getByRole('heading', { level: 3, name: new RegExp('Scene ' + s + ':') }).first()).toBeVisible();
});

test('a payment can start while the list below is still loading, and also when it cannot load', async ({ page }) => {
  await page.route('https://soroban-testnet.stellar.org/**', async (r) => {
    if (r.request().postDataJSON()?.method === 'getHealth') return r.abort();
    await r.continue();
  });
  await page.goto('./');
  await expect(page.getByRole('status')).toContainText('Could not load the contract');
  await expect(page.getByRole('button', { name: 'Run demo payment' })).toBeEnabled();
  await page.unroute('https://soroban-testnet.stellar.org/**');
  await page.route('https://soroban-testnet.stellar.org/**', () => {}); // never answers
  await page.reload();
  await expect(page.getByRole('status')).toContainText('Loading');
  await expect(page.getByRole('button', { name: 'Run demo payment' })).toBeEnabled();
});

test('a long history is shown 10 payments at a time, newest after the scenes, and "Show more" adds the next 10', async ({ page }) => {
  const saved = JSON.parse(readFileSync(new URL('../hosted/latest.json', import.meta.url), 'utf8'));
  const extra = Array.from({ length: 25 }, (_, i) => ({ type: 'authorized', id: (i + 1).toString(16).padStart(2, '0').padEnd(64, '0'), amount: '50000000', ledger: 9_000_000 + i, txHash: (i + 1).toString(16).padStart(64, 'f') }));
  await page.route('**/latest.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...saved, events: [...saved.events, ...extra] }) }));
  await page.route('https://soroban-testnet.stellar.org/**', async (r) => {
    const req = r.request().postDataJSON();
    if (req?.method !== 'getEvents') return r.continue();
    await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { events: [], latestLedger: 1 } }) });
  });
  await page.goto('./');
  const cards = page.locator('article.card');
  await expect(cards).toHaveCount(10);
  const total = new Set(saved.events.map((e: any) => e.id)).size + 25;
  await expect(cards.first()).toContainText('Scene A');
  await expect(cards.locator('h3').filter({ hasText: /^Payment/ }).first()).toContainText('Payment ' + total);
  const more = page.getByRole('button', { name: /^Show \d+ more/ });
  await expect(more).toHaveText('Show 10 more (10 of ' + total + ' shown)');
  await more.click();
  await expect(cards).toHaveCount(20);
  await expect(cards.nth(10).locator('h3')).toBeFocused();
  for (let shown = 20; shown < total; shown += 10) await more.click().then(() => expect(cards).toHaveCount(Math.min(shown + 10, total)));
  await expect(more).toBeHidden();
  const ids = await cards.locator('h3').evaluateAll((els) => els.map((e) => e.id));
  expect(new Set(ids).size).toBe(total);
});

// 320 px is what 400% zoom leaves of a 1280 px window (WCAG 1.4.10); 640 px is 200% zoom
for (const width of [320, 375, 640]) {
  test('at ' + width + ' px wide the page does not scroll sideways and passes axe', async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('./');
    await expect(page.getByRole('status')).toContainText(/Loaded/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations).toEqual([]);
  });
}

test('keyboard focus is visible on every kind of control, also in high contrast mode', async ({ page, browserName }) => {
  for (const forcedColors of ['none', 'active'] as const) {
    if (forcedColors === 'active' && browserName === 'webkit') continue; // WebKit has no forced-colours mode
    await page.emulateMedia({ forcedColors });
    await page.goto('./');
    for (const [name, control] of [['button', page.getByRole('button', { name: 'Load latest demo run' })], ['field', page.getByRole('textbox').first()], ['radio', page.getByRole('radio').first()]] as const) {
      await page.keyboard.press('Tab'); // the browser now shows focus as it does for keyboard users
      await control.focus();
      const outline = await control.evaluate((e) => { const c = getComputedStyle(e); return { style: c.outlineStyle, width: parseFloat(c.outlineWidth) }; });
      expect(outline.style, name + ', forced colours ' + forcedColors).not.toBe('none');
      expect(outline.width, name).toBeGreaterThanOrEqual(2);
    }
  }
});

/** done: held by the contract, paid to the receiver, with the payer. */
async function run(page: any, option: RegExp, done: string[]) {
  await page.getByRole('radio', { name: option }).check();
  await page.getByRole('button', { name: 'Run demo payment' }).click();
  const log = page.getByRole('list', { name: 'Demo progress' });
  await expect(log).toContainText(/Done\. Reloading|Demo stopped/, { timeout: 150_000 });
  await expect(log).not.toContainText('Demo stopped');
  await expect(page.locator('#money-amounts dd')).toHaveText(done);
  await expect(page.getByRole('button', { name: 'Run demo payment' })).toBeEnabled();
  return log;
}

test('demo mode: cheating is blocked four times, then a second run with another bill reuses the accounts', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('./');
  const log = await run(page, /tries to cheat/, ['0.00', '0.00', '5.00']);
  for (const e of ['ExceedsCapturable', 'NotFound', 'FeeOutOfBounds', 'HostAuthError']) await expect(log).toContainText(e);
  await page.getByRole('radio', { name: /guest checks out/ }).check();
  await page.getByRole('slider', { name: 'Final bill' }).fill('5');
  await expect(page.locator('#bill-out')).toHaveText('charge 5.00, return 0.00');
  await run(page, /guest checks out/, ['0.00', '5.00', '0.00']);
  await expect(log).toContainText('Same throwaway accounts');
});

test('demo mode: an AI agent pays by use through the real x402 code, and over-limit tries and a used payment are refused', async ({ page }) => {
  test.setTimeout(240_000);
  const hosts = new Set<string>();
  page.on('request', (r) => hosts.add(new URL(r.url()).host));
  await page.goto('./');
  await page.getByRole('radio', { name: /AI agent pays by use/ }).check();
  await expect(page.locator('#bill-row')).toBeHidden();
  await expect(page.locator('#units-out')).toHaveText('10 units: charge 0.137, return 0.363');
  const log = await run(page, /AI agent pays by use/, ['0.00', '0.137', '0.363']);
  await expect(log).toContainText('402 Payment Required');
  await expect(log).toContainText('The API delivered the result');
  await expect(log).toContainText('Blocked: the same payment sent a second time (AlreadyCollected)');
  await expect(log).toContainText('Blocked: the API tries to charge 0.60 from the 0.50 hold (ExceedsCapturable)');
  await expect(log).toContainText('Blocked: a pricier API asks to hold 2.00');
  await expect(page.locator('#demo-balances thead')).toContainText('Agent');
  const rows = await page.locator('#demo-balances tbody tr').allInnerTexts();
  expect(rows.map((r) => r.split(/\s*\t\s*/))).toEqual([
    ['Start', '10.00', '0.00', '0.00'], ['0.50 held', '9.50', '0.50', '0.00'],
    ['0.137 charged', '9.50', '0.363', '0.137'], ['Rest returned', '9.863', '0.00', '0.137'],
  ]);
  for (const h of hosts) expect(ALLOWED.has(h), 'unexpected host ' + h).toBe(true);
});

test('opening a payment reads its state from the contract, and a refresh keeps it open', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  const card = page.locator('article.card').first();
  await card.locator('summary').click();
  await expect(card).toContainText(/On-chain state: capturable 0\.00, refundable \d/);
  await page.getByLabel('Refresh every 5 seconds').check();
  await page.waitForTimeout(8_000);
  await expect(card.locator('details')).toHaveAttribute('open', '');
});

test("loading another contract removes the previous contract's payments at once", async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  await page.getByLabel('Contract ID').fill('CCDN4GEQITUZQWJDF2CLPIVNJMPIFAF37UE4UJGJWUILH3DDHCKGQ4BM');
  await page.getByRole('button', { name: 'Load contract' }).click();
  await expect(page.getByRole('heading', { level: 3, name: /Scene/ })).toHaveCount(0, { timeout: 500 });
  await expect(page.getByRole('status')).toContainText(/Loaded/);
});

test('demo mode: when the hotel disappears the guest takes the hold back alone', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('./');
  const log = await run(page, /hotel disappears/, ['0.00', '0.00', '5.00']);
  await expect(page.locator('#bill-row')).toBeHidden();
  await expect(page.locator('#units-row')).toBeHidden();
  await expect(log).toContainText('NotYetExpired');
  await expect(log).toContainText('The guest took the 5.00 back');
  await expect(log).toContainText('tries to charge');
});

test('pressing Run brings the money bar and the log into view, at laptop and phone size', async ({ page }) => {
  await page.route('https://friendbot.stellar.org/**', () => {}); // never answers: only the first seconds matter here
  for (const [width, height] of [[1366, 900], [375, 812]]) {
    await page.setViewportSize({ width, height });
    await page.goto('./');
    await page.getByRole('button', { name: 'Run demo payment' }).click();
    await expect(page.locator('#money-amounts dd')).toHaveText(['–', '–', '–']);
    await expect(page.locator('#money')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('list', { name: 'Demo progress' }).locator('li').first()).toBeInViewport({ ratio: 1 });
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations).toEqual([]);
  }
});

test('demo mode: a busy network ("queue full", TRY_AGAIN_LATER) is waited out, not reported as a failure', async ({ page }) => {
  test.setTimeout(240_000);
  const refused = { simulateTransaction: 0, sendTransaction: 0 };
  await page.route('https://soroban-testnet.stellar.org/**', async (r) => {
    const req = r.request().postDataJSON();
    const method = req?.method as keyof typeof refused;
    if (!(method in refused) || refused[method] >= 6) return r.continue();
    refused[method]++;
    if (refused[method] % 2 === 0) return r.continue(); // every other call, so each kind of step meets a refusal
    const busy = method === 'sendTransaction' ? { result: { status: 'TRY_AGAIN_LATER', hash: '0'.repeat(64), latestLedger: 1, latestLedgerCloseTime: '1' } } : { error: { code: -32603, message: 'preflight queue full; retry later' } };
    await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: req.id, ...busy }) });
  });
  await page.goto('./');
  await run(page, /guest checks out/, ['0.00', '2.00', '3.00']);
  expect(refused).toEqual({ simulateTransaction: 6, sendTransaction: 6 });
});
