// HoldCapture developer kit: card-style holds in a few calls. Stellar testnet only, unaudited.
//
//   your server                              the customer's device
//   holds.request({...})  -- request -->     signHold(request, wallet, limits)
//   holds.place(request, authorization) <--  authorization
//   holds.settle(hold, '63.20')              reclaimHold(hold, wallet)   (after the deadline, without your server)
//
// Requests and holds are plain JSON: send them over HTTP, store them in your database. Amounts are decimal strings.
// This file has no Node-only imports, so signHold also runs in a browser.
import { Buffer } from 'buffer';
import { Keypair, authorizeEntry, hash, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { Chain, TESTNET, retryRead } from '../client/chain.mjs';
import { HoldClient, simulateSigned } from '../client/ops.mjs';
import { Lanes, paymentKey } from '../client/lanes.mjs';
import { addressEntries, checkPayerEntry, describeEntry } from '../client/sign.mjs';
import { fromUnits, toUnits } from '../client/format.mjs';
import { inspectSep41Token, issueTestToken } from '../client/token.mjs';
import { infoFromJson, infoToJson, NETWORK } from '../x402/encoding.mjs';

/** Shared testnet contract. It has no owner and keeps every payment separate, so any app can use it. */
export const TESTNET_CONTRACT = 'CCZI6U6XRTBA5PE4N64EDEQ5JWMWROWGFALOQ5S3DIPKPUUUBZ5LTBLV';
/** SHA-256 of the build in wasm/. connect() refuses a contract that runs anything else. */
export const WASM_SHA256 = '7dbd2d5eab87f0286f3cba96fd855cd9ee9887a358725d6d4f982ff448b04624';

/** Thrown when the contract refuses a call. name is the contract's error name, e.g. "ExceedsCapturable". */
export class HoldError extends Error {
  constructor({ name, code, message }) {
    super(message);
    this.name = name;
    this.code = code;
  }
}
const must = (r) => {
  if (!r.ok) throw new HoldError(r.error);
  return r;
};

const sha256Hex = (bytes) => Buffer.from(hash(Buffer.from(bytes))).toString('hex');

async function wasmBytes(given) {
  const wasm = given || (await (await import('node:fs/promises')).readFile(new URL('../wasm/hold_capture.wasm', import.meta.url)));
  if (sha256Hex(wasm) !== WASM_SHA256) throw new Error('the WASM file is not the published HoldCapture build');
  return Buffer.from(wasm);
}

export class Holds {
  /** Use connectHolds(). */
  constructor(chain, client, token, decimals, lanes = new Lanes([client])) {
    this.chain = chain;
    this.client = client;
    this.token = token;
    this.decimals = decimals;
    this.contractId = client.contractId;
    this.operator = client.operator.publicKey();
    this.lanes = lanes;
  }

  /**
   * Step 1, server: the hold you are asking the customer to approve. Nothing is sent to the network.
   * captureWithin / refundWithin are seconds from now; signWithin is how long the customer has to sign.
   */
  async request({ payer, receiver, amount, captureWithin = 7 * 86_400, refundWithin = 30 * 86_400, signWithin = 600, maxFeeBps = 0, feeReceiver }) {
    const units = toUnits(amount, this.decimals);
    const now = await this.chain.ledgerTime();
    const captureBy = now + captureWithin;
    const info = {
      operator: this.operator, payer, receiver, token: this.token, max_amount: units,
      pre_approval_expiry: BigInt(Math.min(now + signWithin, captureBy)), authorization_expiry: BigInt(captureBy),
      refund_expiry: BigInt(Math.max(now + refundWithin, captureBy)), min_fee_bps: 0, max_fee_bps: maxFeeBps, fee_receiver: feeReceiver,
      salt: BigInt('0x' + Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(6))).toString('hex')),
    };
    const tx = await this.client.client.authorize({ info, amount: units });
    if (tx.result && tx.result.isErr && tx.result.isErr()) throw new HoldError(this.client.decode(tx.result.unwrapErr()));
    const entries = addressEntries(tx);
    if (entries.length !== 1) throw new Error('expected one entry for the customer to sign, got ' + entries.length);
    return { network: NETWORK, contractId: this.contractId, decimals: this.decimals, amount: units.toString(), info: infoToJson(info), entry: entries[0].toXDR('base64') };
  }

  /** Step 3, server: places the hold. Pass YOUR copy of the request, not one sent back by the customer. */
  place(request, authorization) {
    return this.lanes.run(async (client) => {
      const info = infoFromJson(request.info);
      const r = await simulateSigned(this.chain, client, info, BigInt(request.amount), xdr.SorobanAuthorizationEntry.fromXDR(authorization, 'base64'));
      if (r.error) throw new HoldError(r.error);
      const sent = await this.chain.submit(rpc.assembleTransaction(r.tx, r.sim).build(), [client.source], 'place hold');
      return { id: await this.client.paymentId(info), contractId: this.contractId, decimals: this.decimals, info: request.info, transaction: sent.hash };
    }, { key: paymentKey(request.info) });
  }

  /** Takes part or all of the hold. Can be called again until the hold is used up or released. */
  async capture(hold, amount, { feeBps = 0 } = {}) {
    const r = await this.lanes.run((client) => client.capture(infoFromJson(hold.info), toUnits(amount, this.decimals), feeBps), { key: paymentKey(hold.info) });
    return { transaction: must(r).hash };
  }

  /** Gives everything still held back to the customer. */
  async release(hold) {
    return { transaction: must(await this.lanes.run((client) => client.voidHold(infoFromJson(hold.info)), { key: paymentKey(hold.info) })).hash };
  }

  /**
   * The usual ending: take the final bill, return the rest. Two transactions. Once the money is taken this never throws:
   * if only the return failed, releaseError says why, and you can call release(hold) again.
   */
  async settle(hold, amount, opts) {
    const { transaction: captured } = await this.capture(hold, amount, opts);
    try {
      if ((await this.status(hold)).held === '0.00') return { captured, released: null };
      return { captured, released: (await this.release(hold)).transaction };
    } catch (e) {
      return { captured, released: null, releaseError: String((e && e.message) || e) };
    }
  }

  /** Sends captured money back. from: keypair of the receiver (or the operator). */
  async refund(hold, amount, from) {
    return { transaction: must(await this.lanes.run((client) => client.refund(infoFromJson(hold.info), toUnits(amount, this.decimals), from), { key: paymentKey(hold.info) })).hash };
  }

  /** What the chain says now: { held, refundable, captureBy }. */
  async status(hold) {
    const st = await this.client.getState(hold.id);
    if (!st) throw new Error('no such hold on ' + this.contractId);
    return { held: fromUnits(st.capturable, this.decimals), refundable: fromUnits(st.refundable, this.decimals), captureBy: new Date(Number(hold.info.authorization_expiry) * 1000) };
  }
}

