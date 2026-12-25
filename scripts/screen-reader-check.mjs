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

// A screen reader can stop answering. Every call gets a limit, so the log names the step that stopped instead of the job timing out.
const limit = (label, ms, promise) => {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: no answer in ${ms / 1000} s`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

const browser = await (mac ? webkit : chromium).launch({ headless: false });
const page = await browser.newPage();
await page.goto(PAGE);
await page.locator('article.card').first().waitFor({ timeout: 90_000 });
let missing = WANT;
let stopped = '';
try {
  await limit('start', 60_000, reader.start({ capture: true }));
  console.log((mac ? 'VoiceOver' : 'NVDA') + ' said, in order:');
  await page.bringToFront();
  await page.locator('a.skip').focus();
  if (mac) await limit('interact', 30_000, reader.interact());
  const heard = [];
  const deadline = Date.now() + 6 * 60_000;
  for (let i = 0; i < 90 && missing.length && Date.now() < deadline; i++) {
    await limit('next', 30_000, reader.next());
    const said = await limit('lastSpokenPhrase', 30_000, reader.lastSpokenPhrase());
    heard.push(said);
    if (said) console.log('  ' + said.replace(/\s+/g, ' ').slice(0, 160));
    missing = WANT.filter((w) => !heard.some((h) => w.test(h)));
  }
} catch (e) {
  stopped = e.message;
} finally {
  await limit('stop', 30_000, reader.stop()).catch((e) => console.log(e.message));
  await limit('close', 30_000, browser.close()).catch((e) => console.log(e.message));
}
if (stopped) console.log('  stopped early: ' + stopped);
for (const w of WANT) console.log((missing.includes(w) ? '  FAIL ' : '  ok   ') + 'announced: ' + w.source);
console.log('SCREEN READER RESULT: ' + (!missing.length ? 'PASS' : stopped ? 'NO RESULT (the screen reader stopped answering)' : 'FAIL'));
process.exit(missing.length ? 1 : 0);
