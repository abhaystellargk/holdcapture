// Scene E: x402 auth-capture. An agent pays a metered API with a 0.50 hold; the API captures the actual cost
// (10 units x 0.0137 = 0.137 at 1%) and voids the rest. Local facilitator + meter API on 127.0.0.1.
import { contract, Keypair } from '@stellar/stellar-sdk';
import { createFacilitator } from '../x402/facilitator.mjs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { payForJob, signPayment } from '../x402/agent.mjs';
import { HEADERS, decodeHeader, encodeHeader } from '../x402/encoding.mjs';
import { postJson } from '../x402/http.mjs';

export async function sceneE(ctx) {
  const { chain, wasm, hc, C, tok, payer, operator, receiver, feeRecv, U, F, log, mustRow, attackRow, expected, checkBalances } = ctx;
  const fac = await createFacilitator({ chain, operator, hold: hc });
  const api = await createMeterApi({
    chain, facilitatorUrl: fac.url, contractId: C, operatorPub: operator.publicKey(), tokenId: tok.tokenId,
    payTo: receiver.publicKey(), feeReceiver: feeRecv.publicKey(), pricePerUnit: U('0.0137'), maxHold: U('0.50'),
  });
  // the agent has only public data: an spec-aware client whose simulated invoker is the operator (no keys)
  const agentHold = { client: await contract.Client.fromWasm(wasm, { contractId: C, networkPassphrase: chain.passphrase, rpcUrl: chain.cfg.rpcUrl, server: chain.server, publicKey: operator.publicKey() }) };
  const limits = { asset: tok.tokenId, maxAmount: U('0.50') }; // the agent's own cap, whatever the server asks for
  try {
    const sup = await (await fetch(fac.url + '/supported')).json();
    mustRow('E', 'facilitator /supported lists auth-capture on stellar:testnet', sup.kinds && sup.kinds[0].scheme === 'auth-capture');

    const run = await payForJob({ chain, hold: agentHold, payer, url: api.url + '/job?units=10', limits });
    const pr = run.paymentResponse || {};
    const ex = pr.extensions || {};
    mustRow('E', 'agent: 402 + PAYMENT-REQUIRED, signs only its own entry, retries with PAYMENT-SIGNATURE -> 200 (hold 0.50)',
      run.status === 200 && pr.success === true, 'status ' + run.status + (run.body.error ? ' ' + run.body.error : ''), { hash: pr.transaction, fee: BigInt(ex.fee || 0), rent: BigInt(ex.rent || 0) }, 'authorize');
    if (run.status !== 200) return;
    mustRow('E', 'meter API captured the actual cost 0.137 at 1% and voided 0.363', ex.capture && ex.capture.success && ex.void && ex.void.success, '', null);
    ctx.txRow('E', 'capture 0.137 (x402)', ex.captureTransaction, BigInt(ex.capture.fee), 'capture', BigInt(ex.capture.rent || 0));
    ctx.txRow('E', 'void 0.363 (x402)', ex.voidTransaction, BigInt(ex.void.fee), 'void_hold', BigInt(ex.void.rent || 0));
    expected.payer -= U('0.137'); expected.receiver += U('0.13563'); expected['fee receiver'] += U('0.00137');
    await checkBalances('E', ['payer', 'receiver', 'fee receiver', 'contract']);

    // negatives
    const p = decodeHeader(run.payloadHeader);
    const t1 = structuredClone(p);
    t1.payload.paymentInfo.salt = String(BigInt(t1.payload.paymentInfo.salt) + 1n);
    const r1 = await fetch(api.url + '/job?units=10', { headers: { [HEADERS.signature]: encodeHeader(t1) } });
    const b1 = await r1.json();
    attackRow('tampered PAYMENT-SIGNATURE (paymentInfo changed after signing)', '402, entry mismatch', r1.status + ' ' + b1.error, r1.status === 402 && /does not authorize exactly/.test(b1.error));
    const t2 = structuredClone(p);
    t2.payload.paymentInfo.receiver = Keypair.random().publicKey();
    const r2 = await fetch(api.url + '/job?units=10', { headers: { [HEADERS.signature]: encodeHeader(t2) } });
    const b2 = await r2.json();
    attackRow('tampered PAYMENT-SIGNATURE (receiver swapped)', '402, receiver differs', r2.status + ' ' + b2.error, r2.status === 402 && /receiver/.test(b2.error));
    const r3 = await fetch(api.url + '/job?units=10', { headers: { [HEADERS.signature]: run.payloadHeader } });
    const b3 = await r3.json();
    attackRow('replay of the settled PAYMENT-SIGNATURE', '402, rejected on chain', r3.status + ' ' + b3.error, r3.status === 402 && /AlreadyCollected|Error\(Auth/.test(b3.error));
    const r4 = await fetch(api.url + '/job?units=50');
    attackRow('job priced above the maximum hold (50 units = 0.685)', '400 before any hold', String(r4.status), r4.status === 400);

    // over-cap capture on a live 0.50 hold
    const fresh = decodeHeader((await fetch(api.url + '/job?units=10')).headers.get(HEADERS.required)).accepts[0];
    const pay2 = await signPayment({ chain, hold: agentHold, payer, requirements: fresh, limits });
    const s2 = await postJson(fac.url + '/settle', { paymentPayload: pay2, paymentRequirements: fresh });
    mustRow('E', 'setup: second 0.50 hold settled through the facilitator', s2.body.success === true, s2.body.errorReason || '', { hash: s2.body.transaction, fee: BigInt((s2.body.extensions || {}).fee || 0), rent: BigInt((s2.body.extensions || {}).rent || 0) }, 'authorize');
    expected.payer -= U('0.50'); expected.contract += U('0.50');
    const c2 = await postJson(fac.url + '/capture', { paymentInfo: pay2.payload.paymentInfo, amount: U('0.60').toString(), feeBps: 100 });
    attackRow('capture 0.60 on a 0.50 hold (over cap)', 'ExceedsCapturable (9)', c2.body.success ? 'SUCCEEDED' : c2.body.errorReason, !c2.body.success && /ExceedsCapturable \(9\)/.test(c2.body.errorReason));
    const v2 = await postJson(fac.url + '/settle', { paymentPayload: { x402Version: 2, payload: { type: 'void', paymentInfo: pay2.payload.paymentInfo } }, paymentRequirements: fresh });
    mustRow('E', 'cleanup: void the second hold through /settle, payload.type "void" (0.50 back to the agent)', v2.body.success === true, v2.body.errorReason || '', { hash: v2.body.transaction, fee: BigInt(v2.body.fee || 0), rent: BigInt(v2.body.rent || 0) }, 'void_hold');
    expected.payer += U('0.50'); expected.contract -= U('0.50');
    await checkBalances('E', ['payer', 'contract']);
  } finally {
    await api.close();
    await fac.close();
  }
}
