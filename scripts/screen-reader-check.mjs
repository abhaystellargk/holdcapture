#!/usr/bin/env node
// Reads the page with a real screen reader (VoiceOver on macOS, NVDA on Windows) and checks what it says out loud.
// Run by .github/workflows/platforms.yml, which installs Guidepup and Playwright for it. Exit code 0 = everything was announced.
import { nvda, voiceOver } from '@guidepup/guidepup';
import { chromium, webkit } from '@playwright/test';

const PAGE = process.env.PAGE_URL || 'https://abhaystellargk.github.io/holdcapture/';
const mac = process.platform === 'darwin';
const reader = mac ? voiceOver : nvda;
// one phrase per thing a blind visitor needs to find: page title, section, choice, slider value, action
const WANT = [/Hold ?Capture/, /Run a live payment/, /What happens after the hold/, /The guest checks out/, /The hotel disappears/, /Final bill/, /Run demo payment/];

const browser = await (mac ? webkit : chromium).launch({ headless: false });
const page = await browser.newPage();
await page.goto(PAGE);
await page.locator('article.card').first().waitFor({ timeout: 90_000 });
let missing = WANT;
await reader.start({ capture: true });
try {
  await page.bringToFront();
  await page.locator('a.skip').focus();
  if (mac) await reader.interact();
  const heard = [];
  for (let i = 0; i < 90 && missing.length; i++) {
    await reader.next();
    heard.push(await reader.lastSpokenPhrase());
    missing = WANT.filter((w) => !heard.some((h) => w.test(h)));
  }
  console.log((mac ? 'VoiceOver' : 'NVDA') + ' said, in order:');
  for (const h of heard) if (h) console.log('  ' + h.replace(/\s+/g, ' ').slice(0, 160));
} finally {
  await reader.stop();
  await browser.close();
}
for (const w of WANT) console.log((missing.includes(w) ? '  FAIL ' : '  ok   ') + 'announced: ' + w.source);
console.log('SCREEN READER RESULT: ' + (missing.length ? 'FAIL' : 'PASS'));
process.exit(missing.length ? 1 : 0);
