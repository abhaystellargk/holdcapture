#!/usr/bin/env node
// Run on or after the date in docs/evidence/archive-restore-setup.md. It:
//   1. confirms the probe's code entry is archived (liveUntil < latest ledger), or evicted from live state;
//   2. runs the real deploy path (client/deploy.mjs deployContract, no forceState) with that WASM;
//   3. checks the code entry is live again and the new contract's instance exists;
//   4. writes docs/evidence/archive-restore-result.json and prints PASS/FAIL.
// Exit: 0 PASS, 1 FAIL, 3 not archived yet (nothing sent), 2 setup/network error.
import { readFileSync, writeFileSync } from 'node:fs';
import { Keypair, Contract } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { deployContract, classifyCode } from '../client/deploy.mjs';
import { loadProbe, SETUP_JSON, ledgerSeconds, mut, sha256Hex } from './archive-probe-lib.mjs';

try {
  const setup = JSON.parse(readFileSync(SETUP_JSON, 'utf8'));
  const wasm = loadProbe();
  const hash = sha256Hex(wasm);
  if (hash !== setup.wasmSha256) throw new Error('probe WASM hash ' + hash + ' does not match setup ' + setup.wasmSha256);
  const chain = new Chain(TESTNET);
  const pre = await chain.codeEntry(hash);
  const state = pre.entry ? classifyCode(pre.entry, pre.latestLedger) : 'missing (not in live state: evicted to the archive, or never uploaded)';
  console.log('probe ' + hash.slice(0, 12) + '…: ' + state + '; latest ledger ' + pre.latestLedger + ', liveUntil ' + (pre.entry ? pre.entry.liveUntilLedgerSeq : 'n/a') + ' (setup said ' + setup.liveUntilLedger + ')');
  if (state === 'live') {
    const { secs } = await ledgerSeconds(chain.server);
    const left = setup.firstArchivedLedger - pre.latestLedger;
    console.log('NOT ARCHIVED YET: ' + left + ' ledgers to go, about ' + (left * secs / 3600).toFixed(1) + ' h. Nothing was sent.');
    process.exit(3);
  }
  const kp = Keypair.random();
  await chain.friendbot(kp.publicKey());
  const lines = [];
  const r = await deployContract(chain, kp, wasm, { log: (m) => { lines.push(m); console.log('   ' + m); } });
  const post = await chain.codeEntry(hash);
  const inst = await chain.server.getLedgerEntries(new Contract(r.contractId).getFootprint());
  const steps = r.txs.map((t) => t.label);
  const checks = {
    archivedBefore: state === 'archived' || state.startsWith('missing'),
    pathTaken: r.codeState,
    restoredViaRestoreFootprint: r.codeState === 'archived' && steps[0].startsWith('restore'),
    codeLiveAfter: !!post.entry && post.entry.liveUntilLedgerSeq >= post.latestLedger,
    instanceExists: !!(inst.entries && inst.entries.length),
  };
  const pass = checks.archivedBefore && checks.codeLiveAfter && checks.instanceExists;
  const out = {
    ranAt: mut(Math.floor(Date.now() / 1000)), stateBefore: state, latestBefore: pre.latestLedger, contractId: r.contractId,
    txs: r.txs.map((t) => ({ label: t.label, hash: t.hash, feeStroops: String(t.fee), rentStroops: String(t.rent) })),
    spentStroops: String(r.spent), codeLiveUntilAfter: post.entry ? post.entry.liveUntilLedgerSeq : null, checks, log: lines,
    result: pass ? 'PASS' : 'FAIL',
    note: r.codeState === 'archived' ? 'RPC returned the archived entry; deploy used RestoreFootprint.'
      : 'RPC did not return the entry; deploy re-uploaded it (the network restores an archived code entry on upload, protocol 23+).',
  };
  writeFileSync(new URL('../docs/evidence/archive-restore-result.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(checks));
  console.log('ARCHIVE RESTORE: ' + out.result + ' (' + out.note + ')');
  process.exit(pass ? 0 : 1);
} catch (e) {
  console.error('ARCHIVE RESTORE: ERROR ' + (e && e.stack ? e.stack : e));
  process.exit(2);
}
