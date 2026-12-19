import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';
import { createFacilitator } from '../x402/facilitator.mjs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { HEADERS, SCHEME, NETWORK, X402_VERSION, encodeHeader, decodeHeader, infoToJson } from '../x402/encoding.mjs';
import { postJson } from '../x402/http.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT_ID = 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE';
const TOKEN_ID = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

function mockDeps() {
  const operator = Keypair.random();
  const payer = Keypair.random();
  const receiver = Keypair.random();
  const feeReceiver = Keypair.random();
  const chain = {
    ledgerTime: async () => 1_750_000_000,
    server: {
      getLatestLedger: async () => ({ sequence: 100 }),
      simulateTransaction: async () => ({ error: 'mock simulation not reached' }),
    },
    build: async () => ({}),
    submit: async () => ({ hash: 'deadbeef', fee: 15000n, rent: 0n }),
  };
  const calls = [];
  const hold = {
    contractId: CONTRACT_ID,
    errors: { 9: { name: 'ExceedsCapturable' } },
    client: { spec: { funcArgsToScVals: () => [] } },
    paymentId: async () => 'ab'.repeat(32),
    capture: async (info, amount, feeBps) => {
      calls.push({ op: 'capture', amount, feeBps, receiver: info.receiver });
      if (amount > info.max_amount) return { ok: false, error: { code: 9, name: 'ExceedsCapturable' } };
      return { ok: true, hash: 'cap_hash_1', fee: 14100n, rent: 0n };
    },
    voidHold: async () => {
      calls.push({ op: 'void' });
      return { ok: true, hash: 'void_hash_1', fee: 11000n, rent: 0n };
    },
  };
  return { operator, payer, receiver, feeReceiver, chain, hold, calls };
}

