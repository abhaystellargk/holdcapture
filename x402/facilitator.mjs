// Local x402 facilitator for the Stellar auth-capture binding (draft).
// Standard endpoints: GET /health, GET /supported, POST /verify, POST /settle (settle = place the hold with the payer's signed entry).
// After the hold, POST /settle with payload.type "capture" (optionally voidRemainder) or "void" finishes it, as in upstream v1.1.
// POST /capture and POST /void do the same as plain calls (extension endpoints, not in the x402 core spec).
// It holds the operator key (in memory) and pays every fee, from the operator's account or from extra sending accounts (lanes).
import { createHash, timingSafeEqual } from 'node:crypto';
import { xdr, Address, rpc } from '@stellar/stellar-sdk';
import { SCHEME, NETWORK, X402_VERSION, infoFromJson } from './encoding.mjs';
import { listen } from './http.mjs';
import { simulateSigned } from '../client/ops.mjs';
import { Lanes, paymentKey } from '../client/lanes.mjs';
import { isPr4124 } from './pr4124.mjs';

const digest = (s) => createHash('sha256').update(s).digest();

/**
 * lanes: HoldClients that may send at the same time (see client/lanes.mjs); by default only hold, so one transaction at a time.
 * pr4124: createPr4124Facilitator(), to also accept the format and contract of x402 PR #4124.
 * authToken, when set, is required as "Authorization: Bearer <token>" on the operator actions /capture and /void.
 */
