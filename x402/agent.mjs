// Agent (x402 client): asks for a metered job, gets 402 + PAYMENT-REQUIRED, signs ONLY its own Soroban auth entry for
// authorize(info, hold) -> token.transfer(payer, contract, hold), and retries with PAYMENT-SIGNATURE. Never pays fees.
import { randomBytes } from 'node:crypto';
import { authorizeEntry } from '@stellar/stellar-sdk';
import { HEADERS, SCHEME, NETWORK, X402_VERSION, encodeHeader, decodeHeader, infoToJson } from './encoding.mjs';
import { addressEntries, checkPayerEntry } from '../client/sign.mjs';
import { PR4124_ESCROW, isPr4124, signPr4124 } from './pr4124.mjs';

/**
 * The payer's own limits, checked before anything is signed. The 402 answer comes from the server being paid, so it
 * must not decide how much the agent risks: { asset, maxAmount } are required, maxLockSeconds defaults to one day.
 */
export function checkLimits(requirements, limits, contractId, now) {
  if (!limits || !limits.asset || limits.maxAmount === undefined) throw new Error('agent: set limits { asset, maxAmount } before paying');
  const ex = requirements.extra || {};
  const named = ex.authCaptureEscrow || ex.contractId;
  if (named !== contractId) throw new Error('agent: the server names another contract (' + named + ')');
  if (requirements.asset !== limits.asset) throw new Error('agent: the server asks for another token (' + requirements.asset + ')');
  if (BigInt(requirements.amount) > BigInt(limits.maxAmount)) throw new Error('agent: the server asks for a hold of ' + requirements.amount + ', above the limit of ' + limits.maxAmount);
  const lock = Number(ex.captureDeadline) - now;
  const maxLock = limits.maxLockSeconds ?? 86_400;
  if (!(lock <= maxLock)) throw new Error('agent: the hold could stay locked for ' + lock + ' s, above the limit of ' + maxLock + ' s');
}

/**
 * A total across payments, kept by the payer's own code: pass it as limits.budget. The contract knows nothing of it.
 * Every signed hold counts in full, even when less is charged, because the server's word on what it charged is not proof.
 */
export function createBudget(total) {
  let left = BigInt(total);
  return {
    get left() { return left; },
    /** Reserves amount and returns a function that gives it back, for when nothing got signed. */
    take(amount) {
      const a = BigInt(amount);
      if (a <= 0n) throw new Error('agent: the server asks for a hold of ' + a);
      if (a > left) throw new Error('agent: the server asks for a hold of ' + a + ', above the ' + left + ' left in the budget');
      left -= a;
      return () => { left += a; };
    },
  };
}

/** Builds the payment payload for one requirements object. hold is a HoldClient whose invoker is the operator. */
export async function signPayment({ chain, hold, payer, requirements, limits }) {
  if (requirements.scheme !== SCHEME || requirements.network !== NETWORK) throw new Error('agent: unsupported scheme/network');
  const theirs = isPr4124(requirements);
  const contractId = theirs ? PR4124_ESCROW : hold.client.options.contractId;
  const now = await chain.ledgerTime();
  checkLimits(requirements, limits, contractId, now);
  // reserved before signing, so that payments made at the same time cannot both use the same money
  const giveBack = limits.budget && limits.budget.take(requirements.amount);
  try {
    return theirs ? await signPr4124({ chain, payer, requirements, now }) : await signOwn({ chain, hold, payer, requirements, contractId });
  } catch (e) {
    if (giveBack) giveBack();
    throw e;
  }
}

async function signOwn({ chain, hold, payer, requirements, contractId }) {
  const ex = requirements.extra;
  const amount = BigInt(requirements.amount);
  const info = {
    operator: ex.operator, payer: payer.publicKey(), receiver: requirements.payTo, token: requirements.asset,
    max_amount: amount, pre_approval_expiry: BigInt(ex.preApprovalDeadline), authorization_expiry: BigInt(ex.captureDeadline),
    refund_expiry: BigInt(ex.refundDeadline), min_fee_bps: ex.minFeeBps, max_fee_bps: ex.maxFeeBps,
    fee_receiver: ex.feeReceiver ?? undefined, salt: BigInt('0x' + randomBytes(6).toString('hex')),
  };
  const tx = await hold.client.authorize({ info, amount }); // simulation only, to get the exact auth tree
  if (tx.result && typeof tx.result.isErr === 'function' && tx.result.isErr()) throw new Error('agent: authorize would fail: ' + tx.result.unwrapErr().message);
  const mine = addressEntries(tx);
  if (mine.length !== 1) throw new Error('agent: expected exactly one entry for the payer, got ' + mine.length);
  const problems = checkPayerEntry(mine[0], { payer: payer.publicKey(), contractId, fn: 'authorize', token: requirements.asset, amount });
  if (problems.length) throw new Error('agent: refusing to sign: ' + problems.join('; '));
  const latest = (await chain.server.getLatestLedger()).sequence;
  const signed = await authorizeEntry(mine[0], payer, latest + 60, chain.passphrase);
  return {
    x402Version: X402_VERSION, accepted: requirements,
    payload: { paymentInfo: infoToJson(info), amount: amount.toString(), authorizationEntry: signed.toXDR('base64') },
  };
}

/**
 * Full client flow against the meter API. hold may be a function (requirements) => hold.
 * If the server offers several formats, HoldCapture's own is used; prefer: 'pr4124' picks the format of x402 PR #4124 instead.
 * request replaces fetch, for a server that is not reached over the network (the live page).
 * Returns { status, body, paymentResponse, payloadHeader, requirements }.
 */
export async function payForJob({ chain, hold, payer, url, limits, prefer = 'holdcapture', request = fetch }) {
  const first = await request(url);
  if (first.status !== 402) throw new Error('agent: expected 402, got ' + first.status);
  const required = decodeHeader(first.headers.get(HEADERS.required));
  const usable = required.accepts.filter((a) => a.scheme === SCHEME && a.network === NETWORK);
  const requirements = usable.find((a) => isPr4124(a) === (prefer === 'pr4124')) || usable[0];
  if (!requirements) throw new Error('agent: the server offers no ' + SCHEME + ' payment on ' + NETWORK);
  if (typeof hold === 'function' && !isPr4124(requirements)) hold = await hold(requirements);
  const payload = await signPayment({ chain, hold, payer, requirements, limits });
  const payloadHeader = encodeHeader(payload);
  const second = await request(url, { headers: { [HEADERS.signature]: payloadHeader } });
  const pr = second.headers.get(HEADERS.response);
  return { status: second.status, body: await second.json(), paymentResponse: pr ? decodeHeader(pr) : null, payloadHeader, requirements, payload };
}