/**
 * operator: the keypair that sends transactions and pays network fees. token: contract ID of any SEP-41 token.
 * parallel: how many payments can be sent at the same moment; above 1 it opens extra testnet accounts that only pay network fees.
 * In a browser or a bundler, pass the bytes of wasm/hold_capture.wasm as wasm.
 */
export async function connectHolds({ operator, token, contractId = TESTNET_CONTRACT, wasm, parallel = 1, chain = new Chain(TESTNET) }) {
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > 20) throw new Error('parallel must be 1 to 20');
  const bytes = await wasmBytes(wasm);
  const onChain = await retryRead(() => chain.server.getContractWasmByContractId(contractId));
  if (sha256Hex(onChain) !== WASM_SHA256) throw new Error(contractId + ' does not run the published HoldCapture build');
  const { decimals } = await inspectSep41Token(chain, token, operator.publicKey());
  const client = await HoldClient.create(chain, operator, bytes, contractId);
  return new Holds(chain, client, token, Number(decimals), new Lanes([client, ...await client.openLanes(parallel - 1, bytes)]));
}

/** The terms in a request, for showing to the customer before they sign. */
export function describeRequest(request) {
  const i = request.info;
  const date = (s) => new Date(Number(s) * 1000);
  return {
    amount: fromUnits(request.amount, request.decimals), token: i.token, receiver: i.receiver, maxFeePercent: i.max_fee_bps / 100,
    signBy: date(i.pre_approval_expiry), captureBy: date(i.authorization_expiry), refundBy: date(i.refund_expiry),
  };
}