export async function createFacilitator({ chain, operator, hold, port = 0, host = '127.0.0.1', authToken = '', lanes = new Lanes([hold]), pr4124 = null }) {
  const contractId = hold.contractId;
  const errorByCode = hold.errors;

  const reasonOf = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);

  /** Every check of /verify; returns { isValid, invalidReason?, payer?, tx?, sim?, info?, amount? }. */
  async function check(paymentPayload, requirements, via = hold) {
    const bad = (invalidReason) => ({ isValid: false, invalidReason });
    try {
      if (!paymentPayload || !requirements) return bad('missing paymentPayload or paymentRequirements');
      if (paymentPayload.x402Version !== X402_VERSION) return bad('unsupported x402Version');
      const acc = paymentPayload.accepted || {};
      if (acc.scheme !== SCHEME || acc.network !== NETWORK || requirements.scheme !== SCHEME || requirements.network !== NETWORK) return bad('scheme/network mismatch');
      for (const k of ['amount', 'asset', 'payTo']) if (String(acc[k]) !== String(requirements[k])) return bad('accepted.' + k + ' differs from the requirements');
      const ex = requirements.extra || {};
      if (ex.paymentFlow !== 'escrow') {
        return bad('paymentFlow must be "escrow" (got ' + (ex.paymentFlow === undefined ? 'no paymentFlow' : String(ex.paymentFlow)) + '); this facilitator settles holds via the escrow flow');
      }
      const accEx = acc.extra || {};
      if (accEx.paymentFlow !== 'escrow') {
        return bad('accepted.extra.paymentFlow must be "escrow" (got ' + (accEx.paymentFlow === undefined ? 'no paymentFlow' : String(accEx.paymentFlow)) + ')');
      }
      if (ex.contractId !== contractId || ex.operator !== operator.publicKey()) return bad('requirements name another contract or operator');
      const p = paymentPayload.payload || {};
      const info = infoFromJson(p.paymentInfo || {});
      const amount = BigInt(p.amount);
      // business terms: the hold must be exactly what the resource server asked for
      if (info.operator !== operator.publicKey()) return bad('paymentInfo.operator is not this facilitator');
      if (info.receiver !== requirements.payTo) return bad('paymentInfo.receiver differs from payTo');
      if (info.token !== requirements.asset) return bad('paymentInfo.token differs from asset');
      // the hold must cover the full required amount: a smaller one could not pay for the job
      if (amount <= 0n || amount !== BigInt(requirements.amount) || amount > info.max_amount) return bad('hold amount must equal the required amount and be within max_amount');
      if (info.min_fee_bps !== ex.minFeeBps || info.max_fee_bps !== ex.maxFeeBps || (info.fee_receiver ?? null) !== (ex.feeReceiver ?? null)) return bad('fee terms differ from the requirements');
      // pre-approval too: a later one would allow a hold placed too late to capture
      if (String(info.pre_approval_expiry) !== String(ex.preApprovalDeadline) || String(info.authorization_expiry) !== String(ex.captureDeadline) || String(info.refund_expiry) !== String(ex.refundDeadline)) return bad('deadlines differ from the requirements');
      // the signed entry must be the payer's and authorize exactly authorize(info, amount) -> token.transfer
      const signed = xdr.SorobanAuthorizationEntry.fromXDR(p.authorizationEntry, 'base64');
      const cred = signed.credentials.address || signed.credentials.addressV2;
      if (!cred) return bad('authorizationEntry is not an address-credential entry');
      if (Address.fromScAddress(cred.address).toString() !== info.payer) return bad('authorizationEntry is not signed for paymentInfo.payer');
      const latest = (await chain.server.getLatestLedger()).sequence;
      if (cred.signatureExpirationLedger <= latest) return bad('authorizationEntry signature has expired');
      const { tx, sim, error, stage } = await simulateSigned(chain, { ...via, operator, contractId, errors: errorByCode }, info, amount, signed);
      if (stage === 'entry') return bad('authorizationEntry does not authorize exactly authorize(paymentInfo, amount) with its token transfer (tampered payload?)');
      if (error) return bad((stage === 'call' ? 'authorize would fail: ' : 'authorize rejected in simulation: ') + (error.code ? error.name + ' (' + error.code + ')' : error.message));
      return { isValid: true, payer: info.payer, tx, sim, info, amount };
    } catch (e) {
      return bad('malformed payload: ' + String((e && e.message) || e));
    }
  }

  async function verify(paymentPayload, paymentRequirements) {
    const r = await check(paymentPayload, paymentRequirements);
    return r.isValid ? { isValid: true, payer: r.payer } : { isValid: false, invalidReason: r.invalidReason };
  }

  async function settleVia(via, paymentPayload, paymentRequirements) {
    const r = await check(paymentPayload, paymentRequirements, via);
    if (!r.isValid) return { success: false, errorReason: r.invalidReason, network: NETWORK, transaction: '' };
    const prepared = rpc.assembleTransaction(r.tx, r.sim).build();
    let sent;
    try {
      sent = await chain.submit(prepared, [via.source || operator], 'x402 settle (authorize)');
    } catch (e) {
      // it may still have landed (e.g. a timeout while waiting), so the caller should try to void it
      return { success: false, errorReason: reasonOf(e), network: NETWORK, transaction: '', uncertain: true };
    }
    return {
      success: true, payer: r.payer, transaction: sent.hash, network: NETWORK,
      extensions: { paymentId: await hold.paymentId(r.info), held: r.amount.toString(), fee: sent.fee.toString(), rent: sent.rent.toString() },
    };
  }

  // the same payment stays in order: a second settle must see the first one, or it would fail on chain as "uncertain" and get voided
  const settle = (p, r) => lanes.run((via) => settleVia(via, p, r), { key: paymentKey(p && p.payload && p.payload.paymentInfo) });

  /** Runs an operator action in turn; a thrown error becomes a normal { success: false } answer. */
  const operatorAction = (fn, info) => lanes.run(fn, { key: paymentKey(info) }).catch((e) => ({ success: false, errorReason: reasonOf(e) }));

  async function capture(via, { paymentInfo, amount, feeBps }) {
    const res = await via.capture(infoFromJson(paymentInfo), BigInt(amount), feeBps);
    return res.ok ? { success: true, transaction: res.hash, fee: res.fee.toString(), rent: res.rent.toString() } : { success: false, errorReason: res.error.name + ' (' + res.error.code + ')' };
  }

  async function voidHold(via, { paymentInfo }) {
    const res = await via.voidHold(infoFromJson(paymentInfo));
    return res.ok ? { success: true, transaction: res.hash, fee: res.fee.toString(), rent: res.rent.toString() } : { success: false, errorReason: res.error.name + ' (' + res.error.code + ')' };
  }

  /** Upstream-style lifecycle settle: { type: 'capture' | 'void', paymentInfo, amount, feeBps, voidRemainder }. */
  async function lifecycle(via, p, requirements) {
    const no = (errorReason) => ({ success: false, errorReason, network: NETWORK, transaction: '' });
    if (p.type !== 'capture' && p.type !== 'void') return no('unsupported payload.type ' + p.type + ' (capture or void)');
    if (!requirements || requirements.scheme !== SCHEME || requirements.network !== NETWORK) return no('scheme/network mismatch');
    const info = infoFromJson(p.paymentInfo || {});
    if (info.operator !== operator.publicKey()) return no('paymentInfo.operator is not this facilitator');
    if (info.token !== requirements.asset || info.receiver !== requirements.payTo) return no('paymentInfo differs from the requirements');
    if (p.type === 'void') return { network: NETWORK, payer: info.payer, transaction: '', ...(await voidHold(via, p)) };
    const cap = await capture(via, p);
    if (!cap.success) return { ...no(cap.errorReason), payer: info.payer };
    const out = { ...cap, network: NETWORK, payer: info.payer, amount: String(p.amount) };
    // two transactions here (the contract has no combined call), so the void result is reported on its own
    if (p.voidRemainder) out.extensions = { void: await voidHold(via, p).catch((e) => ({ success: false, errorReason: reasonOf(e) })) };
    return out;
  }

  const authorized = (headers) => !authToken || timingSafeEqual(digest(String(headers.authorization || '')), digest('Bearer ' + authToken));

  const http = await listen(async ({ method, path, headers, body }) => {
    if (method === 'GET' && path === '/health') return { body: { ok: true, scheme: SCHEME, network: NETWORK, contractId, operator: operator.publicKey() } };
    if (method === 'GET' && path === '/supported') return { body: { kinds: [{ x402Version: X402_VERSION, scheme: SCHEME, network: NETWORK, extra: { contractId, operator: operator.publicKey(), paymentFlow: 'escrow' } }, ...(pr4124 ? [pr4124.kind] : [])] } };
    if (method !== 'POST' || !body) return { status: 404, body: { error: 'not found' } };
    if (pr4124 && isPr4124(body.paymentRequirements)) {
      // no token needed to finish these: the escrow contract itself demands the receiver's signed consent
      if (path === '/verify') return { body: await pr4124.verify(body.paymentPayload, body.paymentRequirements) };
      if (path === '/settle') return { body: await lanes.run(() => pr4124.settle(body.paymentPayload, body.paymentRequirements), { main: true }) };
    }
    if (path === '/verify') return { body: await verify(body.paymentPayload, body.paymentRequirements) };
    const type = path === '/settle' && body.paymentPayload && body.paymentPayload.payload && body.paymentPayload.payload.type;
    if ((path === '/capture' || path === '/void' || type) && !authorized(headers)) return { status: 401, body: { success: false, errorReason: 'missing or wrong facilitator token', error: 'unauthorized' } };
    if (type) return { body: await operatorAction((via) => lifecycle(via, body.paymentPayload.payload, body.paymentRequirements), body.paymentPayload.payload.paymentInfo) };
    if (path === '/settle') return { body: await settle(body.paymentPayload, body.paymentRequirements) };
    if (path === '/capture') return { body: await operatorAction((via) => capture(via, body), body.paymentInfo) };
    if (path === '/void') return { body: await operatorAction((via) => voidHold(via, body), body.paymentInfo) };
    return { status: 404, body: { error: 'not found' } };
  }, { port, host });
  return { url: http.url, port: http.port, close: http.close, verify, settle };
}
