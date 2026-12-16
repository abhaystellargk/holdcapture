#!/usr/bin/env node
// Day 1 gate (SPEC §15, BUILD_GUIDE §3): proves on Stellar testnet that
//   1. the payer signs ONLY its own auth entry (address credentials),
//   2. that single entry's invocation tree is authorize(info, amount) -> token.transfer(payer, contract, amount),
//   3. a separate operator account is the transaction source, signs the envelope and pays every fee.
// Keys are generated per run (Keypair.random + Friendbot) and never written to disk. Only public keys are printed.
// Usage: node client/day1-auth-gate.mjs [path/to/hold_capture.wasm]
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import {
  Keypair, Networks, TransactionBuilder, Operation, Asset, Address, rpc, xdr,
  authorizeEntry, nativeToScVal, scValToNative, StrKey,
} from '@stellar/stellar-sdk';

const RPC = process.env.RPC_URL || 'https://soroban-testnet.stellar.org';
const HORIZON = process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
const PASS = Networks.TESTNET;
const WASM = process.argv[2] || 'target/wasm32v1-none/release/hold_capture.wasm';
const server = new rpc.Server(RPC);
const results = [];
const log = (...a) => console.log(...a);
const check = (name, ok, detail = '') => { results.push({ name, ok }); log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expert = (h) => 'https://stellar.expert/explorer/testnet/tx/' + h;

async function friendbot(pub) {
  for (let i = 1; i <= 5; i++) {
    const r = await fetch('https://friendbot.stellar.org/?addr=' + pub);
    if (r.ok) return;
    log('friendbot retry ' + i + ' status ' + r.status);
    await sleep(1500 * i);
  }
  throw new Error('friendbot failed for ' + pub);
}
async function xlmBalance(pub) {
  const r = await fetch(HORIZON + '/accounts/' + pub);
  if (!r.ok) throw new Error('horizon ' + r.status);
  const j = await r.json();
  const b = j.balances.find((x) => x.asset_type === 'native').balance; // "123.4567890"
  const [w, f = ''] = b.split('.');
  return BigInt(w) * 10_000_000n + BigInt((f + '0000000').slice(0, 7));
}
async function waitTx(hash) {
  for (let i = 0; i < 40; i++) {
    const r = await server.getTransaction(hash);
    if (r.status !== 'NOT_FOUND') return r;
    await sleep(1500);
  }
  throw new Error('timeout waiting for ' + hash);
}
async function build(sourcePub, op) {
  const acct = await server.getAccount(sourcePub);
  return new TransactionBuilder(acct, { fee: '1000000', networkPassphrase: PASS }).addOperation(op).setTimeout(120).build();
}
async function submit(tx, signer, label) {
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(label + ' send error ' + JSON.stringify(sent.errorResult));
  const r = await waitTx(sent.hash);
  log(label + ': ' + r.status + ' ' + sent.hash + ' ' + expert(sent.hash));
  if (r.status !== 'SUCCESS') throw new Error(label + ' failed: ' + r.status);
  return { hash: sent.hash, res: r };
}
const u64 = (v) => nativeToScVal(BigInt(v), { type: 'u64' });
const u32 = (v) => nativeToScVal(v, { type: 'u32' });
const i128 = (v) => nativeToScVal(BigInt(v), { type: 'i128' });
const addr = (s) => new Address(s).toScVal();
// #[contracttype] struct -> ScMap with symbol keys sorted by name.
function infoScVal(i) {
  const f = {
    authorization_expiry: u64(i.authorization_expiry),
    fee_receiver: i.fee_receiver ? addr(i.fee_receiver) : xdr.ScVal.scvVoid(),
    max_amount: i128(i.max_amount),
    max_fee_bps: u32(i.max_fee_bps),
    min_fee_bps: u32(i.min_fee_bps),
    operator: addr(i.operator),
    payer: addr(i.payer),
    pre_approval_expiry: u64(i.pre_approval_expiry),
    receiver: addr(i.receiver),
    refund_expiry: u64(i.refund_expiry),
    salt: u64(i.salt),
    token: addr(i.token),
  };
  return xdr.ScVal.scvMap(Object.keys(f).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: f[k] })));
}
const fnOf = (inv) => inv.function.contractFn;
const cidOf = (inv) => Address.fromScAddress(fnOf(inv).contractAddress).toString();
const ctype = (e) => e.credentials.type;
const credAddr = (e) => { const c = e.credentials; const a = c.address || c.addressV2 || (c.addressWithDelegates && c.addressWithDelegates.addressCredentials); return Address.fromScAddress(a.address).toString(); };
const b64 = (v) => v.toXdr('base64');
const hex = (u) => Buffer.from(u).toString('hex');

