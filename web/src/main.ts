import './polyfill';
import { reduce, displayOrder, sceneTitle, units, isContractId } from './reducer.js';
import { fetchEvents, getState, loadLatest, loadWasm, type RawEvent } from './explorer';
import { runDemo, type Scenario } from './demo-mode';
import * as freighter from './freighter';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $<HTMLParagraphElement>('status');
const input = $<HTMLInputElement>('contract-id');
const payments = $<HTMLDivElement>('payments');
const demoBtn = $<HTMLButtonElement>('demo-btn');
const useFreighter = $<HTMLInputElement>('use-freighter');
const demoLog = $<HTMLOListElement>('demo-log');
const moreBtn = $<HTMLButtonElement>('more-btn');
/** Cards shown at a time. Each card reads its state from the chain, and the shared contract has a long history. */
const PAGE = 10;
const mine = new Set<string>(); // transactions sent from this tab, so the visitor's own payment can come first
let running = false; // a demo payment is in progress
let ordered: { p: any; n: number; scene: string[]; own: boolean }[] = [];
let limit = PAGE;
let current: { contractId: string; txs: any[]; latest: any | null } | null = null;
let timer: number | undefined;
let loadSeq = 0; // only the newest load may touch the page
let shown = ''; // what the payment list currently shows; an unchanged refresh leaves the DOM (and keyboard focus) alone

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

/** Adds the events saved with the hosted demo run that the RPC no longer returns (it keeps about 7 days). */
function withSaved(live: RawEvent[], latest: any | null): RawEvent[] {
  const have = new Set(live.map((e) => e.txHash + e.type + e.id));
  const old = ((latest && latest.events) || []).filter((e: any) => !have.has(e.txHash + e.type + e.id));
  return [...old.map((e: any) => ({ ...e, amount: BigInt(e.amount), ...(e.fee === undefined ? {} : { fee: BigInt(e.fee) }) })), ...live];
}

