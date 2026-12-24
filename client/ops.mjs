// HoldCapture client: every call is simulated, contract errors are read with result.isErr(), the
// non-invoker parties (payer / refunding receiver) sign only their own auth entries, and the operator
// is the transaction source that signs the envelope and pays all fees. A client can also send from another account
// (source, see lanes.mjs): then the operator signs its own auth entry and only the fee and sequence number are the source's.
import { Address, Keypair, authorizeEntry, contract, Operation, rpc } from '@stellar/stellar-sdk';
import { signOwnEntries, addressEntries } from './sign.mjs';
import { rentOf, retryRead } from './chain.mjs';

/** Error code + name table read from the contract spec (the /// doc lines). */
export function errorTable(spec) {
  const out = {};
  for (const c of spec.errorCases()) {
    const doc = c.doc.toString();
    out[c.value] = { code: c.value, name: c.name.toString(), message: doc };
  }
  return out;
}

export class HoldClient {
  /** use HoldClient.create(...) */
  constructor(chain, operator, client, source = operator) {
    this.source = source;
    this.chain = chain;
    this.operator = operator;
    this.client = client;
    this.contractId = client.options.contractId;
    this.errors = errorTable(client.spec);
    this.byMessage = Object.fromEntries(Object.values(this.errors).map((e) => [e.message, e]));
  }

  static async create(chain, operator, wasm, contractId, source = operator) {
    const signer = contract.basicNodeSigner(source, chain.passphrase);
    const client = await contract.Client.fromWasm(wasm, {
      contractId,
      networkPassphrase: chain.passphrase,
      rpcUrl: chain.cfg.rpcUrl,
      publicKey: source.publicKey(),
      signTransaction: signer.signTransaction,
    });
    return new HoldClient(chain, operator, client, source);
  }

  /** count more clients for the same operator, each sending from a fresh account funded by Friendbot (testnet only). */
  async openLanes(count, wasm) {
    return Promise.all(Array.from({ length: count }, async () => {
      const source = Keypair.random();
      await this.chain.friendbot(source.publicKey());
      return HoldClient.create(this.chain, this.operator, wasm, this.contractId, source);
    }));
  }

  /** Map an Err(...) from the SDK to { code, name, message }. */
  decode(err) {
    const message = err && err.message;
    return this.byMessage[message] || { code: null, name: 'Unknown', message: String(message) };
  }

  /**
   * Simulate method(args); if the contract returns an error, return it without sending.
   * Otherwise sign the listed parties' own entries, sign + send from the source account, and wait.
   * Returns { ok, error?, hash?, fee?, value?, tx }.
   */
  async call(method, args, signers = []) {
    // reclaim is the payer's own call; everything else needs the operator, whose envelope signature is not there from another source
    if (this.source !== this.operator && method !== 'reclaim') signers = [...signers, this.operator];
    const tx = await retryRead(() => this.client[method](args)); // simulation only, nothing is sent yet
    const res = tx.result;
    if (res && typeof res.isErr === 'function' && res.isErr()) {
      return { ok: false, error: this.decode(res.unwrapErr()), tx };
    }
    await signOwnEntries(tx, signers, this.chain.passphrase);
    const sent = await tx.signAndSend();
    const r = sent.getTransactionResponse;
    if (!r || r.status !== 'SUCCESS') throw new Error(method + ' failed on chain: ' + (r && r.status));
    const out = sent.result;
    if (out && typeof out.isErr === 'function' && out.isErr()) {
      return { ok: false, error: this.decode(out.unwrapErr()), tx, hash: sent.sendTransactionResponse.hash };
    }
    const value = out && typeof out.unwrap === 'function' ? out.unwrap() : out;
    return { ok: true, hash: sent.sendTransactionResponse.hash, fee: BigInt(r.resultXdr.feeCharged), rent: rentOf(r), value, tx };
  }

  authorize(info, amount, payer) {
    return this.call('authorize', { info, amount }, payerSigners(info, payer, this.operator));
  }
  charge(info, amount, feeBps, payer) {
    return this.call('charge', { info, amount, fee_bps: feeBps }, payerSigners(info, payer, this.operator));
  }
  capture(info, amount, feeBps) {
    return this.call('capture', { info, amount, fee_bps: feeBps });
  }
  voidHold(info) {
    return this.call('void_hold', { info });
  }
  reclaim(info, payer) {
    return this.call('reclaim', { info }, payerSigners(info, payer, this.operator));
  }
  /** source: the keypair paying the refund (receiver signs its own entry; operator is the invoker). */
  refund(info, amount, source) {
    const signers = source.publicKey() === this.operator.publicKey() ? [] : [source];
    return this.call('refund', { info, amount, source: source.publicKey() }, signers);
  }