test('standalone facilitator + meter-api HTTP endpoints, paymentFlow=escrow, and rejection paths', async () => {
  const { operator, payer, receiver, feeReceiver, chain, hold, calls } = mockDeps();
  const fac = await createFacilitator({ chain, operator, hold });
  const api = await createMeterApi({
    chain,
    facilitatorUrl: fac.url,
    contractId: CONTRACT_ID,
    operatorPub: operator.publicKey(),
    tokenId: TOKEN_ID,
    payTo: receiver.publicKey(),
    feeReceiver: feeReceiver.publicKey(),
    pricePerUnit: 137_000n,
    maxHold: 5_000_000n,
  });
  try {
    // Health endpoints
    const fh = await (await fetch(fac.url + '/health')).json();
    assert.equal(fh.ok, true);
    assert.equal(fh.contractId, CONTRACT_ID);
    assert.equal(fh.operator, operator.publicKey());

    const mh = await (await fetch(api.url + '/health')).json();
    assert.equal(mh.ok, true);
    assert.equal(mh.tokenId, TOKEN_ID);

    // /supported advertises escrow flow
    const sup = await (await fetch(fac.url + '/supported')).json();
    assert.equal(sup.kinds[0].scheme, SCHEME);
    assert.equal(sup.kinds[0].network, NETWORK);
    assert.equal(sup.kinds[0].extra.paymentFlow, 'escrow');

    // Malformed JSON returns 400
    const badJson = await fetch(fac.url + '/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json' });
    assert.equal(badJson.status, 400);

    // Unpaid /job returns 402 with PAYMENT-REQUIRED header and paymentFlow === 'escrow'
    const r402 = await fetch(api.url + '/job?units=10');
    assert.equal(r402.status, 402);
    const pr = decodeHeader(r402.headers.get(HEADERS.required));
    assert.equal(pr.x402Version, X402_VERSION);
    assert.equal(pr.accepts[0].extra.paymentFlow, 'escrow');
    assert.equal(pr.accepts[0].asset, TOKEN_ID);

    // Job exceeding maxHold fails 400 before any hold
    const rBig = await fetch(api.url + '/job?units=50');
    assert.equal(rBig.status, 400);

    // Bad PAYMENT-SIGNATURE header fails 400
    const rBadSig = await fetch(api.url + '/job?units=10', { headers: { [HEADERS.signature]: '!!!not-base64!!!' } });
    assert.equal(rBadSig.status, 400);

    // Unknown requirements fail 402
    const bogus = encodeHeader({ x402Version: 2, accepted: { extra: { captureDeadline: '1', refundDeadline: '2' } }, payload: {} });
    const rUnk = await fetch(api.url + '/job?units=10', { headers: { [HEADERS.signature]: bogus } });
    assert.equal(rUnk.status, 402);

    // Facilitator /verify rejects paymentFlow: 'authorization' (v1.1 spec distinguishes authorization=charge vs escrow=hold)
    const req = pr.accepts[0];
    const authFlowReq = { ...req, extra: { ...req.extra, paymentFlow: 'authorization' } };
    const vAuth = await postJson(fac.url + '/verify', {
      paymentPayload: { x402Version: 2, accepted: authFlowReq, payload: {} },
      paymentRequirements: authFlowReq,
    });
    assert.equal(vAuth.body.isValid, false);
    assert.match(vAuth.body.invalidReason, /paymentFlow must be "escrow" \(got authorization\)/);

    // paymentFlow is required: missing it in the requirements, or in accepted.extra, is rejected too
    const noFlowExtra = { ...req.extra };
    delete noFlowExtra.paymentFlow;
    const noFlowReq = { ...req, extra: noFlowExtra };
    const vNo = await postJson(fac.url + '/verify', {
      paymentPayload: { x402Version: 2, accepted: noFlowReq, payload: {} },
      paymentRequirements: noFlowReq,
    });
    assert.equal(vNo.body.isValid, false);
    assert.match(vNo.body.invalidReason, /paymentFlow must be "escrow" \(got no paymentFlow\)/);
    const vAcc = await postJson(fac.url + '/verify', {
      paymentPayload: { x402Version: 2, accepted: noFlowReq, payload: {} },
      paymentRequirements: req,
    });
    assert.equal(vAcc.body.isValid, false);
    assert.match(vAcc.body.invalidReason, /accepted\.extra\.paymentFlow must be "escrow"/);

    // Extension /capture and /void endpoints work and enforce over-cap rejection
    const info = infoToJson({
      operator: operator.publicKey(),
      payer: payer.publicKey(),
      receiver: receiver.publicKey(),
      token: TOKEN_ID,
      max_amount: 5_000_000n,
      pre_approval_expiry: 1_750_000_300n,
      authorization_expiry: 1_750_003_600n,
      refund_expiry: 1_750_086_400n,
      min_fee_bps: 0,
      max_fee_bps: 100,
      fee_receiver: feeReceiver.publicKey(),
      salt: 42n,
    });
    const capOk = await postJson(fac.url + '/capture', { paymentInfo: info, amount: '1370000', feeBps: 100 });
    assert.equal(capOk.body.success, true);
    assert.equal(capOk.body.transaction, 'cap_hash_1');

    const capOver = await postJson(fac.url + '/capture', { paymentInfo: info, amount: '6000000', feeBps: 100 });
    assert.equal(capOver.body.success, false);
    assert.match(capOver.body.errorReason, /ExceedsCapturable/);

    const vdOk = await postJson(fac.url + '/void', { paymentInfo: info });
    assert.equal(vdOk.body.success, true);
    assert.equal(vdOk.body.transaction, 'void_hash_1');
    assert.equal(calls.length, 3);
  } finally {
    await api.close();
    await fac.close();
  }
});

test('standalone server CLIs print usage and exit 0 with --help', () => {
  for (const script of ['x402/facilitator-server.mjs', 'x402/meter-api-server.mjs']) {
    const r = spawnSync(process.execPath, [join(ROOT, script), '--help'], { encoding: 'utf8' });
    assert.equal(r.status, 0, script + ' --help exited ' + r.status + ': ' + r.stderr);
    assert.match(r.stdout, /Usage:/);
  }
});
