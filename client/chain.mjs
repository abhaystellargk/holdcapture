// Thin testnet helpers: RPC + Horizon + Friendbot, transaction building/submission, balances, ledger time.
import { rpc, TransactionBuilder, Operation, Address, scValToNative, Networks, SorobanDataBuilder, xdr } from '@stellar/stellar-sdk';

// Works in Node and in the browser (the explorer's demo mode reuses this module).
const ENV = typeof process !== 'undefined' && process.env ? process.env : {};

/** Ledger key of a WASM code entry. */
export function codeKey(wasmHashHex) {
  return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHashHex, 'hex') }));
}

export const TESTNET = {
  rpcUrl: ENV.RPC_URL || 'https://soroban-testnet.stellar.org',
  horizonUrl: ENV.HORIZON_URL || 'https://horizon-testnet.stellar.org',
  friendbotUrl: ENV.FRIENDBOT_URL || 'https://friendbot.stellar.org',
  passphrase: Networks.TESTNET,
};

/** Rent part of a Soroban tx fee (stroops), from the V4/V3 result meta; 0n for classic txs. */
export function rentOf(res) {
  try {
    const m = res.resultMetaXdr;
    const body = m.v4 || m.v3;
    const v1 = body && body.sorobanMeta && body.sorobanMeta.ext && body.sorobanMeta.ext.v1;
    return v1 ? BigInt(v1.rent_fee_charged ?? v1.rentFeeCharged ?? 0) : 0n;
  } catch {
    return 0n;
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Chain {
  constructor(cfg = TESTNET) {
    this.cfg = cfg;
    this.passphrase = cfg.passphrase;
    this.server = new rpc.Server(cfg.rpcUrl);
  }

  async health() {
    const h = await this.server.getHealth();
    return h.status;
  }

  async friendbot(pub, tries = 5) {
    let last = '';
    for (let i = 1; i <= tries; i++) {
      try {
        const r = await fetch(this.cfg.friendbotUrl + '/?addr=' + encodeURIComponent(pub));
        if (r.ok) return;
        last = 'HTTP ' + r.status;
      } catch (e) {
        last = String(e && e.message || e);
      }
      await sleep(1500 * i);
    }
    throw new Error('Friendbot failed after ' + tries + ' tries (' + last + ') for ' + pub);
  }

  async build(sourcePub, ops, { fee = '100000', timeout = 120 } = {}) {
    const acct = await this.server.getAccount(sourcePub);
    const b = new TransactionBuilder(acct, { fee, networkPassphrase: this.passphrase }).setTimeout(timeout);
    for (const op of ops) b.addOperation(op);
    return b.build();
  }

  async waitTx(hash, tries = 60) {
    for (let i = 0; i < tries; i++) {
      const r = await this.server.getTransaction(hash);
      if (r.status !== 'NOT_FOUND') return r;
      await sleep(1000);
    }
    throw new Error('timed out waiting for ' + hash);
  }

  /** Sign with every keypair, send, wait. Returns { hash, fee (stroops, bigint), res }. Throws on failure. */
  async submit(tx, signers, label) {
    for (const kp of signers) tx.sign(kp);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === 'ERROR') throw new Error(label + ': send rejected (' + JSON.stringify(sent.errorResult && sent.errorResult.result) + ')');
    const res = await this.waitTx(sent.hash);
    if (res.status !== 'SUCCESS') throw new Error(label + ': ' + res.status + ' ' + sent.hash);
    return { hash: sent.hash, fee: BigInt(res.resultXdr.feeCharged), rent: rentOf(res), res };
  }

  /** getLedgerEntries for a WASM code entry: { entry (or null), latestLedger }. */
  async codeEntry(hashHex) {
    const r = await this.server.getLedgerEntries(codeKey(hashHex));
    return { entry: r.entries && r.entries.length ? r.entries[0] : null, latestLedger: r.latestLedger };
  }

  /**
   * Soroban with a spending check: build, simulate, check the estimate against cap (if given), assemble, submit.
   * readOnly / readWrite set an explicit footprint (ExtendFootprintTTL / RestoreFootprint). If simulation says
   * archived entries must be restored first, the restore preamble is sent (also cap-checked) and the call re-simulated.
   */
  async runSoroban(sourceKp, ops, label, { readOnly, readWrite, cap } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let tx = await this.build(sourceKp.publicKey(), ops);
      if (readOnly || readWrite) {
        const b = new SorobanDataBuilder();
        if (readOnly) b.setReadOnly(readOnly);
        if (readWrite) b.setReadWrite(readWrite);
        tx = TransactionBuilder.cloneFrom(tx, { fee: tx.fee, sorobanData: b.build() }).build();
      }
      const sim = await this.server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(label + ': simulation failed: ' + sim.error);
      if (rpc.Api.isSimulationRestore(sim) && attempt === 0) {
        const pre = sim.restorePreamble;
        if (cap) cap.check(BigInt(pre.minResourceFee), label + ' (restore preamble)');
        const rtx = TransactionBuilder.cloneFrom(await this.build(sourceKp.publicKey(), [Operation.restoreFootprint({})]), {
          fee: String(BigInt(pre.minResourceFee) + 100_000n), sorobanData: pre.transactionData.build(),
        }).build();
        const rr = await this.submit(rtx, [sourceKp], label + ' (restore preamble)');
        if (cap) cap.add(rr.fee);
        continue;
      }
      const estimate = BigInt(sim.minResourceFee);
      if (cap) cap.check(estimate, label);
      const prepared = rpc.assembleTransaction(tx, sim).build();
      const r = await this.submit(prepared, [sourceKp], label);
      if (cap) cap.add(r.fee);
      return { ...r, estimate };
    }
    throw new Error(label + ': still needs a restore after one restore attempt');
  }

  /** Soroban: simulate + assemble + submit. */
  async submitSoroban(sourceKp, ops, label, signers = [sourceKp]) {
    const tx = await this.server.prepareTransaction(await this.build(sourceKp.publicKey(), ops));
    return this.submit(tx, signers, label);
  }

  /** SEP-41 balance(id) via read-only simulation (works for G and C addresses). */
  async tokenBalance(tokenId, who, sourcePub) {
    const tx = await this.build(sourcePub, [Operation.invokeContractFunction({ contract: tokenId, function: 'balance', args: [new Address(who).toScVal()] })]);
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error('balance simulation failed: ' + sim.error);
    return BigInt(scValToNative(sim.result.retval));
  }

  async xlmBalance(pub) {
    const r = await fetch(this.cfg.horizonUrl + '/accounts/' + pub);
    if (!r.ok) throw new Error('horizon account ' + r.status);
    const j = await r.json();
    const b = j.balances.find((x) => x.asset_type === 'native').balance;
    const [w, f = ''] = b.split('.');
    return BigInt(w) * 10_000_000n + BigInt((f + '0000000').slice(0, 7));
  }

  /** Close time (unix seconds) of the latest ledger. Contract deadlines use this clock. */
  async ledgerTime() {
    const r = await fetch(this.cfg.horizonUrl + '/ledgers?order=desc&limit=1');
    if (!r.ok) throw new Error('horizon ledgers ' + r.status);
    const j = await r.json();
    return Math.floor(Date.parse(j._embedded.records[0].closed_at) / 1000);
  }
}