  async paymentId(info) {
    return Buffer.from((await retryRead(() => this.client.payment_id({ info }))).result).toString('hex');
  }
  async getState(idHex) {
    const tx = await retryRead(() => this.client.get_state({ id: Buffer.from(idHex, 'hex') }));
    return tx.result ?? null;
  }

  /**
   * Literal replay: rebuild a new envelope that carries exactly the same signed auth entries as an
   * already-submitted call, and simulate it. The host rejects the reused nonce before the contract runs.
   */
  async replay(previousTx) {
    const op = previousTx.built.operations[0];
    const tx = await this.chain.build(this.operator.publicKey(), [Operation.invokeHostFunction({ func: op.func, auth: op.auth })]);
    const sim = await this.chain.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: { code: null, name: 'HostAuthError', message: firstLine(sim.error) } };
    return { ok: true };
  }
}

/**
 * Simulates authorize(info, amount) carrying an entry the payer signed elsewhere. See simulateEntries for the result.
 */
export function simulateSigned(chain, hold, info, amount, signed) {
  const args = hold.client.spec.funcArgsToScVals('authorize', { info, amount });
  return simulateEntries(chain, { contractId: hold.contractId, errors: hold.errors, operator: hold.operator, source: hold.source || hold.operator, fn: 'authorize', args, signed: [signed] });
}

const credentialsOf = (e) => e.credentials.address || e.credentials.addressV2;
const signerOf = (e) => (credentialsOf(e) ? Address.fromScAddress(credentialsOf(e).address).toString() : null);

/**
 * Simulates a contract call carrying entries other parties signed. First checks that the call needs exactly those entries
 * and that each covers exactly this call, then that the network accepts their signatures and nonces. When the
 * transaction is sent from another account than the operator's, the operator's own entry is signed here.
 * Returns { tx, sim } ready to assemble and submit with source, or { error: { code, name, message }, stage }.
 */
export async function simulateEntries(chain, { contractId, errors, operator, source, fn, args, signed }) {
  const build = (auth) => chain.build(source.publicKey(), [Operation.invokeContractFunction({ contract: contractId, function: fn, args, auth })]);
  const enc = (v) => v.toXDR('base64');
  const rec = await chain.server.simulateTransaction(await build());
  if (rpc.Api.isSimulationError(rec)) return { error: simulationError(errors, rec.error), stage: 'call' };
  const wrong = { error: { code: null, name: 'WrongAuthorization', message: 'the signed entry does not authorize exactly this call' }, stage: 'entry' };
  const left = [...signed];
  const auth = [];
  for (const e of rec.result.auth) {
    if (e.credentials.type === 'sorobanCredentialsSourceAccount') {
      if (e.rootInvocation.subInvocations.length) return wrong; // the operator approves the call itself, never a token transfer
      auth.push(e);
    } else if (source !== operator && signerOf(e) === operator.publicKey()) {
      if (e.rootInvocation.subInvocations.length) return wrong;
      auth.push(await authorizeEntry(e, operator, (await chain.server.getLatestLedger()).sequence + 60, chain.passphrase));
    } else {
      const i = left.findIndex((g) => signerOf(g) === signerOf(e) && enc(g.rootInvocation) === enc(e.rootInvocation));
      if (i < 0) return wrong;
      auth.push(...left.splice(i, 1));
    }
  }
  if (left.length) return wrong;
  const tx = await build(auth);
  const sim = await chain.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return { error: simulationError(errors, sim.error), stage: 'signature' };
  return { tx, sim };
}

/** Names the contract error, or the host's authorization error, in a failed simulation. */
function simulationError(errors, text) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(text));
  if (m && errors[m[1]]) return errors[m[1]];
  const a = /Error\(Auth, \w+\)/.exec(String(text));
  if (a) return { code: null, name: 'HostAuthError', message: 'host auth error: ' + a[0] };
  return { code: null, name: 'SimulationFailed', message: String(text).split('\n')[0].slice(0, 200) };
}

/** The payer signs its own entry unless it is also the operator (then the envelope signature covers it). */
function payerSigners(info, payer, operator) {
  return payer.publicKey() === operator.publicKey() ? [] : [payer];
}

function firstLine(s) {
  const t = String(s);
  const m = t.match(/Error\([A-Za-z]+, [A-Za-z#0-9]+\)/);
  return m ? m[0] : t.split('\n')[0].slice(0, 160);
}

export { addressEntries };
