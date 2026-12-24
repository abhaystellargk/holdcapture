// Sending accounts (lanes) and the PR #4124 format: the parts that can be checked without a network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { Lanes, paymentKey } from './lanes.mjs';
import { createFacilitator } from '../x402/facilitator.mjs';
import { postJson } from '../x402/http.mjs';
import { infoToJson } from '../x402/encoding.mjs';
import { checkLimits } from '../x402/agent.mjs';
import { PR4124_ESCROW, createPr4124Facilitator, structOf } from '../x402/pr4124.mjs';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const operator = Keypair.random();
const pub = () => Keypair.random().publicKey();
const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 1));
const TOKEN_ID = StrKey.encodeContract(Buffer.alloc(32, 2));

test('different payments use different sending accounts at the same time; one payment stays in order', async () => {
  const lanes = new Lanes(['a', 'b', 'c']);
  let running = 0;
  let most = 0;
  const used = new Set();
  const log = [];
  const work = (name) => async (client) => {
    used.add(client);
    most = Math.max(most, ++running);
    log.push(name + ' start');
    await pause(20);
    log.push(name + ' end');
    running--;
  };
  await Promise.all([1, 2, 3].map((i) => lanes.run(work('p' + i), { key: 'p' + i })));
  assert.equal(most, 3);
  assert.deepEqual([...used].sort(), ['a', 'b', 'c']);
  most = 0;
  log.length = 0;
  await Promise.all(['capture', 'void'].map((n) => lanes.run(work(n), { key: 'same' })));
  assert.equal(most, 1);
  assert.deepEqual(log, ['capture start', 'capture end', 'void start', 'void end']);
  assert.equal(lanes.byKey.size, 0);
});

test('a lane is never used twice at once, a failure does not block it, and main work stays on the operator account', async () => {
  const lanes = new Lanes(['main', 'extra']);
  const busy = new Set();
  const work = async (client) => {
    assert.equal(busy.has(client), false);
    busy.add(client);
    await pause(2);
    busy.delete(client);
    return client;
  };
  const jobs = Array.from({ length: 12 }, (_, i) => lanes.run(i === 3 ? async () => { throw new Error('txBadSeq'); } : work, { key: 'k' + (i % 5), main: i % 4 === 0 }));
  const out = await Promise.allSettled(jobs);
  assert.deepEqual(out.filter((r) => r.status === 'rejected').map((r) => r.reason.message), ['txBadSeq']);
  assert.ok(out.filter((_, i) => i % 4 === 0).every((r) => r.value === 'main'));
  assert.ok(lanes.lanes.every((l) => l.waiting === 0));
});

test('the same payment written differently has the same key', () => {
  assert.equal(paymentKey({ payer: 'G', salt: '01' }), paymentKey({ payer: 'G', salt: '1' }));
  assert.notEqual(paymentKey({ payer: 'G', salt: '2' }), paymentKey({ payer: 'G', salt: '1' }));
  assert.equal(paymentKey({ payer: 'G', salt: 'x' }), undefined);
  assert.equal(paymentKey(undefined), undefined);
});

test('facilitator: with two lanes, captures of two payments overlap and capture + void of one do not', async () => {
  let running = 0;
  let most = 0;
  const act = async () => { most = Math.max(most, ++running); await pause(30); running--; return { ok: true, hash: 'h', fee: 1n, rent: 0n }; };
  const hold = { contractId: CONTRACT_ID, errors: {}, client: { spec: {} }, capture: act, voidHold: act };
  const fac = await createFacilitator({ chain: {}, operator, hold, lanes: new Lanes([hold, { ...hold }]) });
  const info = (salt) => infoToJson({
    operator: operator.publicKey(), payer: operator.publicKey(), receiver: pub(), token: TOKEN_ID, max_amount: 5n, pre_approval_expiry: 1n,
    authorization_expiry: 2n, refund_expiry: 3n, min_fee_bps: 0, max_fee_bps: 0, fee_receiver: undefined, salt,
  });
  const call = (path, paymentInfo) => postJson(fac.url + path, { paymentInfo, amount: '1', feeBps: 0 });
  try {
    await Promise.all([call('/capture', info(1n)), call('/capture', info(2n))]);
    assert.equal(most, 2);
    most = 0;
    await Promise.all([call('/capture', info(3n)), call('/void', info(3n))]);
    assert.equal(most, 1);
  } finally {
    await fac.close();
  }
});

test('PR #4124 facilitator refuses requests that are not for it before simulating anything', async () => {
  const f = createPr4124Facilitator({ chain: {}, operator, binding: { spec: {}, errors: {} } });
  const req = (extra = {}) => ({
    scheme: 'auth-capture', network: 'stellar:testnet', amount: '5', asset: TOKEN_ID, payTo: pub(), maxTimeoutSeconds: 60,
    extra: { authCaptureEscrow: PR4124_ESCROW, captureAuthorizer: operator.publicKey(), captureDeadline: 10, refundDeadline: 20, minFeeBps: 0, maxFeeBps: 0, ...extra },
  });
  const reason = async (r, payload = {}) => (await f.verify({ x402Version: 2, accepted: r, payload }, r)).invalidReason;
  assert.match(await reason(req({ authCaptureEscrow: CONTRACT_ID })), /escrow_mismatch/);
  assert.match(await reason(req({ captureAuthorizer: pub() })), /operator_not_admitted/);
  assert.match(await reason(req({ paymentFlow: 'authorization' })), /unsupported_payment_flow/);
  assert.match(await reason(req(), { type: 'refund' }), /unsupported_payment_flow/);
  assert.match(await reason(req({ captureDeadline: 21 })), /_extra/);
  assert.match(await reason(req({ maxFeeBps: 100 })), /_extra/);
  assert.match(await reason(req(), { authorizationEntry: 'AAAA' }), /payload_format/);
  assert.equal((await f.verify(null, null)).isValid, false);
});

test('PR #4124 payments use the same agent limits, and malformed payment info is refused', () => {
  const now = 1_750_000_000;
  const req = { asset: TOKEN_ID, amount: '5000000', extra: { authCaptureEscrow: PR4124_ESCROW, captureDeadline: now + 3600 } };
  const limits = { asset: TOKEN_ID, maxAmount: 5_000_000n };
  checkLimits(req, limits, PR4124_ESCROW, now);
  assert.throws(() => checkLimits({ ...req, amount: '5000001' }, limits, PR4124_ESCROW, now), /above the limit/);
  assert.throws(() => checkLimits({ ...req, extra: { ...req.extra, authCaptureEscrow: CONTRACT_ID } }, limits, PR4124_ESCROW, now), /another contract/);
  const info = { maxAmount: '5', preApprovalExpiry: 1, authorizationExpiry: 2, refundExpiry: 3, minFeeBps: 0, maxFeeBps: 0, salt: 'ab'.repeat(32) };
  assert.equal(structOf(info).max_amount, 5n);
  for (const bad of [{ salt: 'ab' }, { maxAmount: '-5' }, { refundExpiry: 1.5 }, { minFeeBps: '0' }]) assert.throws(() => structOf({ ...info, ...bad }));
});
