// Read-only data access: contract events (getEvents) and get_state via simulation. No keys.
import { Buffer } from 'buffer';
import { rpc, scValToNative, contract, Networks } from '@stellar/stellar-sdk';
import type { PaymentState } from '../bindings/src/index';

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const server = new rpc.Server(RPC_URL);

export interface RawEvent { type: string; id: string; amount: bigint; fee?: bigint; byPayer?: boolean; ledger: number; txHash: string; at?: string; }

function hex(v: any): string {
  return Array.from(v as Uint8Array).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function fetchEvents(contractId: string): Promise<RawEvent[]> {
  const health: any = await server.getHealth();
  const latest = (await server.getLatestLedger()).sequence;
  const oldest = Number(health.oldestLedger || latest - 100_000);
  const out: RawEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const req: any = cursor
      ? { filters: [{ type: 'contract', contractIds: [contractId] }], cursor, limit: 200 }
      : { filters: [{ type: 'contract', contractIds: [contractId] }], startLedger: Math.max(oldest + 1, latest - 120_000), limit: 200 };
    const r: any = await server.getEvents(req);
    for (const e of r.events) {
      const topics = e.topic.map((t: any) => scValToNative(t));
      const name = String(topics[0]);
      if (!['authorized', 'captured', 'released', 'refunded'].includes(name)) continue;
      const value = scValToNative(e.value);
      const ev: RawEvent = { type: name, id: hex(topics[1]), amount: 0n, ledger: e.ledger, txHash: e.txHash, at: e.ledgerClosedAt };
      if (typeof value === 'bigint') ev.amount = value;
      else { ev.amount = BigInt(value.amount); if (value.fee !== undefined) ev.fee = BigInt(value.fee); if (value.by_payer !== undefined) ev.byPayer = !!value.by_payer; }
      out.push(ev);
    }
    // RPC scans a bounded ledger range per request and may return an empty page with a cursor,
    // so keep paging until the cursor reaches the latest ledger (TOID: ledger is the high 32 bits).
    if (!r.cursor) break;
    cursor = r.cursor;
    const cursorLedger = Number(BigInt(String(r.cursor).split('-')[0]) >> 32n);
    if (r.events.length < 200 && cursorLedger >= Number(r.latestLedger ?? latest)) break;
  }
  return out;
}

let wasmCache: Uint8Array | null = null;
export async function loadWasm(): Promise<Uint8Array> {
  if (!wasmCache) {
    const r = await fetch('./hold_capture.wasm');
    if (!r.ok) throw new Error('could not load hold_capture.wasm');
    wasmCache = new Uint8Array(await r.arrayBuffer());
  }
  return wasmCache;
}

const clients = new Map<string, Promise<any>>();
function clientFor(contractId: string): Promise<any> {
  let c = clients.get(contractId);
  if (!c) {
    c = loadWasm().then((w) => contract.Client.fromWasm(Buffer.from(w), { contractId, networkPassphrase: Networks.TESTNET, rpcUrl: RPC_URL }));
    c.catch(() => clients.delete(contractId));
    clients.set(contractId, c);
  }
  return c;
}

/** get_state(id) by simulation (no account, no signature). */
export async function getState(contractId: string, idHex: string): Promise<PaymentState | null> {
  const c = await clientFor(contractId);
  const tx = await c.get_state({ id: Buffer.from(idHex, 'hex') });
  return (tx.result ?? null) as PaymentState | null;
}

export async function loadLatest(): Promise<any | null> {
  const r = await fetch('./latest.json');
  if (!r.ok) return null;
  return r.json();
}
