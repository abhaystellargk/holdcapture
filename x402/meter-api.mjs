// Metered API (resource server). GET /job?units=N runs a deterministic job priced per unit; pass job to sell your own.
// Without a payment it answers 402 with PAYMENT-REQUIRED (hold up to maxHold, paymentFlow: "escrow").
// With PAYMENT-SIGNATURE it asks the facilitator to verify and settle (place the hold), runs the job,
// captures the actual cost and voids the rest. The result is returned only if the
// capture succeeded.
import { createHash } from 'node:crypto';
import { HEADERS, SCHEME, NETWORK, X402_VERSION, encodeHeader, decodeHeader } from './encoding.mjs';
import { listen, postJson } from './http.mjs';
import { PR4124_ESCROW, isPr4124, paymentInfoFromPayload, signConsent } from './pr4124.mjs';

/** Highest fee the payer is asked to sign for. */
export const MAX_FEE_BPS = 100;

/**
 * job, optional: { path, description, run({ query }) -> { cost: bigint, body } } replaces the demo job. Its cost is known only
 * after it ran: a throw means nothing is charged, and a cost above maxHold is charged as maxHold, the most the payer signed for.
 * pr4124, optional: { binding, consent } also offers the format of x402 PR #4124; consent is the keypair that approves each capture there.
 */
