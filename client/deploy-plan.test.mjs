import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, StrKey, nativeToScVal } from '@stellar/stellar-sdk';
import { classifyCode, planDeploy, deployContract, SpendCap, SpendCapError, capFromEnv } from './deploy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasm = readFileSync(join(ROOT, 'wasm/hold_capture.wasm'));
const deployer = Keypair.random();
const CID = StrKey.encodeContract(Buffer.alloc(32, 9));

test('classifyCode: missing, live, archived, boundary', () => {
  assert.equal(classifyCode(null, 100), 'missing');
  assert.equal(classifyCode({ liveUntilLedgerSeq: 100 }, 100), 'live');
  assert.equal(classifyCode({ liveUntilLedgerSeq: 99 }, 100), 'archived');
  assert.equal(classifyCode({}, 100), 'live');
});

test('planDeploy orders the steps per state', () => {
  assert.deepEqual(planDeploy('live'), ['create', 'extend']);
  assert.deepEqual(planDeploy('archived'), ['restore', 'create', 'extend']);
  assert.deepEqual(planDeploy('missing'), ['upload', 'create', 'extend']);
  assert.throws(() => planDeploy('weird'));
});

/** Fake chain: records each step, its operation type and footprint; charges a fixed fee. */
function fakeChain(entry, latestLedger, estimates = {}) {
  const calls = [];
  return {
    calls,
    async codeEntry() { return { entry, latestLedger }; },
    async runSoroban(_kp, ops, label, { readOnly, readWrite, cap } = {}) {
      const est = BigInt(estimates[label] ?? 1000);
      if (cap) cap.check(est, label);
      calls.push({ label, op: opType(ops[0]), ro: readOnly ? readOnly.length : 0, rw: readWrite ? readWrite.length : 0 });
      if (cap) cap.add(est);
      return { hash: 'h' + calls.length, fee: est, rent: 0n, estimate: est, res: { returnValue: nativeToScVal(CID, { type: 'address' }) } };
    },
  };
}

test('live code entry: no upload, no restore; create then extend code + instance', async () => {
  const c = fakeChain({ liveUntilLedgerSeq: 2000 }, 1000);
  const r = await deployContract(c, deployer, wasm, { cap: new SpendCap(10n ** 9n) });
  assert.equal(r.codeState, 'live');
  assert.deepEqual(c.calls.map((x) => x.op), ['invokeHostFunction', 'extendFootprintTtl']);
  assert.equal(c.calls[1].ro, 2);
  assert.equal(r.contractId, CID);
});

test('archived code entry: RestoreFootprint on the code key first, then create and extend', async () => {
  const c = fakeChain({ liveUntilLedgerSeq: 500 }, 1000);
  const r = await deployContract(c, deployer, wasm, { cap: new SpendCap(10n ** 9n) });
  assert.equal(r.codeState, 'archived');
  assert.deepEqual(c.calls.map((x) => x.op), ['restoreFootprint', 'invokeHostFunction', 'extendFootprintTtl']);
  assert.equal(c.calls[0].rw, 1);
});

test('missing code entry: upload first', async () => {
  const c = fakeChain(null, 1000);
  const r = await deployContract(c, deployer, wasm, { cap: new SpendCap(10n ** 9n) });
  assert.equal(r.codeState, 'missing');
  assert.deepEqual(c.calls.map((x) => x.label), ['upload wasm', 'create contract', 'extend code+instance TTL']);
});

test('spending cap stops before the step that would exceed it, with a clear message', async () => {
  const c = fakeChain({ liveUntilLedgerSeq: 500 }, 1000, { 'extend code+instance TTL': 200_000_000 });
  await assert.rejects(deployContract(c, deployer, wasm, { cap: new SpendCap(100_000_000n) }), (e) => {
    assert.ok(e instanceof SpendCapError);
    assert.match(e.message, /DEMO_MAX_DEPLOY_XLM/);
    return true;
  });
  assert.deepEqual(c.calls.map((x) => x.op), ['restoreFootprint', 'invokeHostFunction']);
});

test('capFromEnv parses XLM and rejects junk', () => {
  assert.equal(capFromEnv({}), 1_000_000_000n);
  assert.equal(capFromEnv({ DEMO_MAX_DEPLOY_XLM: '250.5' }), 2_505_000_000n);
  assert.throws(() => capFromEnv({ DEMO_MAX_DEPLOY_XLM: 'lots' }));
});

function opType(o) {
  return o.type || (o.body && (o.body.type || (typeof o.body.switch === 'function' && o.body.switch().name)));
}
