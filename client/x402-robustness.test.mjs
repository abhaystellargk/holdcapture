// Load, failure and limit behaviour of the x402 services and the chain helper. The chain is mocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, StrKey, rpc } from '@stellar/stellar-sdk';
import { Chain, PatientServer, isTransient, retryRead } from './chain.mjs';
import { createFacilitator } from '../x402/facilitator.mjs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { checkLimits, createBudget, signPayment } from '../x402/agent.mjs';
import { HEADERS, encodeHeader, decodeHeader, infoToJson } from '../x402/encoding.mjs';
import { listen, postJson, MAX_BODY_BYTES } from '../x402/http.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 1));
const TOKEN_ID = StrKey.encodeContract(Buffer.alloc(32, 2));
const operator = Keypair.random();
const pub = () => Keypair.random().publicKey();
const info = infoToJson({
  operator: operator.publicKey(), payer: pub(), receiver: pub(), token: TOKEN_ID, max_amount: 5_000_000n, pre_approval_expiry: 1n,
  authorization_expiry: 2n, refund_expiry: 3n, min_fee_bps: 0, max_fee_bps: 100, fee_receiver: undefined, salt: 1n,
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('facilitator sends one operator transaction at a time, and a failed one does not block the next', async () => {
  let running = 0;
  let most = 0;
  let n = 0;
  const act = async () => {
    most = Math.max(most, ++running);
    await pause(20);
    running--;
    if (++n === 2) throw new Error('txBadSeq');
    return { ok: true, hash: 'h' + n, fee: 1n, rent: 0n };
  };
  const fac = await createFacilitator({ chain: {}, operator, hold: { contractId: CONTRACT_ID, errors: {}, client: { spec: {} }, capture: act, voidHold: act } });
  try {
    const out = await Promise.all(['/capture', '/void', '/capture', '/void', '/capture'].map((p) => postJson(fac.url + p, { paymentInfo: info, amount: '1', feeBps: 0 })));
    assert.equal(most, 1);
    assert.equal(out.filter((r) => r.body.success).length, 4);
    assert.deepEqual(out.filter((r) => !r.body.success).map((r) => r.body.errorReason), ['txBadSeq']);
  } finally {
    await fac.close();
  }
});

test('an oversized request body is refused with 413 and the server keeps working', async () => {
  const s = await listen(async () => ({ body: { ok: true } }));
  try {
    assert.equal((await postJson(s.url, { x: 'a'.repeat(MAX_BODY_BYTES) })).status, 413);
    assert.equal((await postJson(s.url, { x: 'é'.repeat(1000) })).status, 200);
  } finally {
    await s.close();
  }
});

test('agent limits: refuses an unlimited, oversized, wrong-token, wrong-contract or long-locked hold', async () => {
  const now = 1_750_000_000;
  const req = { asset: TOKEN_ID, amount: '5000000', extra: { contractId: CONTRACT_ID, captureDeadline: String(now + 3600) } };
  const limits = { asset: TOKEN_ID, maxAmount: 5_000_000n };
  checkLimits(req, limits, CONTRACT_ID, now);
  assert.throws(() => checkLimits(req, undefined, CONTRACT_ID, now), /set limits/);
  assert.throws(() => checkLimits({ ...req, amount: '5000001' }, limits, CONTRACT_ID, now), /above the limit/);
  assert.throws(() => checkLimits({ ...req, asset: CONTRACT_ID }, limits, CONTRACT_ID, now), /another token/);
  assert.throws(() => checkLimits(req, limits, TOKEN_ID, now), /another contract/);
  assert.throws(() => checkLimits({ ...req, extra: { ...req.extra, captureDeadline: String(now + 90 * 86_400) } }, limits, CONTRACT_ID, now), /locked/);
  assert.throws(() => checkLimits({ ...req, extra: { contractId: CONTRACT_ID } }, limits, CONTRACT_ID, now), /locked/);
  // a budget across payments: over what is left, nothing is signed; when signing fails, the money counts as unspent
  const budget = createBudget(8_000_000n);
  const pay = (hold) => signPayment({ chain: { ledgerTime: async () => now }, hold: { client: { options: { contractId: CONTRACT_ID }, ...hold } }, payer: Keypair.random(), requirements: { ...req, scheme: 'auth-capture', network: 'stellar:testnet', payTo: pub(), extra: { ...req.extra, operator: operator.publicKey(), preApprovalDeadline: '1', refundDeadline: '2', minFeeBps: 0, maxFeeBps: 0 } }, limits: { ...limits, budget } });
  await assert.rejects(pay({ authorize: async () => { throw new Error('offline'); } }), /offline/);
  assert.equal(budget.left, 8_000_000n);
  budget.take(5_000_000n);
  await assert.rejects(pay({}), /above the 3000000 left in the budget/);
  assert.throws(() => budget.take(-1n), /hold of -1/);
});

/** One paid request against a stub facilitator; answers maps a path to its reply, or to null to drop the connection. */
async function paid(answers) {
  const calls = [];
  const fac = await listen(async ({ path }) => { calls.push(path); return { body: answers[path] }; });
  if (Object.values(answers).includes(null)) {
    const handler = fac.server.listeners('request')[0];
    fac.server.removeAllListeners('request');
    fac.server.on('request', (req, res) => (answers[req.url] === null ? (calls.push(req.url), req.socket.destroy()) : handler(req, res)));
  }
  const api = await createMeterApi({
    chain: { ledgerTime: async () => 1_750_000_000 }, facilitatorUrl: fac.url, contractId: CONTRACT_ID, operatorPub: operator.publicKey(),
    tokenId: TOKEN_ID, payTo: pub(), feeReceiver: pub(), pricePerUnit: 137_000n, maxHold: 5_000_000n,
  });
  try {
    const url = api.url + '/job?units=10';
    const accepted = decodeHeader((await fetch(url)).headers.get(HEADERS.required)).accepts[0];
    const res = await fetch(url, { headers: { [HEADERS.signature]: encodeHeader({ x402Version: 2, accepted, payload: { paymentInfo: {} } }) } });
    return { status: res.status, body: await res.json(), calls };
  } finally {
    await api.close();
    await fac.close();
  }
}
const ok = { success: true, transaction: 't', extensions: {} };

test('meter API tries to void a hold whose settlement outcome is unknown, but not one that was plainly rejected', async () => {
  const unsure = await paid({ '/verify': { isValid: true }, '/settle': { success: false, errorReason: 'timed out', uncertain: true }, '/void': ok });
  assert.equal(unsure.status, 402);
  assert.match(unsure.body.error, /timed out/);
  assert.deepEqual(unsure.calls, ['/verify', '/settle', '/void']);
  // voiding here could cancel another request's live hold for the same payment
  const replay = await paid({ '/verify': { isValid: true }, '/settle': { success: false, errorReason: 'AlreadyCollected (1)' }, '/void': ok });
  assert.deepEqual(replay.calls, ['/verify', '/settle']);
});

test('meter API still voids, and withholds the result, when the facilitator drops the capture call', async () => {
  const r = await paid({ '/verify': { isValid: true }, '/settle': ok, '/capture': null, '/void': ok });
  assert.equal(r.status, 500);
  assert.equal(r.body.result, undefined);
  assert.match(r.body.error, /facilitator unreachable.*the hold was voided/);
  assert.equal(r.calls.at(-1), '/void');
});

const queueFull = { code: -32603, message: 'preflight queue full; retry later' }; // as the testnet RPC sent it on 29 Dec

/** A chain whose RPC server gives these replies in turn (an object without status is thrown), repeating the last one. */
function flaky(t, method, replies) {
  const chain = new Chain({ rpcUrl: 'https://rpc.invalid', passphrase: 'x' });
  chain.server.waitMs = chain.server.resendMs = 0;
  return { chain, mock: t.mock.method(rpc.Server.prototype, method, async () => {
    const r = replies.length > 1 ? replies.shift() : replies[0];
    if (!r.status) throw r;
    return r;
  }).mock };
}

test('a transaction the network did not take is sent again, and giving up has a clear error', async (t) => {
  t.mock.method(rpc.Server.prototype, 'getTransaction', async () => ({ status: 'SUCCESS', resultXdr: { feeCharged: '100' } }));
  const { chain, mock } = flaky(t, 'sendTransaction', [{ status: 'TRY_AGAIN_LATER', hash: 'h' }, queueFull, { status: 'PENDING', hash: 'h' }]);
  assert.equal((await chain.submit({}, [], 'pay')).hash, 'h');
  assert.equal(mock.callCount(), 3);
  const late = flaky(t, 'sendTransaction', [{ status: 'TRY_AGAIN_LATER', hash: 'h' }, { status: 'DUPLICATE', hash: 'h' }]);
  assert.equal((await late.chain.server.sendTransaction({})).status, 'PENDING');
  await assert.rejects(flaky(t, 'sendTransaction', [queueFull]).chain.submit({}, [], 'pay'), /the network is busy/);
});

test('a transaction is never sent again when the network may have taken it, or refused it', async (t) => {
  const lost = flaky(t, 'sendTransaction', [new TypeError('fetch failed')]);
  await assert.rejects(lost.chain.server.sendTransaction({}), /fetch failed/);
  assert.equal(lost.mock.callCount(), 1);
  const refused = flaky(t, 'sendTransaction', [{ status: 'ERROR' }]);
  await assert.rejects(refused.chain.submit({}, [], 'pay'), /pay: send rejected/);
  assert.equal(refused.mock.callCount(), 1);
});

test('contract clients wait out a full simulation queue too', async (t) => {
  const { chain, mock } = flaky(t, 'simulateTransaction', [queueFull, queueFull, { status: 'done' }]);
  assert.ok(chain.server instanceof PatientServer);
  assert.equal((await chain.server.simulateTransaction({})).status, 'done');
  assert.equal(mock.callCount(), 3);
});

test('reads are retried on connection and server errors only', async () => {
  let n = 0;
  assert.equal(await retryRead(async () => { if (++n < 3) throw new TypeError('fetch failed'); return 'ok'; }, 4, 0), 'ok');
  n = 0;
  await assert.rejects(retryRead(async () => { n++; throw new Error('Account not found'); }, 4, 0));
  assert.equal(n, 1);
  assert.equal(isTransient({ response: { status: 503 } }), true);
  assert.equal(isTransient({ status: 404 }), false);
  assert.equal(isTransient(queueFull), true);
});

test('meter API CLI rejects a fee above the signed maximum before touching the network', () => {
  for (const [k, v] of [['FEE_BPS', '500'], ['PRICE_PER_UNIT', '-1'], ['MAX_HOLD', 'abc']]) {
    const r = spawnSync(process.execPath, [join(ROOT, 'x402/meter-api-server.mjs')], { encoding: 'utf8', env: { ...process.env, FACILITATOR_URL: 'http://127.0.0.1:1', [k]: v }, timeout: 30_000 });
    assert.equal(r.status, 2, k);
    assert.match(r.stderr, new RegExp(k));
  }
});

test('/settle finishes a hold with payload.type capture (voidRemainder) or void, and needs the token', async () => {
  const calls = [];
  const act = (name) => async (_i, amount) => { calls.push(name + (amount === undefined ? '' : ' ' + amount)); return { ok: true, hash: name, fee: 1n, rent: 0n }; };
  const fac = await createFacilitator({ chain: {}, operator, hold: { contractId: CONTRACT_ID, errors: {}, client: { spec: {} }, capture: act('capture'), voidHold: act('void') }, authToken: 't' });
  const requirements = { scheme: 'auth-capture', network: 'stellar:testnet', asset: TOKEN_ID, payTo: info.receiver };
  const settle = (payload, headers = { authorization: 'Bearer t' }, over = {}) => postJson(fac.url + '/settle', { paymentPayload: { x402Version: 2, payload }, paymentRequirements: { ...requirements, ...over } }, headers);
  try {
    const capture = { type: 'capture', paymentInfo: info, amount: '7', feeBps: 0, voidRemainder: true };
    assert.equal((await settle(capture, {})).status, 401);
    assert.equal((await settle(capture, undefined, { payTo: pub() })).body.success, false);
    assert.match((await settle({ ...capture, type: 'refund' })).body.errorReason, /unsupported payload.type refund/);
    assert.deepEqual(calls, []);
    const r = (await settle(capture)).body;
    assert.deepEqual([r.success, r.transaction, r.amount, r.payer, r.extensions.void.success], [true, 'capture', '7', info.payer, true]);
    assert.equal((await settle({ type: 'void', paymentInfo: info })).body.transaction, 'void');
    assert.deepEqual(calls, ['capture 7', 'void', 'void']);
  } finally {
    await fac.close();
  }
});
