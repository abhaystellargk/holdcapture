import './polyfill';
import { reduce, sceneOf, sceneTitle, units, isContractId } from './reducer.js';
import { fetchEvents, getState, loadLatest, loadWasm } from './explorer';
import { runDemo } from './demo-mode';
import * as freighter from './freighter';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $<HTMLParagraphElement>('status');
const input = $<HTMLInputElement>('contract-id');
const payments = $<HTMLDivElement>('payments');
const demoBtn = $<HTMLButtonElement>('demo-btn');
const useFreighter = $<HTMLInputElement>('use-freighter');
const demoLog = $<HTMLOListElement>('demo-log');
let current: { contractId: string; txs: any[]; latest: any | null } | null = null;
let timer: number | undefined;

function status(text: string, error = false) {
  statusEl.textContent = text;
  statusEl.className = error ? 'error' : '';
}
function el(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}
function txLink(hash: string, text?: string) {
  return el('a', { href: 'https://stellar.expert/explorer/testnet/tx/' + hash, target: '_blank', rel: 'noopener noreferrer' }, text || hash.slice(0, 10) + '…');
}

async function load(contractId: string, latest: any | null, quiet = false) {
  if (!isContractId(contractId)) {
    status('That is not a contract ID: it must start with C and have 56 characters.', true);
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  input.removeAttribute('aria-invalid');
  if (!quiet) status('Loading events for ' + contractId.slice(0, 8) + '…');
  const txs = latest ? [...(latest.txs || [])] : [];
  current = { contractId, txs, latest };
  try {
    const events = await fetchEvents(contractId);
    const list = reduce(events);
    renderSummary(contractId, latest, list.length);
    payments.replaceChildren();
    $<HTMLParagraphElement>('pay-empty').hidden = list.length > 0;
    if (!list.length) $<HTMLParagraphElement>('pay-empty').textContent = 'No HoldCapture events found for this contract in the RPC retention window (about 7 days).';
    let n = 0;
    for (const p of list) payments.append(await renderPayment(contractId, p, sceneOf(p, txs), ++n));
    demoBtn.disabled = false;
    if (!quiet) status('Loaded ' + list.length + ' payment' + (list.length === 1 ? '' : 's') + ' from ' + events.length + ' events.');
  } catch (e: any) {
    status('Could not load the contract: ' + (e && e.message ? e.message : e), true);
  }
}

function renderSummary(contractId: string, latest: any | null, count: number) {
  const dl = $<HTMLDListElement>('summary-dl');
  dl.replaceChildren();
  const add = (k: string, v: Node | string) => dl.append(el('dt', {}, k), el('dd', {}, v));
  add('Contract', el('a', { href: 'https://stellar.expert/explorer/testnet/contract/' + contractId, target: '_blank', rel: 'noopener noreferrer', class: 'mono' }, contractId));
  if (latest && latest.contractId === contractId) {
    add('Source', 'last node demo.mjs run, ' + latest.at);
    add('Token', el('span', { class: 'mono' }, latest.tokenId));
  }
  add('Payments', String(count));
  $<HTMLElement>('summary').hidden = false;
}

async function renderPayment(contractId: string, p: any, scene: string[], n: number) {
  const title = sceneTitle(scene, n);
  const hid = 'pay-' + p.id.slice(0, 12);
  const card = el('article', { class: 'card', 'aria-labelledby': hid });
  card.append(el('h3', { id: hid }, title, el('span', { class: 'badge' }, p.status)));
  card.append(el('p', { class: 'mono help' }, 'id ' + p.id));
  const t = el('table');
  t.append(el('caption', { class: 'help' }, 'Amounts in TUSDC'));
  const head = el('tr', {}, ...['held', 'captured', 'fees', 'released', 'refunded', 'still held', 'refundable'].map((h) => el('th', { scope: 'col' }, h)));
  const row = el('tr', {}, ...[p.held, p.captured, p.fees, p.released, p.refunded, p.capturable, p.refundable].map((v) => el('td', {}, units(v))));
  t.append(head, row);
  card.append(t);
  try {
    const st: any = await getState(contractId, p.id);
    if (st) card.append(el('p', { class: 'help' }, 'On-chain state: capturable ' + units(st.capturable) + ', refundable ' + units(st.refundable) + ', fee paid ' + units(st.fee_paid)));
  } catch { /* state is optional */ }
  const ol = el('ol', { class: 'timeline', 'aria-label': 'Timeline' });
  for (const e of p.timeline) {
    const what = e.type === 'authorized' ? 'Hold placed: ' + units(e.amount)
      : e.type === 'captured' ? 'Captured ' + units(e.amount) + ' (fee ' + units(e.fee || 0n) + ')'
      : e.type === 'released' ? (e.byPayer ? 'Reclaimed by payer: ' : 'Voided to payer: ') + units(e.amount)
      : 'Refunded ' + units(e.amount);
    ol.append(el('li', {}, what + ', ledger ' + e.ledger + ' ', txLink(e.txHash, 'tx ' + e.txHash.slice(0, 8) + '…')));
  }
  card.append(ol);
  return card;
}

$<HTMLFormElement>('load-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  load(input.value.trim(), current && current.latest && current.latest.contractId === input.value.trim() ? current.latest : null);
});
$<HTMLButtonElement>('latest-btn').addEventListener('click', async () => {
  status('Reading deployments/latest.json…');
  const latest = await loadLatest().catch(() => null);
  if (!latest) { status('No demo run found (deployments/latest.json). Run node demo.mjs or enter a contract ID.', true); return; }
  input.value = latest.contractId;
  await load(latest.contractId, latest);
});
$<HTMLInputElement>('poll').addEventListener('change', (ev) => {
  if (timer) { clearInterval(timer); timer = undefined; }
  if ((ev.target as HTMLInputElement).checked) timer = window.setInterval(() => { if (current) load(current.contractId, current.latest, true); }, 5000);
});
demoBtn.addEventListener('click', async () => {
  if (!current) return;
  demoBtn.disabled = true;
  demoLog.replaceChildren();
  const log = (text: string, hash?: string) => demoLog.append(el('li', {}, text + ' ', ...(hash ? [txLink(hash)] : [])));
  try {
    await runDemo(current.contractId, await loadWasm(), log, useFreighter.checked);
    log('Done. Reloading the payment list.');
    await load(current.contractId, current.latest);
  } catch (e: any) {
    log('Demo stopped: ' + (e && e.message ? e.message : e));
  } finally {
    demoBtn.disabled = false;
  }
});
freighter.available().then((ok) => {
  useFreighter.disabled = !ok;
  $<HTMLParagraphElement>('freighter-status').textContent = ok
    ? 'Freighter detected. Set it to Testnet before ticking the box.'
    : 'Freighter not detected (optional). Demo mode works without it.';
});
