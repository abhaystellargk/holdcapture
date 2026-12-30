// The other Stellar binding of x402 "auth-capture": the open proposal x402-foundation/x402 PR #4124, with its own escrow
// contract on testnet. Written from its spec text, so a HoldCapture agent, server and facilitator also work with that format.
// Covered: the "escrow" flow (authorize, capture with voidRemainder, void). Not covered: the "authorization" flow (charge)
// and refund. The proposal is not merged and may change; the pinned WASM hash makes a changed contract fail loudly.
import { createHash, randomBytes } from 'node:crypto';
import { Address, Operation, StrKey, authorizeEntry, contract, rpc, xdr } from '@stellar/stellar-sdk';
import { SCHEME, NETWORK, X402_VERSION } from './encoding.mjs';
import { errorTable, simulateEntries } from '../client/ops.mjs';
import { retryRead } from '../client/chain.mjs';
import { checkPayerEntry } from '../client/sign.mjs';

export const PR4124_ESCROW = 'CCB3W5542IQIVWT3ZDTSQIN2LPRMVYLZ2KKQOJT2CTIIDDTYIQVHHCCI';
export const PR4124_WASM_SHA256 = 'e56b9e420a014d834b159457ed47abd982fb9512b4f87d9757a68048e8af5556';
const LEDGER_SECONDS = 5;

export const isPr4124 = (requirements) => Boolean(requirements && requirements.extra && requirements.extra.authCaptureEscrow);

/** Loads the contract's interface from testnet and checks that it is the build this module was written for. */
export async function openPr4124(chain) {
  const wasm = await retryRead(() => chain.server.getContractWasmByContractId(PR4124_ESCROW));
  if (createHash('sha256').update(wasm).digest('hex') !== PR4124_WASM_SHA256) throw new Error('the PR #4124 escrow contract has changed; this module has to be checked against it again');
  const client = await contract.Client.fromWasm(Buffer.from(wasm), { contractId: PR4124_ESCROW, networkPassphrase: chain.passphrase, rpcUrl: chain.cfg.rpcUrl, server: chain.server });
  return { spec: client.spec, errors: errorTable(client.spec) };
}

/** PaymentInfo (JSON form of the spec) from the requirements plus the three values the payer chose. */
export function paymentInfoOf(requirements, { payer, salt, preApprovalExpiry }) {
  const ex = requirements.extra;
  return {
    operator: ex.captureAuthorizer, payer, receiver: requirements.payTo, receiverAuthorizer: ex.receiverAuthorizer ?? null,
    token: requirements.asset, maxAmount: String(requirements.amount), preApprovalExpiry, authorizationExpiry: ex.captureDeadline,
    refundExpiry: ex.refundDeadline, minFeeBps: ex.minFeeBps, maxFeeBps: ex.maxFeeBps, feeReceiver: ex.feeRecipient ?? null, salt,
  };
}

/** JSON PaymentInfo -> the contract's struct. Throws on anything malformed. */
export function structOf(info) {
  if (!/^[0-9a-f]{64}$/i.test(String(info.salt))) throw new Error('salt must be 32 bytes of hex');
  for (const k of ['preApprovalExpiry', 'authorizationExpiry', 'refundExpiry', 'minFeeBps', 'maxFeeBps']) {
    if (!Number.isSafeInteger(info[k]) || info[k] < 0) throw new Error(k + ' must be a non-negative integer');
  }
  if (!/^\d+$/.test(String(info.maxAmount))) throw new Error('maxAmount must be a decimal string');
  return {
    operator: info.operator, payer: info.payer, receiver: info.receiver, receiver_authorizer: info.receiverAuthorizer ?? undefined,
    token: info.token, max_amount: BigInt(info.maxAmount), pre_approval_expiry: BigInt(info.preApprovalExpiry),
    authorization_expiry: BigInt(info.authorizationExpiry), refund_expiry: BigInt(info.refundExpiry), min_fee_bps: info.minFeeBps,
    max_fee_bps: info.maxFeeBps, fee_receiver: info.feeReceiver ?? undefined, salt: Buffer.from(info.salt, 'hex'),
  };
}

/** Contract function and arguments of a payload. */
function callOf(binding, payload, info) {
  const payment_info = structOf(info);
  if (!payload.type) return ['authorize', binding.spec.funcArgsToScVals('authorize', { payment_info })];
  if (payload.type === 'void') return ['void', binding.spec.funcArgsToScVals('void', { payment_info })];
  return ['capture', binding.spec.funcArgsToScVals('capture', {
    payment_info, amount: BigInt(payload.amount), fee_amount: BigInt(payload.feeAmount), fee_receiver: payload.feeReceiver ?? undefined, void_remainder: payload.voidRemainder === true,
  })];
}

const credentialsOf = (e) => e.credentials.address || e.credentials.addressV2;
const signerOf = (e) => { const c = credentialsOf(e); return c ? Address.fromScAddress(c.address).toString() : null; };

