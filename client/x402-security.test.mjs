// Regression tests for the metered-payment rules of the x402 services. Real facilitator and meter API; the chain is mocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Address, Keypair, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { createFacilitator } from '../x402/facilitator.mjs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { HEADERS, encodeHeader, decodeHeader, infoToJson } from '../x402/encoding.mjs';
import { listen, postJson } from '../x402/http.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 1));
const TOKEN_ID = StrKey.encodeContract(Buffer.alloc(32, 2));
const REQUIRED = 5_000_000n;

const operator = Keypair.random();
const payer = Keypair.random().publicKey();
const receiver = Keypair.random().publicKey();
const feeReceiver = Keypair.random().publicKey();

const requirements = {
  scheme: 'auth-capture', network: 'stellar:testnet', amount: String(REQUIRED), asset: TOKEN_ID, payTo: receiver,
  extra: {
    paymentFlow: 'escrow', contractId: CONTRACT_ID, operator: operator.publicKey(), preApprovalDeadline: '1750000300',
    captureDeadline: '1750003600', refundDeadline: '1750086400', minFeeBps: 0, maxFeeBps: 100, feeReceiver,
  },
};

function invocation(contract, fn, args, subInvocations = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args })),
    subInvocations,
  });
}

/** The payer's auth entry for a hold of the given amount. */
function payerEntry(amount) {
  const transfer = invocation(TOKEN_ID, 'transfer', [new Address(payer).toScVal(), new Address(CONTRACT_ID).toScVal(), nativeToScVal(amount, { type: 'i128' })]);
  const credentials = xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
    address: new Address(payer).toScAddress(), nonce: xdr.Int64.fromString('7'), signatureExpirationLedger: 1000, signature: xdr.ScVal.scvVoid(),
  }));
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: invocation(CONTRACT_ID, 'authorize', [], [transfer]) });
}

/** /verify against a facilitator whose simulation accepts the entry, as the chain would for a validly signed one. */
async function verify({ amount = REQUIRED, info: over = {} } = {}) {
  const entry = payerEntry(amount);
  const chain = {
    server: { getLatestLedger: async () => ({ sequence: 100 }), simulateTransaction: async () => ({ result: { auth: [entry] } }) },
    build: async () => ({}),
  };
  const hold = { contractId: CONTRACT_ID, errors: {}, client: { spec: { funcArgsToScVals: () => [] } } };
  const fac = await createFacilitator({ chain, operator, hold });
  const info = {
    operator: operator.publicKey(), payer, receiver, token: TOKEN_ID, max_amount: amount, pre_approval_expiry: 1_750_000_300n,
    authorization_expiry: 1_750_003_600n, refund_expiry: 1_750_086_400n, min_fee_bps: 0, max_fee_bps: 100, fee_receiver: feeReceiver, salt: 1n, ...over,
  };
  try {
    return await fac.verify({ x402Version: 2, accepted: requirements, payload: { paymentInfo: infoToJson(info), amount: String(amount), authorizationEntry: entry.toXDR('base64') } }, requirements);
  } finally {
    await fac.close();
  }
}

test('/verify accepts a hold of exactly the required amount', async () => {
  assert.deepEqual(await verify(), { isValid: true, payer });
});

test('/verify rejects a hold below the required amount', async () => {
  for (const amount of [1n, REQUIRED - 1n]) {
    const r = await verify({ amount });
    assert.equal(r.isValid, false, 'hold ' + amount);
    assert.match(r.invalidReason, /hold amount/);
  }
});

test('/verify rejects a pre-approval deadline the server did not issue', async () => {
  // a later one would let the hold be placed just before the capture deadline, so capture fails after the job ran
  const r = await verify({ info: { pre_approval_expiry: 1_750_003_600n } });
  assert.equal(r.isValid, false);
  assert.match(r.invalidReason, /deadlines differ/);
});

