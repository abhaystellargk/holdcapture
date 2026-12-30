import './polyfill';
import { reduce, displayOrder, sceneTitle, units, isContractId } from './reducer.js';
import { fetchEvents, getState, loadLatest, loadWasm, type RawEvent } from './explorer';
import { runDemo, type Scenario } from './demo-mode';
import { AGENT_HOLD, UNIT_PRICE } from './agent-terms';
import * as freighter from './freighter';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $<HTMLParagraphElement>('status');
const input = $<HTMLInputElement>('contract-id');
const payments = $<HTMLDivElement>('payments');
const demoBtn = $<HTMLButtonElement>('demo-btn');
const useFreighter = $<HTMLInputElement>('use-freighter');
const demoLog = $<HTMLOListElement>('demo-log');
const moreBtn = $<HTMLButtonElement>('more-btn');
/** Cards shown at a time: the shared contract has a long history. */
const PAGE = 10;
const mine = new Set<string>(); // transactions sent from this tab, so the visitor's own payment can come first
let running = false; // a demo payment is in progress
interface Item { p: any; n: number; scene: string[]; own: boolean }
let ordered: Item[] = [];
/** Cards by payment; a card is rebuilt only when its payment changed, so a refresh keeps opened details open. */
const cards = new Map<string, { key: string; card: HTMLElement }>();
let limit = PAGE;
let current: { contractId: string; latest: any | null } | null = null;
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
  const fresh = !shown.startsWith(contractId);
  if (fresh) { // never leave one contract's payments under another's ID
    limit = PAGE;
    cards.clear();
    ordered = [];
    shown = contractId;
    payments.replaceChildren();
    $<HTMLDListElement>('summary-dl').replaceChildren();
    showMoreButton();
  }
  current = { contractId, latest };
  demoBtn.disabled = running; // a payment needs only the contract ID, not the list below
  const seq = ++loadSeq;
  if (fresh && latest) show(contractId, latest, withSaved([], latest)); // the saved run is here at once
  try {
    const events = withSaved(await fetchEvents(contractId), latest);
    if (seq !== loadSeq) return;
    const count = show(contractId, latest, events);
    if (!count) $<HTMLParagraphElement>('pay-empty').textContent = 'No HoldCapture events found for this contract in the RPC retention window (about 7 days).';
    if (!quiet) status('Loaded ' + count + ' payment' + (count === 1 ? '' : 's') + ' from ' + events.length + ' events.');
  } catch (e: any) {
    if (seq !== loadSeq) return;
    status('Could not load the contract: ' + (e && e.message ? e.message : e), true);
  }
}

/** Puts these events on the page and returns the number of payments. The same events again leave the page alone. */
function show(contractId: string, latest: any | null, events: RawEvent[]): number {
  const list = reduce(events);
  const now = contractId + '|' + mine.size + '|' + events.map((e) => e.txHash + e.type).join();
  if (now === shown) return list.length;
  ordered = displayOrder(list, latest ? latest.txs || [] : [], mine);
  payments.replaceChildren(...ordered.slice(0, limit).map((x) => cardFor(contractId, x)));
  shown = now;
  renderSummary(contractId, latest, list.length);
  $<HTMLParagraphElement>('pay-empty').hidden = list.length > 0;
  showMoreButton();
  return list.length;
}

function cardFor(contractId: string, item: Item): HTMLElement {
  const key = [item.p.txs.length, item.own, item.n, ...item.scene].join('|');
  let made = cards.get(item.p.id);
  if (!made || made.key !== key) cards.set(item.p.id, made = { key, card: renderPayment(contractId, item) });
  return made.card;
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
    add('Scenes from', 'a node demo.mjs run, ' + latest.at.slice(0, 10));
    add('Token', el('span', { class: 'mono' }, latest.tokenId));
  }
  add('Payments', String(count));
}

/** The words and amounts of each story. */
const STORY = {
  hotel: { payer: 'Guest', receiver: 'Hotel', hold: 50_000_000n },
  agent: { payer: 'Agent', receiver: 'API', hold: AGENT_HOLD },
};
type Story = (typeof STORY)['hotel'];

/** Where the hold's money is, as a bar and three amounts. Without amounts (nothing read from the chain yet) it shows dashes. */
function showMoney({ payer, receiver, hold }: Story, held?: bigint, paid?: bigint) {
  const known = held !== undefined && paid !== undefined;
  for (const [k, v] of Object.entries({ held, paid, back: known ? hold - held - paid : undefined })) {
    document.querySelector<HTMLElement>('#money-bar .' + k)!.style.width = Number(((v ?? 0n) * 1000n) / hold) / 10 + '%';
    document.querySelector('#money-amounts .' + k + ' dd')!.textContent = v === undefined ? '–' : units(v);
  }
  const who = (name: string) => (name === 'API' ? name : name.toLowerCase());
  $('money-title').textContent = 'Where the ' + units(hold) + ' is now';
  $('money-payer').textContent = who(payer);
  $('money-receiver').textContent = who(receiver);
  $('money').hidden = false;
}