/** Simulates a call from the operator's account and returns the entry that `who` has to sign, unsigned. */
async function entryFor(chain, operator, [fn, args], who, errors) {
  const tx = await chain.build(operator, [Operation.invokeContractFunction({ contract: PR4124_ESCROW, function: fn, args })]);
  const sim = await chain.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const m = /Error\(Contract, #(\d+)\)/.exec(sim.error);
    throw new Error(fn + ' would fail: ' + (m && errors[m[1]] ? errors[m[1]].name : String(sim.error).split('\n')[0].slice(0, 200)));
  }
  const mine = sim.result.auth.filter((e) => signerOf(e) === who);
  if (mine.length !== 1) throw new Error('expected one entry for ' + who + ', got ' + mine.length);
  return mine[0];
}

/** Payer: signs the collect entry. The caller has already checked its own limits (see agent.mjs). */
export async function signPr4124({ chain, payer, requirements, now }) {
  const binding = await openPr4124(chain);
  const ex = requirements.extra;
  const me = payer.publicKey();
  if (ex.authCaptureEscrow !== PR4124_ESCROW) throw new Error('agent: the server names another escrow contract (' + ex.authCaptureEscrow + ')');
  if (ex.paymentFlow !== undefined && ex.paymentFlow !== 'escrow') throw new Error('agent: only paymentFlow "escrow" is supported');
  if (!Number.isInteger(requirements.maxTimeoutSeconds) || requirements.maxTimeoutSeconds < 1 || requirements.maxTimeoutSeconds > 3600) throw new Error('agent: maxTimeoutSeconds must be 1 to 3600');
  const chosen = { salt: randomBytes(32).toString('hex'), preApprovalExpiry: Math.min(now + requirements.maxTimeoutSeconds, ex.captureDeadline) };
  const info = paymentInfoOf(requirements, { payer: me, ...chosen });
  const entry = await entryFor(chain, ex.captureAuthorizer, callOf(binding, {}, info), me, binding.errors);
  const problems = checkPayerEntry(entry, { payer: me, contractId: PR4124_ESCROW, fn: 'authorize', token: requirements.asset, amount: BigInt(requirements.amount) });
  if (problems.length) throw new Error('agent: refusing to sign: ' + problems.join('; '));
  const latest = (await chain.server.getLatestLedger()).sequence;
  const signed = await authorizeEntry(entry, payer, latest + Math.ceil(requirements.maxTimeoutSeconds / LEDGER_SECONDS), chain.passphrase);
  return { x402Version: X402_VERSION, accepted: requirements, payload: { authorizationEntry: signed.toXDR('base64'), ...chosen } };
}

/** Server: PaymentInfo of a paid request, to store and to finish the payment with. */
export function paymentInfoFromPayload(requirements, payload) {
  const payer = signerOf(xdr.SorobanAuthorizationEntry.fromXDR(payload.authorizationEntry, 'base64'));
  return paymentInfoOf(requirements, { payer, salt: payload.salt, preApprovalExpiry: payload.preApprovalExpiry });
}

/** Server: a capture or void payload with the signed consent of the receiver (or its receiverAuthorizer). */
export async function signConsent({ chain, binding, consent, paymentInfo, type, amount = 0n, feeBps = 0, voidRemainder = true }) {
  const payload = type === 'void' ? { type, paymentInfo } : {
    type, paymentInfo, amount: String(amount), feeAmount: String((BigInt(amount) * BigInt(feeBps)) / 10_000n), feeReceiver: paymentInfo.feeReceiver, voidRemainder,
  };
  const entry = await entryFor(chain, paymentInfo.operator, callOf(binding, payload, paymentInfo), consent.publicKey(), binding.errors);
  const latest = (await chain.server.getLatestLedger()).sequence;
  return { ...payload, consentEntry: (await authorizeEntry(entry, consent, latest + 60, chain.passphrase)).toXDR('base64') };
}

const PREFIX = 'invalid_auth_capture_stellar_';
class Invalid extends Error {
  constructor(code, detail) { super(PREFIX + code + (detail ? ': ' + detail : '')); }
}
const CONTRACT_CODES = {
  AlreadyCollected: 'already_collected', InsufficientAuthorization: 'insufficient_balance', ZeroAuthorization: 'insufficient_balance',
  AfterPreApprovalExpiry: 'expired', AfterAuthorizationExpiry: 'expired', AfterRefundExpiry: 'expired',
};