async function load(contractId: string, latest: any | null, quiet = false) {
  if (!isContractId(contractId)) {
    loadSeq++; // drop any load still running
    status('That is not a contract ID: it must start with C and have 56 characters.', true);
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  input.removeAttribute('aria-invalid');
  if (!quiet) status('Loading events for ' + contractId.slice(0, 8) + '…');
  const txs = latest ? [...(latest.txs || [])] : [];
  if (!current || current.contractId !== contractId) limit = PAGE;
  current = { contractId, txs, latest };
  demoBtn.disabled = running; // a payment needs only the contract ID, not the list below
  const seq = ++loadSeq;
  if (!quiet) moreBtn.disabled = true; // the button must never mix two contracts
  try {
    const events = withSaved(await fetchEvents(contractId), latest);
    const list = reduce(events);
    const now = contractId + '|' + txs.length + '|' + events.map((e) => e.txHash + e.type).join();
    if (seq !== loadSeq || (quiet && now === shown)) return;
    // build every card first, then swap them in at once, so a refresh never blanks or half-fills the list
    const next = displayOrder(list, txs, mine);
    const cards = await Promise.all(next.slice(0, limit).map((x) => renderPayment(contractId, x)));
    if (seq !== loadSeq) return;
    ordered = next;
    renderSummary(contractId, latest, list.length);
    payments.replaceChildren(...cards);
    shown = now;
    showMoreButton();
    $<HTMLParagraphElement>('pay-empty').hidden = list.length > 0;
    if (!list.length) $<HTMLParagraphElement>('pay-empty').textContent = 'No HoldCapture events found for this contract in the RPC retention window (about 7 days).';
    if (!quiet) status('Loaded ' + list.length + ' payment' + (list.length === 1 ? '' : 's') + ' from ' + events.length + ' events.');
  } catch (e: any) {
    if (seq !== loadSeq) return;
    status('Could not load the contract: ' + (e && e.message ? e.message : e), true);
  } finally {
    if (seq === loadSeq) moreBtn.disabled = false;
  }
}

function showMoreButton() {
  const left = ordered.length - payments.childElementCount;
  moreBtn.hidden = left <= 0;
  moreBtn.textContent = 'Show ' + Math.min(PAGE, left) + ' more (' + payments.childElementCount + ' of ' + ordered.length + ' shown)';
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

/** Where the 5.00 is now, as a bar and in words. */
function showMoney(held: bigint, hotel: bigint) {
  const all = 50_000_000n;
  const parts: Record<string, bigint> = { held, hotel, back: all - held - hotel };
  for (const [k, v] of Object.entries(parts)) (document.querySelector('#money-bar .' + k) as HTMLElement).style.width = Number((v * 100n) / all) + '%';
  $<HTMLDivElement>('money').hidden = false;
  $<HTMLParagraphElement>('money-text').textContent = 'Of the 5.00: ' + units(held) + ' held (orange), ' + units(hotel) + ' paid to the hotel (blue), ' + units(parts.back) + ' back with the guest (green).';
}

async function renderPayment(contractId: string, { p, n, scene, own }: { p: any; n: number; scene: string[]; own: boolean }) {
  const title = own ? 'Your payment' : sceneTitle(scene, n);
  const hid = 'pay-' + p.id.slice(0, 12);
  const card = el('article', { class: 'card', 'aria-labelledby': hid });
  card.append(el('h3', { id: hid, tabindex: '-1' }, title, ' ', el('span', { class: 'badge' }, p.status)));
  card.append(el('p', { class: 'mono help' }, 'id ' + p.id));
  const t = el('table');
  t.append(el('caption', { class: 'help' }, 'Token amounts (7 decimals)'));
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
moreBtn.addEventListener('click', async () => {
  if (!current) return;
  const from = payments.childElementCount;
  const seq = ++loadSeq; // a refresh still running would replace the list with the shorter one
  limit = from + PAGE;
  moreBtn.disabled = true;
  try {
    const id = current.contractId;
    const cards = await Promise.all(ordered.slice(from, limit).map((x) => renderPayment(id, x)));
    if (seq !== loadSeq) return;
    payments.append(...cards);
    showMoreButton();
    cards[0]?.querySelector('h3')?.focus();
  } finally {
    moreBtn.disabled = false;
  }
});
$<HTMLInputElement>('poll').addEventListener('change', (ev) => {
  window.clearTimeout(timer);
  const box = ev.target as HTMLInputElement;
  // the next refresh is scheduled only after the previous one finished, so slow connections do not pile up requests
  const tick = async () => {
    if (current) await load(current.contractId, current.latest, true);
    if (box.checked) timer = window.setTimeout(tick, 5000);
  };
  if (box.checked) timer = window.setTimeout(tick, 5000);
});
const scenario = () => (document.querySelector('input[name=scenario]:checked') as HTMLInputElement).value as Scenario;
const bill = $<HTMLInputElement>('bill');
let walletFound = false;
function showChoice() {
  const s = scenario();
  $<HTMLDivElement>('bill-row').hidden = s !== 'bill';
  const charge = BigInt(Math.round(Number(bill.value) * 10)) * 1_000_000n;
  const text = 'charge ' + units(charge) + ', return ' + units(50_000_000n - charge);
  $<HTMLSpanElement>('bill-out').textContent = text;
  bill.setAttribute('aria-valuetext', text);
  // the other two scenarios need the payer to send its own transaction or reuse its signature
  useFreighter.disabled = !walletFound || s !== 'bill';
  if (s !== 'bill') useFreighter.checked = false;
}
$<HTMLFieldSetElement>('scenarios').addEventListener('change', showChoice);
bill.addEventListener('input', showChoice);
showChoice();

demoBtn.addEventListener('click', async () => {
  if (!current || running) return;
  running = true;
  demoBtn.disabled = true;
  demoLog.replaceChildren();
  const balances = $<HTMLTableElement>('demo-balances');
  const rows = balances.tBodies[0];
  rows.replaceChildren();
  balances.hidden = true;
  $<HTMLDivElement>('money').hidden = true;
  let start: bigint[] | null = null;
  const step = (label: string, ...v: bigint[]) => {
    balances.hidden = false;
    if (!start) start = v;
    else showMoney(v[1] - start[1], v[2] - start[2]);
    rows.append(el('tr', {}, el('th', { scope: 'row' }, label), ...v.map((x) => el('td', {}, units(x)))));
  };
  const log = (text: string, hash?: string) => {
    if (hash) mine.add(hash);
    demoLog.append(el('li', {}, text + ' ', ...(hash ? [txLink(hash)] : [])));
  };
  const { contractId, latest } = current;
  try {
    await runDemo(contractId, await loadWasm(), log, step, useFreighter.checked, scenario(), units(BigInt(Math.round(Number(bill.value) * 10)) * 1_000_000n));
    log('Done. Reloading the payment list.');
  } catch (e: any) {
    log('Demo stopped: ' + (e && e.message ? e.message : e));
    return;
  } finally {
    running = false;
    demoBtn.disabled = false;
  }
  // the visitor may have loaded another contract meanwhile; do not switch it back
  if (current.contractId === contractId) await load(contractId, latest);
});
freighter.available().then((ok) => {
  walletFound = ok;
  showChoice();
  $<HTMLSpanElement>('freighter-status').textContent = ok
    ? 'Varial (formerly Freighter) detected. Set it to Testnet before ticking the box.'
    : 'Varial (formerly Freighter) not detected (optional). Demo mode works without it.';
});
// Load the latest run right away so the live payment is one click from a fresh page.
loadLatest().catch(() => null).then((latest) => {
  if (!latest || current || input.value || document.activeElement === input) return;
  input.value = latest.contractId;
  load(latest.contractId, latest);
});