/**
 * Step 2, customer: checks the request against the customer's own limits, then signs that one hold and nothing else.
 * signer: a Keypair, or a wallet { address, signAuthEntry(preimageXdr) -> { signedAuthEntry } } such as Varial/Freighter.
 * limits: { token, maxAmount } are required, so a server cannot ask for more than the customer agreed to.
 * decimals is the customer's own knowledge of the token (7 for every Stellar asset); give it for a token that differs.
 * maxLockSeconds is how long the money may stay held before the customer can take it back (default 31 days).
 */
export async function signHold(request, signer, { token, maxAmount, receiver, decimals = 7, maxLockSeconds = 31 * 86_400, contractId = TESTNET_CONTRACT } = {}, chain = new Chain(TESTNET)) {
  if (!token || maxAmount === undefined) throw new Error('signHold: set limits { token, maxAmount }');
  const info = infoFromJson(request.info);
  const payer = signer instanceof Keypair ? signer.publicKey() : signer.address;
  const amount = BigInt(request.amount);
  const no = (why) => { throw new Error('refusing to sign: ' + why); };
  if (request.network !== NETWORK) no('the request is for ' + request.network);
  if (request.contractId !== contractId) no('the request names another contract (' + request.contractId + ')');
  if (info.payer !== payer) no('the request is for another account');
  if (info.token !== token) no('the request is for another token');
  if (receiver && info.receiver !== receiver) no('the request pays another receiver');
  if (request.decimals !== decimals) no('the request says the token has ' + request.decimals + ' decimals, not ' + decimals);
  if (amount > toUnits(maxAmount, decimals)) no('it asks for ' + fromUnits(amount, decimals) + ', above your limit of ' + maxAmount);
  const now = await chain.ledgerTime();
  const lock = Number(info.authorization_expiry) - now;
  if (!(lock <= maxLockSeconds)) no('your money could stay locked for ' + lock + ' s, above the limit of ' + maxLockSeconds + ' s');
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(request.entry, 'base64');
  const problems = checkPayerEntry(entry, { payer, contractId, fn: 'authorize', token, amount });
  if (problems.length) no(problems.join('; '));
  // what gets signed must be the terms shown, not only the same amount
  const [signedInfo, signedAmount] = describeEntry(entry).root.args.map((a) => scValToNative(a));
  const shown = JSON.stringify(infoToJson(info), Object.keys(infoToJson(info)).sort());
  const signed = infoToJson({ ...signedInfo, fee_receiver: signedInfo.fee_receiver ?? null });
  if (JSON.stringify(signed, Object.keys(signed).sort()) !== shown || signedAmount !== amount) no('the signed terms differ from the terms shown');
  const latest = (await chain.server.getLatestLedger()).sequence;
  const left = Number(info.pre_approval_expiry) - now;
  if (left <= 0) no('the request has expired');
  const sign = signer instanceof Keypair ? signer : async (preimage) => {
    const r = await signer.signAuthEntry(preimage.toXDR('base64'));
    return { signature: Buffer.from(r.signedAuthEntry, 'base64'), publicKey: payer };
  };
  return (await authorizeEntry(entry, sign, latest + Math.ceil(left / 5) + 5, chain.passphrase)).toXDR('base64');
}

/** Customer, after the capture deadline: takes back whatever is still held. Needs neither the merchant nor any server. */
export async function reclaimHold(hold, payer, { wasm, chain = new Chain(TESTNET) } = {}) {
  const own = await HoldClient.create(chain, payer, await wasmBytes(wasm), hold.contractId);
  return { transaction: must(await own.reclaim(infoFromJson(hold.info), payer)).hash };
}

/** Funded throwaway testnet accounts and a test dollar; the customer starts with 100. For trying things out. */
export async function testnetSandbox(chain = new Chain(TESTNET)) {
  const [issuer, operator, customer, merchant] = Array.from({ length: 4 }, () => Keypair.random());
  await Promise.all([issuer, operator, customer, merchant].map((k) => chain.friendbot(k.publicKey())));
  const { tokenId } = await issueTestToken(chain, issuer, [customer, merchant], customer, '100');
  return { operator, customer, merchant, token: tokenId };
}

export { Chain, TESTNET };