/** Facilitator side. operator is the source of every transaction and signs no auth entry, as the spec requires. */
export function createPr4124Facilitator({ chain, operator, binding }) {
  const me = operator.publicKey();
  const account = (a) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);

  async function check(paymentPayload, req) {
    const p = paymentPayload && paymentPayload.payload;
    const acc = paymentPayload && paymentPayload.accepted;
    if (!p || !req || paymentPayload.x402Version !== X402_VERSION) throw new Invalid('payload_format');
    if (req.scheme !== SCHEME || req.network !== NETWORK || (!p.type && (!acc || acc.scheme !== SCHEME || acc.network !== NETWORK))) throw new Invalid('payload_format', 'scheme or network');
    const ex = req.extra;
    if (ex.authCaptureEscrow !== PR4124_ESCROW) throw new Invalid('escrow_mismatch');
    if (ex.captureAuthorizer !== me) throw new Invalid('operator_not_admitted');
    if ((ex.paymentFlow !== undefined && ex.paymentFlow !== 'escrow') || ![undefined, 'capture', 'void'].includes(p.type)) throw new Invalid('unsupported_payment_flow');
    if (!(ex.captureDeadline <= ex.refundDeadline) || !(ex.minFeeBps >= 0 && ex.minFeeBps <= ex.maxFeeBps && ex.maxFeeBps <= 10_000) || (!ex.feeRecipient && ex.maxFeeBps !== 0)) throw new Invalid('extra');
    const raw = p.type ? p.consentEntry : p.authorizationEntry;
    const badEntry = p.type ? 'consent_entry' : 'authorization_entry';
    let signed;
    let info;
    let call;
    try {
      signed = xdr.SorobanAuthorizationEntry.fromXDR(raw, 'base64');
      info = p.type ? p.paymentInfo : paymentInfoOf(req, { payer: signerOf(signed), salt: p.salt, preApprovalExpiry: p.preApprovalExpiry });
      if (p.type === 'capture' && (BigInt(p.amount) <= 0n || BigInt(p.feeAmount) < 0n)) throw new Error('amount');
      call = callOf(binding, p, info);
    } catch (e) {
      throw new Invalid('payload_format', e.message);
    }
    if (p.type) {
      // field by field, except maxAmount, which the server may override when it finishes a payment
      const want = paymentInfoOf(req, info);
      for (const k of Object.keys(want)) if (k !== 'maxAmount' && String(info[k] ?? null) !== String(want[k] ?? null)) throw new Invalid('payload_format', 'paymentInfo.' + k + ' differs from the requirements');
    }
    const consent = info.receiverAuthorizer ?? info.receiver;
    if ([info.payer, info.receiver, info.token].some((a) => !account(a))) throw new Invalid('payload_format', 'address');
    if ([info.payer, info.receiver, info.receiverAuthorizer, info.feeReceiver, signerOf(signed)].includes(me)) throw new Invalid('facilitator_safety');
    if (signerOf(signed) !== (p.type ? consent : info.payer) || !credentialsOf(signed)) throw new Invalid(badEntry, 'signed by another address');
    const latest = (await chain.server.getLatestLedger()).sequence;
    const until = credentialsOf(signed).signatureExpirationLedger;
    if (until <= latest) throw new Invalid('expired');
    if (!p.type) {
      const now = await chain.ledgerTime();
      const window = req.maxTimeoutSeconds;
      // a few ledgers of tolerance: the payer read its ledger number a moment before this check
      if (until > latest + Math.ceil(window / LEDGER_SECONDS) + 3) throw new Invalid(badEntry, 'signature valid for too long');
      if (info.preApprovalExpiry <= now) throw new Invalid('expired');
      if (info.preApprovalExpiry > now + window + 15 || info.preApprovalExpiry > ex.captureDeadline) throw new Invalid('payload_format', 'preApprovalExpiry is too late');
      const wrong = checkPayerEntry(signed, { payer: info.payer, contractId: PR4124_ESCROW, fn: 'authorize', token: req.asset, amount: BigInt(info.maxAmount) });
      if (wrong.length) throw new Invalid(badEntry, wrong.join('; '));
    }
    const r = await simulateEntries(chain, { contractId: PR4124_ESCROW, errors: binding.errors, operator, source: operator, fn: call[0], args: call[1], signed: [signed] });
    if (r.stage === 'entry') throw new Invalid(badEntry, 'does not cover exactly this call');
    if (r.error) throw new Invalid(CONTRACT_CODES[r.error.name] || (r.stage === 'signature' ? 'signature' : 'simulation_failed'), r.error.name);
    return { ...r, info, amount: p.type === 'capture' ? String(p.amount) : p.type === 'void' ? undefined : info.maxAmount };
  }
  const reason = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);

  return {
    kind: { x402Version: X402_VERSION, scheme: SCHEME, network: NETWORK, extra: { areFeesSponsored: true, authCaptureEscrow: PR4124_ESCROW, captureAuthorizer: me, minFeeBps: 0, maxFeeBps: 0 } },
    async verify(paymentPayload, requirements) {
      try {
        return { isValid: true, payer: (await check(paymentPayload, requirements)).info.payer };
      } catch (e) {
        return { isValid: false, invalidReason: reason(e) };
      }
    },
    /** Runs one at a time (the caller queues it): the operator's account is the source. */
    async settle(paymentPayload, requirements) {
      let r;
      try {
        r = await check(paymentPayload, requirements);
      } catch (e) {
        return { success: false, errorReason: reason(e), network: NETWORK, transaction: '' };
      }
      try {
        const sent = await chain.submit(rpc.assembleTransaction(r.tx, r.sim).build(), [operator], 'x402 settle (PR #4124)');
        return { success: true, transaction: sent.hash, network: NETWORK, payer: r.info.payer, ...(r.amount ? { amount: r.amount } : {}) };
      } catch (e) {
        return { success: false, errorReason: reason(e), network: NETWORK, transaction: '', uncertain: true };
      }
    },
  };
}