async function main() {
  log('HoldCapture Day 1 auth gate, ' + new Date().toISOString() + ' (UTC)');
  log('node ' + process.version + ', rpc ' + RPC);
  const wasm = readFileSync(WASM);
  log('wasm ' + WASM + ' bytes=' + wasm.length + ' sha256=' + createHash('sha256').update(wasm).digest('hex'));

  const operator = Keypair.random();
  const payer = Keypair.random();
  const receiver = Keypair.random();
  log('operator ' + operator.publicKey());
  log('payer    ' + payer.publicKey());
  log('receiver ' + receiver.publicKey() + ' (not funded; authorize does not pay it)');
  await Promise.all([friendbot(operator.publicKey()), friendbot(payer.publicKey())]);

  // Deploy with the JS SDK only: upload wasm, then create the contract (operator pays).
  const up = await submit(await server.prepareTransaction(await build(operator.publicKey(), Operation.uploadContractWasm({ wasm }))), operator, 'upload wasm');
  const wasmHash = createHash('sha256').update(wasm).digest();
  const cr = await submit(await server.prepareTransaction(await build(operator.publicKey(), Operation.createCustomContract({ address: new Address(operator.publicKey()), wasmHash, salt: randomBytes(32) }))), operator, 'create contract');
  const contractId = scValToNative(cr.res.returnValue);
  log('contract ' + contractId);

  const token = Asset.native().contractId(PASS);
  log('token    ' + token + ' (native XLM SAC)');
  const now = Math.floor(Date.now() / 1000);
  const amount = 100_000_000n; // 10 XLM
  const info = {
    operator: operator.publicKey(), payer: payer.publicKey(), receiver: receiver.publicKey(), token,
    max_amount: 150_000_000n, pre_approval_expiry: now + 600, authorization_expiry: now + 1200, refund_expiry: now + 3600,
    min_fee_bps: 0, max_fee_bps: 0, fee_receiver: null, salt: BigInt('0x' + randomBytes(6).toString('hex')),
  };
  const call = Operation.invokeContractFunction({ contract: contractId, function: 'authorize', args: [infoScVal(info), i128(amount)] });
  const draft = await build(operator.publicKey(), call);
  const sim = await server.simulateTransaction(draft);
  if (rpc.Api.isSimulationError(sim)) throw new Error('simulation error: ' + sim.error);
  const entries = sim.result.auth;
  log('auth entries from simulation: ' + entries.map((e) => ctype(e)).join(', '));

  const srcEntries = entries.filter((e) => ctype(e) === 'sorobanCredentialsSourceAccount');
  const addrEntries = entries.filter((e) => ctype(e) !== 'sorobanCredentialsSourceAccount');
  check('exactly 2 auth entries (operator + payer)', entries.length === 2, String(entries.length));
  check('operator auth uses source-account credentials (covered by the envelope signature)', srcEntries.length === 1);
  check('payer is the only address-credential entry', addrEntries.length === 1);
  const pe = addrEntries[0];
  const peAddr = credAddr(pe);
  log('payer entry credential type: ' + ctype(pe) + ' address ' + peAddr);
  check('address-credential entry belongs to the payer', peAddr === payer.publicKey());
  const root = pe.rootInvocation;
  const rootFn = fnOf(root);
  check('payer root invocation = hold_capture.authorize', cidOf(root) === contractId && rootFn.functionName.toString() === 'authorize');
  const rootArgs = rootFn.args;
  check('payer root args = (info, amount) exactly as submitted',
    rootArgs.length === 2 && b64(rootArgs[0]) === b64(infoScVal(info)) && scValToNative(rootArgs[1]) === amount);
  const subs = root.subInvocations;
  log('payer sub-invocations: ' + subs.map((s) => cidOf(s) + '.' + fnOf(s).functionName.toString()).join(', '));
  const sub = subs[0];
  const subArgs = sub ? fnOf(sub).args.map((a) => scValToNative(a)) : [];
  check('payer entry has exactly one sub-invocation: token.transfer(payer, contract, amount)',
    subs.length === 1 && cidOf(sub) === token && fnOf(sub).functionName.toString() === 'transfer' &&
    subArgs[0] === payer.publicKey() && subArgs[1] === contractId && subArgs[2] === amount, JSON.stringify(subArgs, (k, v) => typeof v === 'bigint' ? v.toString() : v));

  const latest = await server.getLatestLedger();
  const validUntil = latest.sequence + 100;

  // Negative 1: payer entry with the transfer sub-invocation stripped (signed by the payer) must fail.
  const stripped = new xdr.SorobanAuthorizationEntry({ credentials: pe.credentials, rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: root.function, subInvocations: [] }) });
  const strippedSigned = await authorizeEntry(stripped, payer, validUntil, PASS);
  const negStrip = await server.simulateTransaction(await build(operator.publicKey(), Operation.invokeHostFunction({ func: draft.operations[0].func, auth: [srcEntries[0], strippedSigned] })));
  check('NEGATIVE: payer entry WITHOUT the transfer sub-invocation is rejected', rpc.Api.isSimulationError(negStrip), rpc.Api.isSimulationError(negStrip) ? negStrip.error.split('\n')[0].slice(0, 160) : 'simulation succeeded');

  // Negative 2: payer entry signed by a different key must fail.
  const wrongSigned = await authorizeEntry(pe, Keypair.random(), validUntil, PASS);
  const negWrong = await server.simulateTransaction(await build(operator.publicKey(), Operation.invokeHostFunction({ func: draft.operations[0].func, auth: [srcEntries[0], wrongSigned] })));
  check('NEGATIVE: payer entry signed by a different key is rejected', rpc.Api.isSimulationError(negWrong), rpc.Api.isSimulationError(negWrong) ? negWrong.error.split('\n')[0].slice(0, 160) : 'simulation succeeded');

  // Real run: payer signs only its entry, operator signs the envelope and pays.
  const payerSigned = await authorizeEntry(pe, payer, validUntil, PASS);
  const payerBefore = await xlmBalance(payer.publicKey());
  const opBefore = await xlmBalance(operator.publicKey());
  let tx = await build(operator.publicKey(), Operation.invokeHostFunction({ func: draft.operations[0].func, auth: [srcEntries[0], payerSigned] }));
  tx = await server.prepareTransaction(tx);
  check('transaction source is the operator', tx.source === operator.publicKey());
  const pre = tx.signatures.length;
  tx.sign(operator);
  check('envelope carries exactly one signature (operator), none from the payer', pre === 0 && tx.signatures.length === 1 &&
    hex(tx.signatures[0].hint.toXdr('raw')) === hex(operator.signatureHint()));
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error('authorize send error');
  const r = await waitTx(sent.hash);
  log('authorize: ' + r.status + ' ' + sent.hash + ' ' + expert(sent.hash));
  check('authorize transaction succeeded on testnet', r.status === 'SUCCESS');
  const feeCharged = BigInt(r.resultXdr.feeCharged);
  const id = r.returnValue;
  const res = r.resultXdr.result.type;
  log('tx result ' + res + ', fee charged ' + feeCharged + ' stroops, payment id ' + hex(scValToNative(id)));
  await sleep(6000);
  const payerAfter = await xlmBalance(payer.publicKey());
  const opAfter = await xlmBalance(operator.publicKey());
  log('payer XLM    ' + payerBefore + ' -> ' + payerAfter + ' (delta ' + (payerAfter - payerBefore) + ' stroops)');
  log('operator XLM ' + opBefore + ' -> ' + opAfter + ' (delta ' + (opAfter - opBefore) + ' stroops)');
  check('payer balance fell by exactly the hold amount (payer paid no fee)', payerBefore - payerAfter === amount);
  check('operator paid exactly the fee charged', opBefore - opAfter === feeCharged);

  // get_state via read-only simulation.
  const idArg = r.returnValue;
  const st = await server.simulateTransaction(await build(operator.publicKey(), Operation.invokeContractFunction({ contract: contractId, function: 'get_state', args: [idArg] })));
  const state = rpc.Api.isSimulationError(st) ? null : scValToNative(st.result.retval);
  log('get_state = ' + JSON.stringify(state, (k, v) => typeof v === 'bigint' ? v.toString() : v));
  check('get_state shows capturable = amount, refundable = 0', state && state.capturable === amount && state.refundable === 0n);

  // Negative 3: literal replay of the same signed entry (new envelope) is rejected by the host nonce check.
  const rep = await server.simulateTransaction(await build(operator.publicKey(), Operation.invokeHostFunction({ func: draft.operations[0].func, auth: [srcEntries[0], payerSigned] })));
  check('NEGATIVE: literal replay of the same signed payer entry is rejected', rpc.Api.isSimulationError(rep), rpc.Api.isSimulationError(rep) ? rep.error.split('\n')[0].slice(0, 160) : 'simulation succeeded');

  // Informational: a second authorize on the same deployment, to separate one-off instance/code TTL rent from the steady-state cost.
  const info2 = { ...info, salt: info.salt + 1n };
  const call2 = Operation.invokeContractFunction({ contract: contractId, function: 'authorize', args: [infoScVal(info2), i128(amount)] });
  const draft2 = await build(operator.publicKey(), call2);
  const sim2 = await server.simulateTransaction(draft2);
  if (rpc.Api.isSimulationError(sim2)) throw new Error('simulation 2 error: ' + sim2.error);
  const l2 = await server.getLatestLedger();
  const auth2 = [];
  for (const e of sim2.result.auth) auth2.push(ctype(e) === 'sorobanCredentialsSourceAccount' ? e : await authorizeEntry(e, payer, l2.sequence + 100, PASS));
  let tx2 = await server.prepareTransaction(await build(operator.publicKey(), Operation.invokeHostFunction({ func: draft2.operations[0].func, auth: auth2 })));
  const second = await submit(tx2, operator, 'authorize #2 (same deployment)');
  const meta = (m) => { const v = m.v4 || m.v3; return v && v.sorobanMeta && v.sorobanMeta.ext && v.sorobanMeta.ext.v1; };
  const m1 = meta(r.resultMetaXdr); const m2 = meta(second.res.resultMetaXdr);
  log('fee breakdown (stroops): authorize #1 charged ' + feeCharged + ' (rent ' + (m1 ? m1.rentFeeCharged ?? m1.rent_fee_charged : '?') + ') | authorize #2 charged ' + second.res.resultXdr.feeCharged + ' (rent ' + (m2 ? m2.rentFeeCharged ?? m2.rent_fee_charged : '?') + ')');
  log('note: authorize #1 on a fresh deployment pays the one-off rent to extend the contract instance + code TTL from the network minimum to 30 days (SPEC §5 instance rule).');

  log('');
  log('tx hashes: upload ' + up.hash + ' | create ' + cr.hash + ' | authorize ' + sent.hash + ' | authorize #2 ' + second.hash);
  const failed = results.filter((x) => !x.ok);
  log('GATE ' + (failed.length === 0 ? 'PASSED' : 'FAILED') + ': ' + (results.length - failed.length) + '/' + results.length + ' checks');
  process.exit(failed.length === 0 ? 0 : 1);
}
main().catch((e) => { console.error('GATE ERROR: ' + (e && e.stack || e)); process.exit(2); });