/** The result sits below the choices: bring it into view, with the Run button still at the top, unless it already fits. */
function revealResult() {
  if ($('result').getBoundingClientRect().top + 400 <= window.innerHeight) return;
  $('run-row').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function renderPayment(contractId: string, { p, n, scene, own }: Item): HTMLElement {
  const title = own ? 'Your payment' : sceneTitle(scene, n);
  const hid = 'pay-' + p.id.slice(0, 12);
  const card = el('article', { class: own ? 'card own' : 'card', 'aria-labelledby': hid });
  card.append(el('h3', { id: hid, tabindex: '-1' }, title, ' ', el('span', { class: 'badge' }, p.status)));
  const flow = ['Held ' + units(p.held)];
  if (p.captured) flow.push('charged ' + units(p.captured));
  if (p.released) flow.push('returned ' + units(p.released));
  if (p.refunded) flow.push('refunded ' + units(p.refunded));
  if (p.capturable) flow.push('still held ' + units(p.capturable));
  card.append(el('p', { class: 'flow' }, flow.join(', ')));
  const more = el('details', {}, el('summary', { 'aria-label': 'Details and transactions of ' + title }, 'Details and transactions')) as HTMLDetailsElement;
  const state = el('p', { class: 'help' });
  // read from the contract only when someone looks, not for every payment in the list
  more.addEventListener('toggle', async () => {
    if (!more.open || state.textContent) return;
    state.textContent = 'Reading the contract…';
    const st: any = await getState(contractId, p.id).catch(() => null);
    state.textContent = st ? 'On-chain state: capturable ' + units(st.capturable) + ', refundable ' + units(st.refundable) + ', fee paid ' + units(st.fee_paid) : 'The contract state could not be read just now.';
  });
  const ol = el('ol', { class: 'timeline', 'aria-label': 'Timeline' });
  for (const e of p.timeline) {
    const what = e.type === 'authorized' ? 'Hold placed: ' + units(e.amount)
      : e.type === 'captured' ? 'Captured ' + units(e.amount) + ' (fee ' + units(e.fee || 0n) + ')'
      : e.type === 'released' ? (e.byPayer ? 'Reclaimed by payer: ' : 'Voided to payer: ') + units(e.amount)
      : 'Refunded ' + units(e.amount);
    ol.append(el('li', {}, what + ', ledger ' + e.ledger + ' ', txLink(e.txHash, 'tx ' + e.txHash.slice(0, 8) + '…')));
  }
  more.append(ol, state, el('p', { class: 'mono help' }, 'Payment ID ' + p.id));
  card.append(more);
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
moreBtn.addEventListener('click', () => {
  const next = ordered.slice(limit, limit + PAGE).map((x) => cardFor(current!.contractId, x));
  limit += PAGE;
  payments.append(...next);
  showMoreButton();
  next[0]?.querySelector('h3')?.focus();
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
const jobUnits = $<HTMLInputElement>('units');
let walletFound = false;
function showChoice() {
  const s = scenario();
  $<HTMLDivElement>('bill-row').hidden = s !== 'bill';
  const charge = BigInt(Math.round(Number(bill.value) * 10)) * 1_000_000n;
  const text = 'charge ' + units(charge) + ', return ' + units(50_000_000n - charge);
  $<HTMLSpanElement>('bill-out').textContent = text;
  bill.setAttribute('aria-valuetext', text);
  $<HTMLDivElement>('units-row').hidden = $<HTMLParagraphElement>('agent-note').hidden = s !== 'agent';
  const cost = BigInt(jobUnits.value) * UNIT_PRICE;
  const job = jobUnits.value + (jobUnits.value === '1' ? ' unit' : ' units') + ': charge ' + units(cost) + ', return ' + units(AGENT_HOLD - cost);
  $<HTMLSpanElement>('units-out').textContent = job;
  jobUnits.setAttribute('aria-valuetext', job);
  // the other scenarios need the payer to send its own transaction or reuse its signature
  useFreighter.disabled = !walletFound || s !== 'bill';
  if (s !== 'bill') useFreighter.checked = false;
}
$<HTMLFieldSetElement>('scenarios').addEventListener('change', showChoice);
bill.addEventListener('input', showChoice);
jobUnits.addEventListener('input', showChoice);
showChoice();

demoBtn.addEventListener('click', async () => {
  if (!current || running) return;
  running = true;
  demoBtn.disabled = true;
  demoLog.replaceChildren();
  const balances = $<HTMLTableElement>('demo-balances');
  const rows = balances.tBodies[0];
  rows.replaceChildren();
  balances.hidden = false;
  const choice = { scenario: scenario(), bill: units(BigInt(Math.round(Number(bill.value) * 10)) * 1_000_000n), units: Number(jobUnits.value) };
  const story = choice.scenario === 'agent' ? STORY.agent : STORY.hotel;
  $('col-payer').textContent = story.payer;
  $('col-receiver').textContent = story.receiver;
  showMoney(story);
  revealResult();
  let start: bigint[] | null = null;
  const step = (label: string, ...v: bigint[]) => {
    start ??= v;
    showMoney(story, v[1] - start[1], v[2] - start[2]);
    rows.append(el('tr', {}, el('th', { scope: 'row' }, label), ...v.map((x) => el('td', {}, units(x)))));
  };
  const log = (text: string, hash?: string) => {
    if (hash) mine.add(hash);
    demoLog.append(el('li', {}, text + ' ', ...(hash ? [txLink(hash)] : [])));
  };
  const { contractId, latest } = current;
  try {
    await runDemo(contractId, await loadWasm(), log, step, useFreighter.checked, choice);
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
