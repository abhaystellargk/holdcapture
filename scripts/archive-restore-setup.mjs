#!/usr/bin/env node
// One-off (run 16 Dec 2026): upload the archive-probe WASM to testnet and DO NOT extend it, so that its code entry
// expires after the network minimum TTL and becomes archived. Writes docs/evidence/archive-restore-setup.json.
// Later, scripts/archive-restore-check.mjs runs the deploy's restore path against it.
import { writeFileSync, mkdirSync } from 'node:fs';
import { Keypair, Operation } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { buildProbe, PROBE_PATH, SETUP_JSON, MARKER, ledgerSeconds, mut, sha256Hex } from './archive-probe-lib.mjs';

const wasm = buildProbe();
const hash = sha256Hex(wasm);
mkdirSync(new URL('./archive-probe/', import.meta.url), { recursive: true });
writeFileSync(PROBE_PATH, wasm);
const chain = new Chain(TESTNET);
const before = await chain.codeEntry(hash);
if (before.entry) { console.log('probe code entry already exists (live until ' + before.entry.liveUntilLedgerSeq + '); not uploading again'); process.exit(2); }
const kp = Keypair.random(); // throwaway, discarded after this run; any account can restore later
await chain.friendbot(kp.publicKey());
const up = await chain.runSoroban(kp, [Operation.uploadContractWasm({ wasm })], 'upload archive probe');
const { entry, latestLedger } = await chain.codeEntry(hash);
const until = entry.liveUntilLedgerSeq;
const { secs, latest, latestClose } = await ledgerSeconds(chain.server);
const archiveLedger = until + 1; // live while liveUntil >= current ledger
const etaUnix = latestClose + Math.round((archiveLedger - latest) * secs);
const rec = {
  purpose: 'real archived-restore test of client/deploy.mjs (QA: deploy paths)',
  marker: MARKER, wasmFile: 'scripts/archive-probe/archive-probe.wasm', wasmSha256: hash, bytes: wasm.length,
  uploader: kp.publicKey(), uploadTx: up.hash, uploadFeeStroops: String(up.fee), uploadRentStroops: String(up.rent),
  uploadedAtLedger: latestLedger, liveUntilLedger: until, firstArchivedLedger: archiveLedger,
  avgLedgerSeconds: Number(secs.toFixed(4)), estimatedArchiveUnix: etaUnix, estimatedArchive: mut(etaUnix),
  recordedAt: mut(Math.floor(Date.now() / 1000)),
};
writeFileSync(SETUP_JSON, JSON.stringify(rec, null, 2) + '\n');
console.log(JSON.stringify(rec, null, 2));
