// Read-only data access: contract events (getEvents) and get_state via simulation. No keys.
import { Buffer } from 'buffer';
import { rpc, scValToNative, contract, Networks } from '@stellar/stellar-sdk';
import { retryRead } from '../../client/chain.mjs';
import type { PaymentState } from '../bindings/src/index';

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const server = new rpc.Server(RPC_URL);

export interface RawEvent { type: string; id: string; amount: bigint; fee?: bigint; byPayer?: boolean; ledger: number; txHash: string; at?: string; }

function hex(v: any): string {
  return Array.from(v as Uint8Array).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SPAN = 10_000; // the most ledgers the RPC scans per request
const LIMIT = 200;

/** All HoldCapture events of a contract that the RPC still has (about 7 days), read in parallel ranges. */
export async function fetchEvents(contractId: string): Promise<RawEvent[]> {
  const health: any = await retryRead(() => server.getHealth());
  const latest = Number(health.latestLedger);
  const start = Math.max(Number(health.oldestLedger) + 5, latest - 120_000); // the oldest ledgers may expire while we read
  const filters: any = [{ type: 'contract', contractIds: [contractId] }];
  const range = async (from: number, to: number) => {
    const found: any[] = [];
    let r: any = await retryRead(() => server.getEvents({ filters, startLedger: from, endLedger: to, limit: LIMIT }));
    found.push(...r.events);
    // a full page: follow the cursor, which knows no end, until it leaves this range
    while (r.events.length === LIMIT && r.cursor && r.events[LIMIT - 1].ledger < to) {
      const { cursor } = r;
      r = await retryRead(() => server.getEvents({ filters, cursor, limit: LIMIT }));
      found.push(...r.events.filter((e: any) => e.ledger < to));
    }
    return found;
  };
  const ranges: Promise<any[]>[] = [];
  for (let from = start; from <= latest; from += SPAN) ranges.push(range(from, Math.min(from + SPAN, latest + 1)));
  return (await Promise.all(ranges)).flat().flatMap((e) => decode(e) ?? []);
}

function decode(e: any): RawEvent | null {
  const topics = e.topic.map((t: any) => scValToNative(t));
  const type = String(topics[0]);
  if (!['authorized', 'captured', 'released', 'refunded'].includes(type)) return null;
  const value = scValToNative(e.value);
  const ev: RawEvent = { type, id: hex(topics[1]), amount: 0n, ledger: e.ledger, txHash: e.txHash, at: e.ledgerClosedAt };
  if (typeof value === 'bigint') ev.amount = value;
  else { ev.amount = BigInt(value.amount); if (value.fee !== undefined) ev.fee = BigInt(value.fee); if (value.by_payer !== undefined) ev.byPayer = !!value.by_payer; }
  return ev;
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
