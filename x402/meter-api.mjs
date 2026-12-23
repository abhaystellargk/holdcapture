// Metered API (resource server). GET /job?units=N runs a deterministic job priced per unit.
// Without a payment it answers 402 with PAYMENT-REQUIRED (hold up to maxHold, paymentFlow: "escrow").
// With PAYMENT-SIGNATURE it asks the facilitator to verify and settle (place the hold), runs the job,
// captures the actual cost and voids the rest. The result is returned only if the
// capture succeeded.
import { createHash } from 'node:crypto';
import { HEADERS, SCHEME, NETWORK, X402_VERSION, encodeHeader, decodeHeader } from './encoding.mjs';
import { listen, postJson } from './http.mjs';

export async function createMeterApi({ chain, facilitatorUrl, contractId, operatorPub, tokenId, payTo, feeReceiver, pricePerUnit, maxHold, feeBps = 100, port = 0, host = '127.0.0.1', healthExtra = {}, extraRoutes = null, facilitatorToken = '' }) {
  const operatorAuth = facilitatorToken ? { authorization: 'Bearer ' + facilitatorToken } : {};
  async function requirements(resourceUrl) {
    const now = await chain.ledgerTime();
    return {
      scheme: SCHEME, network: NETWORK, amount: maxHold.toString(), asset: tokenId, payTo, maxTimeoutSeconds: 300,
      resource: resourceUrl,
      extra: {
        paymentFlow: 'escrow', contractId, operator: operatorPub,
        preApprovalDeadline: String(now + 300), captureDeadline: String(now + 3600), refundDeadline: String(now + 86_400),
        minFeeBps: 0, maxFeeBps: 100, feeReceiver, pricePerUnit: pricePerUnit.toString(),
      },
    };
  }
  const issued = new Map(); // requirements we handed out, by salt-independent key (resource + deadlines)

  function runJob(units) {
    let h = Buffer.from('holdcapture-meter');
    for (let i = 0; i < units * 1000; i++) h = createHash('sha256').update(h).digest();
    return h.toString('hex');
  }

  const http = await listen(async ({ method, path, query, headers, body }) => {
    if (method === 'GET' && path === '/health') {
      return { body: { ok: true, facilitatorUrl, contractId, operator: operatorPub, tokenId, payTo, feeReceiver, pricePerUnit: pricePerUnit.toString(), maxHold: maxHold.toString(), ...healthExtra } };
    }
    if (extraRoutes) {
      const extra = await extraRoutes({ method, path, query, headers, body });
      if (extra) return extra;
    }
    if (method !== 'GET' || path !== '/job') return { status: 404, body: { error: 'not found' } };
    const units = Number(query.get('units') || '10');
    if (!Number.isInteger(units) || units < 1 || units > 1000) return { status: 400, body: { error: 'units must be 1..1000' } };
    const cost = BigInt(units) * pricePerUnit;
    if (cost > maxHold) return { status: 400, body: { error: 'job cost ' + cost + ' exceeds the maximum hold ' + maxHold } };
    const sig = headers[HEADERS.signature.toLowerCase()];
    if (!sig) {
      const req = await requirements('/job');
      issued.set(req.extra.captureDeadline + '|' + req.extra.refundDeadline, req);
      const body = { x402Version: X402_VERSION, error: 'payment required', resource: { url: '/job', description: 'metered hash job', mimeType: 'application/json' }, accepts: [req] };
      return { status: 402, headers: { [HEADERS.required]: encodeHeader(body) }, body };
    }
    let payload;
    try {
      payload = decodeHeader(sig);
    } catch {
      return { status: 400, body: { error: 'bad ' + HEADERS.signature } };
    }
    const ex = (payload.accepted && payload.accepted.extra) || {};
    const req = issued.get(ex.captureDeadline + '|' + ex.refundDeadline);
    if (!req) return { status: 402, body: { error: 'payment does not match any requirements this server issued' } };
    const v = await postJson(facilitatorUrl + '/verify', { paymentPayload: payload, paymentRequirements: req });
    if (!v.body.isValid) return { status: 402, body: { error: 'payment invalid: ' + v.body.invalidReason } };
    const s = await postJson(facilitatorUrl + '/settle', { paymentPayload: payload, paymentRequirements: req });
    if (!s.body.success) return { status: 402, body: { error: 'settle failed: ' + s.body.errorReason } };
    const result = runJob(units);
    const cap = await postJson(facilitatorUrl + '/capture', { paymentInfo: payload.payload.paymentInfo, amount: cost.toString(), feeBps }, operatorAuth);
    const vd = await postJson(facilitatorUrl + '/void', { paymentInfo: payload.payload.paymentInfo }, operatorAuth);
    const response = { ...s.body, extensions: { ...s.body.extensions, captured: cost.toString(), captureTransaction: cap.body.transaction, capture: cap.body, voidTransaction: vd.body.transaction, void: vd.body } };
    const paymentResponse = { [HEADERS.response]: encodeHeader(response) };
    if (!cap.body.success) {
      const left = vd.body.success ? 'the hold was voided' : 'the void failed too; the payer can reclaim the hold after the capture deadline';
      return { status: 500, headers: paymentResponse, body: { error: 'capture failed: ' + (cap.body.errorReason || cap.body.error) + '; ' + left, units, cost: cost.toString() } };
    }
    // the payer has paid once captured, so deliver even if voiding the remainder failed (PAYMENT-RESPONSE reports it)
    return { status: 200, headers: paymentResponse, body: { units, cost: cost.toString(), result } };
  }, { port, host });
  return { url: http.url, port: http.port, close: http.close };
}
