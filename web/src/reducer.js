// Pure reducer: HoldCapture contract events -> per-payment state and timeline. No I/O (unit-tested in Node).
// Event shape: { type: 'authorized'|'captured'|'released'|'refunded', id: hex, amount: bigint, fee?: bigint,
//                byPayer?: boolean, ledger: number, txHash: string, at?: string }

export const SCENES = {
  A: 'Scene A: hotel hold',
  B: 'Scene B: refund',
  C: 'Scene C: abandoned hold',
  D: 'Scene D: attacks (setup holds)',
  E: 'Scene E: x402 metered API',
};

/** @param {Array<any>} events */
export function reduce(events) {
  const sorted = [...events].sort((a, b) => a.ledger - b.ledger || String(a.txHash).localeCompare(String(b.txHash)));
  /** @type {Map<string, any>} */
  const pay = new Map();
  for (const e of sorted) {
    let p = pay.get(e.id);
    if (!p) {
      p = { id: e.id, held: 0n, captured: 0n, fees: 0n, released: 0n, refunded: 0n, byPayer: false, firstLedger: e.ledger, txs: [], timeline: [] };
      pay.set(e.id, p);
    }
    const amt = BigInt(e.amount);
    if (e.type === 'authorized') p.held += amt;
    else if (e.type === 'captured') { p.captured += amt; p.fees += BigInt(e.fee || 0n); }
    else if (e.type === 'released') { p.released += amt; if (e.byPayer) p.byPayer = true; }
    else if (e.type === 'refunded') p.refunded += amt;
    else continue;
    p.txs.push(e.txHash);
    p.timeline.push({ type: e.type, amount: amt, fee: e.fee === undefined ? undefined : BigInt(e.fee), byPayer: !!e.byPayer, ledger: e.ledger, txHash: e.txHash, at: e.at });
  }
  for (const p of pay.values()) {
    p.capturable = p.held - p.captured - p.released;
    p.refundable = p.captured - p.refunded;
    p.status = statusOf(p);
  }
  return [...pay.values()].sort((a, b) => a.firstLedger - b.firstLedger);
}

export function statusOf(p) {
  if (p.capturable > 0n) return p.captured > 0n ? 'partly captured, still held' : 'held';
  if (p.released > 0n && p.captured === 0n) return p.byPayer ? 'reclaimed by payer' : 'voided';
  if (p.refunded > 0n) return p.refunded === p.captured ? 'fully refunded' : 'captured, partly refunded';
  if (p.released > 0n) return p.byPayer ? 'captured, rest reclaimed' : 'captured, rest voided';
  return 'captured';
}

/** Scenes (from the demo's tx list) that touched this payment, in first-seen order, e.g. ['A', 'B']. */
export function sceneOf(payment, txs) {
  const byHash = new Map(txs.map((t) => [t.hash, t.scene]));
  const out = [];
  for (const h of payment.txs) {
    const s = byHash.get(h);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Card title: "Scene A: hotel hold + Scene B: refund", or "Payment n" when no scene is known. */
export function sceneTitle(scenes, n) {
  const names = scenes.filter((s) => SCENES[s]).map((s) => SCENES[s]);
  return names.length ? names.join(' + ') : 'Payment ' + n;
}

/**
 * Display order for a long list: this visitor's own payments, then the demo run's scenes, then everything else.
 * Own and other payments come newest first; scenes keep their A-E order. `n` is the payment's number by age.
 * @param {Array<any>} list oldest first, as returned by reduce()
 * @param {Array<any>} txs the demo run's transactions
 * @param {Set<string>} mine transaction hashes sent from this tab
 */
export function displayOrder(list, txs, mine) {
  const all = list.map((p, i) => ({ p, n: i + 1, scene: sceneOf(p, txs), own: p.txs.some((h) => mine.has(h)) }));
  const own = all.filter((x) => x.own).reverse();
  const scenes = all.filter((x) => !x.own && x.scene.length);
  const rest = all.filter((x) => !x.own && !x.scene.length).reverse();
  return [...own, ...scenes, ...rest];
}

/** 7-decimal base units -> "62.568" (at least 2 decimals). */
export function units(v) {
  const n = BigInt(v);
  const neg = n < 0n;
  const a = neg ? -n : n;
  let f = (a % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  if (f.length < 2) f = f.padEnd(2, '0');
  return (neg ? '-' : '') + (a / 10_000_000n).toString() + '.' + f;
}

export function isContractId(s) {
  return /^C[A-Z2-7]{55}$/.test(String(s).trim());
}