export async function createMeterApi({ chain, facilitatorUrl, contractId, operatorPub, tokenId, payTo, feeReceiver, pricePerUnit, maxHold, feeBps = 100, port = 0, host = '127.0.0.1', healthExtra = {}, extraRoutes = null, facilitatorToken = '', job = null, pr4124 = null }) {
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > MAX_FEE_BPS) throw new Error('feeBps must be an integer from 0 to ' + MAX_FEE_BPS);
  if ((!job && pricePerUnit <= 0n) || maxHold <= 0n) throw new Error('pricePerUnit and maxHold must be above zero');
  const operatorAuth = facilitatorToken ? { authorization: 'Bearer ' + facilitatorToken } : {};
  async function requirements(resourceUrl) {
    const now = await chain.ledgerTime();
    return {
      scheme: SCHEME, network: NETWORK, amount: maxHold.toString(), asset: tokenId, payTo, maxTimeoutSeconds: 300,
      resource: resourceUrl,
      extra: {
        paymentFlow: 'escrow', contractId, operator: operatorPub,
        preApprovalDeadline: String(now + 300), captureDeadline: String(now + 3600), refundDeadline: String(now + 86_400),
        minFeeBps: 0, maxFeeBps: feeReceiver ? MAX_FEE_BPS : 0, feeReceiver, ...(job ? {} : { pricePerUnit: pricePerUnit.toString() }),
      },
    };
  }
  /** The same offer in the format of x402 PR #4124: same price, token, receiver and deadlines, but its own contract. */
  function requirementsPr4124(own) {
    const ex = own.extra;
    return {
      scheme: SCHEME, network: NETWORK, amount: own.amount, asset: own.asset, payTo, maxTimeoutSeconds: own.maxTimeoutSeconds,
      extra: {
        areFeesSponsored: true, authCaptureEscrow: PR4124_ESCROW, captureAuthorizer: operatorPub, receiverAuthorizer: pr4124.consent.publicKey(),
        paymentFlow: 'escrow', captureMode: 'sync', captureDeadline: Number(ex.captureDeadline), refundDeadline: Number(ex.refundDeadline),
        minFeeBps: 0, maxFeeBps: ex.maxFeeBps, ...(feeReceiver ? { feeRecipient: feeReceiver } : {}),
      },
    };
  }
  const issued = new Map(); // requirements we handed out, by salt-independent key (format + deadlines)
  const issuedKey = (ex) => (ex.authCaptureEscrow ? 'pr4124|' : '') + ex.captureDeadline + '|' + ex.refundDeadline;

  /** Remembers what was offered; offers past their pre-approval deadline can no longer be paid, so they are dropped. */
  function remember(req) {
    const now = Number(req.extra.captureDeadline) - 3600;
    for (const [k, r] of issued) if (Number(r.extra.captureDeadline) - 3300 <= now) issued.delete(k);
    issued.set(issuedKey(req.extra), req);
  }
  /** Facilitator call that never throws, so a lost connection after settle still leads to a void attempt. */
  async function ask(path, body, auth) {
    try {
      const { body: b } = await postJson(facilitatorUrl + path, body, auth);
      return b.success ? b : { ...b, success: false, errorReason: b.errorReason || b.error || 'unknown facilitator error' };
    } catch (e) {
      return { success: false, errorReason: 'facilitator unreachable: ' + ((e && e.message) || e), uncertain: true };
    }
  }

  const jobPath = job ? job.path || '/' : '/job';
  function runJob(units) {
    let h = Buffer.from('holdcapture-meter');
    for (let i = 0; i < units * 1000; i++) h = createHash('sha256').update(h).digest();
    return h.toString('hex');
  }

  const http = await listen(async ({ method, path, query, headers, body }) => {
    if (method === 'GET' && path === '/health') {
      return { body: { ok: true, facilitatorUrl, contractId, operator: operatorPub, tokenId, payTo, feeReceiver, pricePerUnit: job ? null : pricePerUnit.toString(), maxHold: maxHold.toString(), ...healthExtra } };
    }
    if (extraRoutes) {
      const extra = await extraRoutes({ method, path, query, headers, body });
      if (extra) return extra;
    }
    if (method !== 'GET' || path !== jobPath) return { status: 404, body: { error: 'not found' } };
    const units = job ? undefined : Number(query.get('units') || '10');
    if (!job && (!Number.isInteger(units) || units < 1 || units > 1000)) return { status: 400, body: { error: 'units must be 1..1000' } };
    let cost = job ? 0n : BigInt(units) * pricePerUnit;
    if (cost > maxHold) return { status: 400, body: { error: 'job cost ' + cost + ' exceeds the maximum hold ' + maxHold } };
    const sig = headers[HEADERS.signature.toLowerCase()];
    if (!sig) {
      const req = await requirements(jobPath);
      const accepts = pr4124 ? [req, requirementsPr4124(req)] : [req];
      accepts.forEach(remember);
      const body = { x402Version: X402_VERSION, error: 'payment required', resource: { url: jobPath, description: job ? job.description || 'metered job' : 'metered hash job', mimeType: 'application/json' }, accepts };
      return { status: 402, headers: { [HEADERS.required]: encodeHeader(body) }, body };
    }
    let payload;
    try {
      payload = decodeHeader(sig);
    } catch {
      return { status: 400, body: { error: 'bad ' + HEADERS.signature } };
    }
    const ex = (payload.accepted && payload.accepted.extra) || {};
    const req = issued.get(issuedKey(ex));
    if (!req) return { status: 402, body: { error: 'payment does not match any requirements this server issued' } };
    const v = await postJson(facilitatorUrl + '/verify', { paymentPayload: payload, paymentRequirements: req });
    if (!v.body.isValid) return { status: 402, body: { error: 'payment invalid: ' + v.body.invalidReason } };
    const theirs = isPr4124(req);
    const paymentInfo = theirs ? paymentInfoFromPayload(req, payload.payload) : payload.payload.paymentInfo;
    /** Finishes the hold: type 'capture' or 'void'. In the PR #4124 format a capture also returns the rest, in one transaction. */
    const finish = async (type) => {
      if (!theirs) return ask('/' + type, type === 'capture' ? { paymentInfo, amount: cost.toString(), feeBps } : { paymentInfo }, operatorAuth);
      try {
        const p = await signConsent({ chain, ...pr4124, paymentInfo, type, amount: cost, feeBps });
        return await ask('/settle', { paymentPayload: { x402Version: X402_VERSION, payload: p }, paymentRequirements: req });
      } catch (e) {
        return { success: false, errorReason: String((e && e.message) || e).slice(0, 200) };
      }
    };
    const settled = await ask('/settle', { paymentPayload: payload, paymentRequirements: req });
    if (!settled.success) {
      if (settled.uncertain) await finish('void'); // give the money back if the hold did land
      return { status: 402, body: { error: 'settle failed: ' + settled.errorReason } };
    }
    let answer;
    if (job) {
      try {
        const r = await job.run({ query });
        if (typeof r.cost !== 'bigint' || r.cost < 0n) throw new Error('run() must return a cost of zero or more');
        cost = r.cost > maxHold ? maxHold : r.cost;
        answer = r.body;
      } catch (e) {
        console.error('paid job failed, returning the hold:', e);
      }
      if (answer === undefined || cost === 0n) {
        const vd = await finish('void');
        const response = { ...settled, extensions: { ...settled.extensions, captured: '0', voidTransaction: vd.transaction, void: vd } };
        const failed = { error: 'the job failed; nothing was charged' + (vd.success ? ' and the hold was returned' : '; reclaim the hold after the capture deadline') };
        return { status: answer === undefined ? 500 : 200, headers: { [HEADERS.response]: encodeHeader(response) }, body: answer === undefined ? failed : answer };
      }
    } else {
      answer = { units, cost: cost.toString(), result: runJob(units) };
    }
    const cap = await finish('capture');
    const vd = theirs && cap.success ? cap : await finish('void');
    const response = { ...settled, extensions: { ...settled.extensions, captured: cap.success ? cost.toString() : '0', captureTransaction: cap.transaction, capture: cap, voidTransaction: vd.transaction, void: vd } };
    const paymentResponse = { [HEADERS.response]: encodeHeader(response) };
    if (!cap.success) {
      const left = vd.success ? 'the hold was voided' : 'the void failed too; the payer can reclaim the hold after the capture deadline';
      return { status: 500, headers: paymentResponse, body: { error: 'capture failed: ' + cap.errorReason + '; ' + left, units, cost: cost.toString() } };
    }
    // the payer has paid once captured, so deliver even if voiding the remainder failed (PAYMENT-RESPONSE reports it)
    return { status: 200, headers: paymentResponse, body: answer };
  }, { port, host });
  return { url: http.url, port: http.port, close: http.close };
}
