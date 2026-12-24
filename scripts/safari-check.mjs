#!/usr/bin/env node
// Drives real Safari on macOS through safaridriver (no extra packages): opens the page, runs one demo payment and reads the result.
// Run by .github/workflows/platforms.yml. PAGE_URL overrides the page. Exit code 0 = every line passed.
import { spawn } from 'node:child_process';

const PAGE = process.env.PAGE_URL || 'https://abhaystellargk.github.io/holdcapture/';
const BASE = 'http://127.0.0.1:4445';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const driver = spawn('safaridriver', ['-p', '4445'], { stdio: 'inherit' });
let session = '';
async function wd(method, path, body) {
  const r = await fetch(BASE + (session ? '/session/' + session : '') + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const { value } = await r.json();
  if (!r.ok) throw new Error(path + ': ' + JSON.stringify(value).slice(0, 300));
  return value;
}
const js = (script) => wd('POST', '/execute/sync', { script, args: [] });
async function until(name, script, seconds) {
  for (let i = 0; i < seconds; i++) {
    if (await js('return Boolean(' + script + ')')) return console.log('  ok   ' + name);
    await sleep(1000);
  }
  throw new Error(name + ': not seen in ' + seconds + ' s; page says: ' + (await js('return document.getElementById("demo-log").textContent')).slice(-300));
}
let code = 1;
try {
  let made;
  for (let i = 0; !made; i++) {
    await sleep(1000);
    made = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }).catch((e) => { if (i > 15) throw e; });
  }
  session = made.sessionId;
  console.log('Safari ' + made.capabilities.browserVersion + ' on ' + made.capabilities.platformName + ', ' + PAGE + ', ' + new Date().toISOString());
  await wd('POST', '/url', { url: PAGE });
  await until('the saved run is shown', 'document.querySelectorAll("article.card").length >= 5', 60);
  await until('the demo button is ready', '!document.getElementById("demo-btn").disabled', 60);
  await js('document.getElementById("demo-btn").click()');
  await until('the demo payment finished', '/Done\\. Reloading/.test(document.getElementById("demo-log").textContent)', 180);
  await until('the bill was charged and the rest returned', '/2\\.00/.test(document.getElementById("money-text").textContent) && /3\\.00/.test(document.getElementById("money-text").textContent)', 5);
  code = 0;
} catch (e) {
  console.error('  FAIL ' + e.message);
} finally {
  if (session) await wd('DELETE', '').catch(() => {});
  driver.kill();
}
console.log('SAFARI RESULT: ' + (code ? 'FAIL' : 'PASS'));
process.exit(code);