/** Runs one paid GET /job against a stub facilitator with the given capture and void outcomes. */
async function paidJob({ capture, voided = { success: true, transaction: 'void_tx' } }) {
  const calls = [];
  const fac = await listen(async ({ path }) => {
    calls.push(path);
    if (path === '/verify') return { body: { isValid: true } };
    if (path === '/settle') return { body: { success: true, transaction: 'hold_tx', extensions: {} } };
    return { body: path === '/capture' ? capture : voided };
  });
  const api = await createMeterApi({
    chain: { ledgerTime: async () => 1_750_000_000 }, facilitatorUrl: fac.url, contractId: CONTRACT_ID, operatorPub: operator.publicKey(),
    tokenId: TOKEN_ID, payTo: receiver, feeReceiver, pricePerUnit: 137_000n, maxHold: REQUIRED,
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

test('meter API withholds the job result when capture fails, and still voids the hold', async () => {
  const r = await paidJob({ capture: { success: false, errorReason: 'ExceedsCapturable (9)' } });
  assert.equal(r.status, 500);
  assert.equal(r.body.result, undefined);
  assert.match(r.body.error, /capture failed: ExceedsCapturable \(9\)/);
  assert.deepEqual(r.calls, ['/verify', '/settle', '/capture', '/void']);
});

test('meter API delivers a captured job even if the void of the remainder fails', async () => {
  const r = await paidJob({ capture: { success: true, transaction: 'cap_tx' }, voided: { success: false, errorReason: 'x' } });
  assert.equal(r.status, 200);
  assert.ok(r.body.result);
});

test('with a token set, /capture and /void need it; the meter API sends it', async () => {
  const calls = [];
  const hold = {
    contractId: CONTRACT_ID, errors: {}, client: { spec: {} },
    capture: async () => { calls.push('capture'); return { ok: true, hash: 'c', fee: 1n, rent: 0n }; },
    voidHold: async () => { calls.push('void'); return { ok: true, hash: 'v', fee: 1n, rent: 0n }; },
  };
  const fac = await createFacilitator({ chain: {}, operator, hold, authToken: 'secret-for-test' });
  const info = infoToJson({
    operator: operator.publicKey(), payer, receiver, token: TOKEN_ID, max_amount: REQUIRED, pre_approval_expiry: 1n,
    authorization_expiry: 2n, refund_expiry: 3n, min_fee_bps: 0, max_fee_bps: 100, fee_receiver: feeReceiver, salt: 1n,
  });
  const body = { paymentInfo: info, amount: '1', feeBps: 100 };
  try {
    for (const path of ['/capture', '/void']) {
      assert.equal((await postJson(fac.url + path, body)).status, 401, path + ' without a token');
      assert.equal((await postJson(fac.url + path, body, { authorization: 'Bearer wrong' })).status, 401, path + ' with a wrong token');
    }
    assert.deepEqual(calls, []);
    assert.equal((await postJson(fac.url + '/capture', body, { authorization: 'Bearer secret-for-test' })).body.success, true);
    assert.equal((await fetch(fac.url + '/supported')).status, 200);
  } finally {
    await fac.close();
  }

  const seen = [];
  const stub = await listen(async ({ path, headers }) => {
    seen.push([path, headers.authorization]);
    if (path === '/verify') return { body: { isValid: true } };
    return { body: { success: true, transaction: 't', extensions: {} } };
  });
  const api = await createMeterApi({
    chain: { ledgerTime: async () => 1_750_000_000 }, facilitatorUrl: stub.url, facilitatorToken: 'secret-for-test', contractId: CONTRACT_ID,
    operatorPub: operator.publicKey(), tokenId: TOKEN_ID, payTo: receiver, feeReceiver, pricePerUnit: 137_000n, maxHold: REQUIRED,
  });
  try {
    const url = api.url + '/job?units=10';
    const accepted = decodeHeader((await fetch(url)).headers.get(HEADERS.required)).accepts[0];
    await fetch(url, { headers: { [HEADERS.signature]: encodeHeader({ x402Version: 2, accepted, payload: { paymentInfo: {} } }) } });
    assert.deepEqual(seen.filter(([p]) => p === '/capture' || p === '/void').map(([, a]) => a), ['Bearer secret-for-test', 'Bearer secret-for-test']);
  } finally {
    await api.close();
    await stub.close();
  }
});

test('facilitator CLI refuses a non-loopback HOST without FACILITATOR_TOKEN', () => {
  const env = { ...process.env, HOST: '0.0.0.0', FACILITATOR_TOKEN: '', FRIENDBOT_URL: 'http://127.0.0.1:1', RPC_URL: 'https://127.0.0.1:1' };
  const r = spawnSync(process.execPath, [join(ROOT, 'x402/facilitator-server.mjs')], { encoding: 'utf8', env, timeout: 30_000 });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /FACILITATOR_TOKEN/);
});
