// Deploy the committed prebuilt WASM with the JS SDK only (no Rust, no stellar CLI).
// The WASM code entry is shared by every deployment of the same hash, so its state on chain decides the plan:
//   live     -> create -> extend code + instance TTL
//   archived -> restore the code entry (RestoreFootprint) -> create -> extend
//   missing  -> upload -> create -> extend
// Every step is simulated first and its fee estimate is checked against a spending cap before anything is sent.
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Operation, Address, Contract, xdr, scValToNative } from '@stellar/stellar-sdk';

export const DAY_LEDGERS = 17_280;
/** Matches the contract's instance rule (extend to 30 days) plus one day, so the first payment pays no instance/code rent. */
export const DEPLOY_EXTEND_TO = 31 * DAY_LEDGERS;
/** Default cap on what the deploy may spend (stroops). Override with DEMO_MAX_DEPLOY_XLM. */
export const DEFAULT_MAX_DEPLOY_XLM = '100';

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** Reads wasm/SHA256SUMS ("<hex>  hold_capture.wasm") and checks the file against it. */
export function loadVerifiedWasm(wasmPath, sumsPath) {
  const wasm = readFileSync(wasmPath);
  const line = readFileSync(sumsPath, 'utf8').split('\n').find((l) => l.trim().endsWith('hold_capture.wasm'));
  if (!line) throw new Error('no hold_capture.wasm line in ' + sumsPath);
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  const actual = sha256Hex(wasm);
  if (expected !== actual) throw new Error('WASM hash mismatch: ' + actual + ' != SHA256SUMS ' + expected);
  return { wasm, hash: actual };
}

export function codeKey(wasmHashHex) {
  return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHashHex, 'hex') }));
}

/** 'missing' | 'live' | 'archived' from a getLedgerEntries result (or null) and the latest ledger. */
export function classifyCode(entry, latestLedger) {
  if (!entry) return 'missing';
  const until = entry.liveUntilLedgerSeq;
  if (until === undefined || until === null) return 'live';
  return until >= latestLedger ? 'live' : 'archived';
}

/** Ordered step names for a code-entry state. */
export function planDeploy(state) {
  if (state === 'live') return ['create', 'extend'];
  if (state === 'archived') return ['restore', 'create', 'extend'];
  if (state === 'missing') return ['upload', 'create', 'extend'];
  throw new Error('unknown code state ' + state);
}

export class SpendCapError extends Error {}

/** Tracks deploy spending against a cap (stroops). check() runs before each send with the simulated estimate. */
export class SpendCap {
  constructor(maxStroops) {
    this.max = BigInt(maxStroops);
    this.spent = 0n;
  }
  check(estimate, label) {
    if (this.spent + BigInt(estimate) > this.max) {
      throw new SpendCapError(
        'deploy step "' + label + '" would bring deploy spending to about ' + fmt(this.spent + BigInt(estimate)) +
        ' XLM, above the cap of ' + fmt(this.max) + ' XLM. This happens when the shared WASM code entry is new, archived, ' +
        'or has not been extended for many days (its rent is about 6.4 test XLM per day). Nothing was sent for this step. ' +
        'To allow it, re-run with DEMO_MAX_DEPLOY_XLM=<higher value> (Friendbot gives the deployer 10,000 test XLM).',
      );
    }
  }
  add(fee) {
    this.spent += BigInt(fee);
  }
}

function fmt(stroops) {
  const v = BigInt(stroops);
  return (v / 10_000_000n).toString() + '.' + (v % 10_000_000n).toString().padStart(7, '0');
}

export function capFromEnv(env = process.env) {
  const text = env.DEMO_MAX_DEPLOY_XLM || DEFAULT_MAX_DEPLOY_XLM;
  if (!/^\d+(\.\d{1,7})?$/.test(text)) throw new Error('DEMO_MAX_DEPLOY_XLM must be a decimal number of XLM, got ' + text);
  const [w, f = ''] = text.split('.');
  return BigInt(w) * 10_000_000n + BigInt((f + '0000000').slice(0, 7));
}

/**
 * Deploys the WASM. chain must provide codeEntry(hashHex) -> { entry, latestLedger } and
 * runSoroban(sourceKp, ops, label, { readOnly, readWrite, cap }) -> { hash, fee, rent, res, estimate }.
 * Returns { contractId, wasmHash, codeState, codeLiveUntil, latestLedger, txs, spent }.
 */
export async function deployContract(chain, deployer, wasm, { extendTo = DEPLOY_EXTEND_TO, cap = new SpendCap(capFromEnv()), log = () => {}, forceState = null } = {}) {
  const hash = sha256Hex(wasm);
  const key = codeKey(hash);
  const { entry, latestLedger } = await chain.codeEntry(hash);
  // forceState is a QA hook (scripts/deploy-paths-check.mjs) to drive a path on a live network; the demo never sets it.
  const codeState = forceState || classifyCode(entry, latestLedger);
  const until = entry && entry.liveUntilLedgerSeq;
  log('code entry for ' + hash.slice(0, 12) + '…: ' + codeState +
    (until ? ' (live until ledger ' + until + ', latest ' + latestLedger + ', ' + ((until - latestLedger) / DAY_LEDGERS).toFixed(1) + ' days)' : ''));
  const steps = planDeploy(codeState);
  log('deploy plan: ' + steps.join(' -> ') + '; spending cap ' + fmt(cap.max) + ' XLM');
  const txs = [];
  let contractId = null;
  const push = (label, r) => txs.push({ label, hash: r.hash, fee: r.fee, rent: r.rent, estimate: r.estimate });
  for (const step of steps) {
    if (step === 'upload') {
      push('upload wasm', await chain.runSoroban(deployer, [Operation.uploadContractWasm({ wasm })], 'upload wasm', { cap }));
    } else if (step === 'restore') {
      push('restore archived code entry', await chain.runSoroban(deployer, [Operation.restoreFootprint({})], 'restore archived code entry', { readWrite: [key], cap }));
    } else if (step === 'create') {
      const op = Operation.createCustomContract({ address: new Address(deployer.publicKey()), wasmHash: Buffer.from(hash, 'hex'), salt: randomBytes(32) });
      const r = await chain.runSoroban(deployer, [op], 'create contract', { cap });
      contractId = scValToNative(r.res.returnValue);
      push('create contract', r);
    } else if (step === 'extend') {
      const keys = [key, new Contract(contractId).getFootprint()];
      push('extend code+instance TTL to ' + extendTo + ' ledgers',
        await chain.runSoroban(deployer, [Operation.extendFootprintTtl({ extendTo })], 'extend code+instance TTL', { readOnly: keys, cap }));
    }
  }
  return { contractId, wasmHash: hash, codeState, codeLiveUntil: until || null, latestLedger, txs, spent: cap.spent };
}
