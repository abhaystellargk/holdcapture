#!/usr/bin/env node
// Writes web/hosted/latest.json: the last `node demo.mjs` run (public ids and tx hashes only) plus its contract events.
// Testnet RPC forgets events after about 7 days, so the hosted explorer needs this copy to keep showing the run.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { rpc, scValToNative } from '@stellar/stellar-sdk';
import { TESTNET } from '../client/chain.mjs';

const at = (p) => fileURLToPath(new URL('../' + p, import.meta.url));
const run = JSON.parse(readFileSync(at('deployments/latest.json'), 'utf8'));
if (run.failures !== 0) throw new Error('the last demo run did not pass');
const server = new rpc.Server(TESTNET.rpcUrl);
const scenes = new Map(run.txs.map((t) => [t.hash, t]));
const events = [];
const seen = new Set();
const ledgers = [];
for (const h of scenes.keys()) ledgers.push((await server.getTransaction(h)).ledger);
let req = { startLedger: Math.min(...ledgers), filters: [{ type: 'contract', contractIds: [run.contractId] }], limit: 200 };
for (;;) {
  const r = await server.getEvents(req);
  for (const e of r.events) {
    if (!scenes.has(e.txHash) || seen.has(e.id)) continue;
    seen.add(e.id);
    const topics = e.topic.map((t) => scValToNative(t));
    const v = scValToNative(e.value);
    const flat = typeof v === 'bigint';
    events.push({
      type: String(topics[0]), id: Buffer.from(topics[1]).toString('hex'), amount: String(flat ? v : v.amount),
      ...(!flat && v.fee !== undefined ? { fee: String(v.fee) } : {}), ...(!flat && v.by_payer !== undefined ? { byPayer: v.by_payer } : {}),
      ledger: e.ledger, txHash: e.txHash, at: e.ledgerClosedAt,
    });
  }
  const reached = Number(BigInt(String(r.cursor).split('-')[0]) >> 32n);
  if (reached >= Math.max(...ledgers) || !r.cursor) break;
  req = { filters: req.filters, cursor: r.cursor, limit: 200 };
}
const missing = [...scenes.keys()].filter((h) => !events.some((e) => e.txHash === h));
if (missing.length) throw new Error('no events found for ' + missing.join(', '));
mkdirSync(at('web/hosted'), { recursive: true });
writeFileSync(at('web/hosted/latest.json'), JSON.stringify({
  network: run.network, at: run.at, wasmSha256: run.wasmSha256, contractId: run.contractId, tokenId: run.tokenId,
  txs: run.txs.map(({ hash, scene, op }) => ({ hash, scene, op })), events,
}, null, 1) + '\n');
console.log('wrote web/hosted/latest.json: ' + events.length + ' events of ' + run.contractId);
