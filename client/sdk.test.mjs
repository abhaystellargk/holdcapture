// Developer kit, offline parts: the customer's checks and custom paid jobs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import { signHold, TESTNET_CONTRACT, WASM_SHA256 } from 'hold-capture';
import { readFileSync } from 'node:fs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { listen } from '../x402/http.mjs';
import { HEADERS, decodeHeader, encodeHeader } from '../x402/encoding.mjs';

const TOKEN = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

test('the published hash in the kit is the one in wasm/SHA256SUMS', () => {
  assert.ok(readFileSync(new URL('../wasm/SHA256SUMS', import.meta.url), 'utf8').startsWith(WASM_SHA256));
});

test('signHold refuses a request outside the limits before any network call', async () => {
  const payer = Keypair.random();
  const info = {
    operator: Keypair.random().publicKey(), payer: payer.publicKey(), receiver: Keypair.random().publicKey(), token: TOKEN, max_amount: '50000000',
    pre_approval_expiry: '1', authorization_expiry: '2', refund_expiry: '3', salt: '4', min_fee_bps: 0, max_fee_bps: 0, fee_receiver: null,
  };
  const request = { network: 'stellar:testnet', contractId: TESTNET_CONTRACT, decimals: 7, amount: '50000000', info, entry: '' };
  const limits = { token: TOKEN, maxAmount: '5' };
  const sign = (r, l) => signHold({ ...request, ...r }, payer, l === undefined ? limits : l, null);
  await assert.rejects(sign({}, {}), /set limits/);
  await assert.rejects(sign({}, { ...limits, maxAmount: '4.99' }), /above your limit/);
  await assert.rejects(sign({ contractId: TOKEN }), /another contract/);
  // the server must not decide how the customer's own limit is read: 9 decimals would turn a limit of 5 into 500
  await assert.rejects(sign({ decimals: 9, amount: '5000000000' }), /9 decimals/);
  await assert.rejects(sign({ network: 'stellar:pubnet' }), /stellar:pubnet/);
  await assert.rejects(signHold(request, Keypair.random(), limits, null), /another account/);
  // the server must not decide how long the money stays locked either: 31 days unless the customer says otherwise
  const at = { ledgerTime: async () => 1_000 };
  const until = (s) => ({ ...request, info: { ...info, authorization_expiry: String(1_000 + s) } });
  await assert.rejects(signHold(until(32 * 86_400), payer, limits, at), /locked for 2764800 s/);
  await assert.rejects(signHold(until(7_200), payer, { ...limits, maxLockSeconds: 3_600 }, at), /locked/);
});

/** Buys one custom job from a meter API whose facilitator always says yes; returns the answer and the facilitator calls. */
async function buy(run) {
  const calls = [];
  const fac = await listen(async ({ path, body }) => {
    calls.push(path + (body.amount ? ' ' + body.amount : ''));
    return { body: { success: true, isValid: true, transaction: 't' } };
  });
  const api = await createMeterApi({ chain: { ledgerTime: async () => 1_000 }, facilitatorUrl: fac.url, contractId: TESTNET_CONTRACT, operatorPub: 'G', tokenId: TOKEN, payTo: 'G', maxHold: 50n, feeBps: 0, job: { path: '/ask', run } });
  try {
    const offer = decodeHeader((await fetch(api.url + '/ask')).headers.get(HEADERS.required)).accepts[0];
    assert.equal(offer.extra.maxFeeBps, 0);
    const r = await fetch(api.url + '/ask?q=hi', { headers: { [HEADERS.signature]: encodeHeader({ accepted: offer, payload: { paymentInfo: {} } }) } });
    return { status: r.status, body: await r.json(), calls };
  } finally {
    await api.close();
    await fac.close();
  }
}

test('custom paid job: charged its own cost, never above the hold, and nothing when it fails or is free', async (t) => {
  t.mock.method(console, 'error', () => {});
  const start = ['/verify', '/settle'];
  assert.deepEqual(await buy(({ query }) => ({ cost: 7n, body: { q: query.get('q') } })), { status: 200, body: { q: 'hi' }, calls: [...start, '/capture 7', '/void'] });
  assert.deepEqual((await buy(() => ({ cost: 51n, body: {} }))).calls, [...start, '/capture 50', '/void']);
  assert.deepEqual((await buy(() => ({ cost: 0n, body: {} }))).calls, [...start, '/void']);
  for (const run of [() => { throw new Error('x'); }, () => ({ cost: -1n, body: {} }), () => ({ cost: 5, body: {} })]) {
    const r = await buy(run);
    assert.equal(r.status, 500);
    assert.deepEqual(r.calls, [...start, '/void']);
  }
});
