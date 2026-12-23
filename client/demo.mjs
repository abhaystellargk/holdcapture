// node demo.mjs: one-command HoldCapture demo on Stellar testnet (Node >= 22.12 only).
// Fresh accounts, token and contract every run; scenes A-D asserted; exit 1 on any mismatch.
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { Chain, TESTNET, sleep } from './chain.mjs';
import { loadVerifiedWasm, deployContract, SpendCapError } from './deploy.mjs';
import { issueTestToken, resolveTokenOption, inspectSep41Token, TOKEN_DECIMALS } from './token.mjs';
import { HoldClient, addressEntries } from './ops.mjs';
import { checkPayerEntry } from './sign.mjs';
import { sceneE } from './scene-e.mjs';
import { toUnits as U0, fromUnits as F0, xlm, txLink, contractLink, table } from './format.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const U = (t) => U0(t, TOKEN_DECIMALS);
const F = (v) => F0(v, TOKEN_DECIMALS);
const log = (...a) => console.log(...a);

class AssertionFailure extends Error {}

function parseTokenFlag(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--token' && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith('--token=')) return argv[i].slice('--token='.length);
  }
  return process.env.HOLD_CAPTURE_TOKEN || '';
}

export async function main(argv = []) {
  if (process.env.DEMO_OFFLINE === '1' || argv.includes('--offline')) return offline();
  const checkTokenOnly = argv.includes('--check-token');
  const rawToken = parseTokenFlag(argv) || (checkTokenOnly ? 'usdc' : '');
  const tokOpt = resolveTokenOption(rawToken);
  if (checkTokenOnly) {
    if (tokOpt.mode !== 'sac') {
      log('--check-token requires --token usdc or --token C... (a deployed SEP-41 token contract).');
      return 2;
    }
    const chain = new Chain(TESTNET);
    const health = await chain.health();
    if (health !== 'healthy') throw new Error('RPC not healthy: ' + health);
    const probe = Keypair.random();
    await chain.friendbot(probe.publicKey());
    const meta = await inspectSep41Token(chain, tokOpt.contractId, probe.publicKey());
    const sacSelfBal = await chain.tokenBalance(tokOpt.contractId, tokOpt.contractId, probe.publicKey());
    log('HoldCapture SEP-41 token check (' + new Date().toISOString() + ')');
    log('  label    : ' + tokOpt.label);
    log('  contract : ' + meta.tokenId + '  ' + contractLink(meta.tokenId));
    log('  name     : ' + meta.name);
    log('  symbol   : ' + meta.symbol);
    log('  decimals : ' + meta.decimals);
    log('  balance() simulation: ok (contract self-balance ' + sacSelfBal + ')');
    log('TOKEN CHECK: PASS');
    return 0;
  }
  const fast = argv.includes('--fast');
  const countdown = fast ? 20 : 45;
  const chain = new Chain(TESTNET);
  const steps = [];      // { scene, what, ok, detail, hash, fee, op }
  const attacks = [];    // { attempt, expected, got, ok }
  const fees = [];       // { op, hash, fee }
  let failures = 0;

  const record = (scene, what, ok, detail = '', tx = null, op = null) => {
    steps.push({ scene, what, ok, detail, hash: tx && tx.hash, fee: tx && tx.fee });
    if (tx && tx.hash && op) fees.push({ op, hash: tx.hash, fee: tx.fee, rent: tx.rent || 0n, scene, note: what });
    if (!ok) failures++;
    log('  ' + (ok ? 'ok  ' : 'FAIL') + ' ' + what + (detail ? '  [' + detail + ']' : '') + (tx && tx.hash ? '\n       ' + txLink(tx.hash) + '  fee ' + xlm(tx.fee) : ''));
  };
  const mustOk = (scene, what, r, op) => {
    if (!r.ok) {
      record(scene, what, false, 'unexpected error ' + r.error.code + ' ' + r.error.name);
      throw new AssertionFailure(what + ' failed: ' + r.error.message);
    }
    record(scene, what, true, '', r, op);
    return r;
  };
  const attack = (attempt, expected, r) => {
    const got = r.ok ? 'SUCCEEDED (should have failed)' : (r.error.code ? r.error.name + ' (' + r.error.code + ')' : r.error.name + ': ' + r.error.message);
    const ok = !r.ok && (typeof expected === 'number' ? r.error.code === expected : r.error.name === expected);
    attacks.push({ attempt, expected: typeof expected === 'number' ? '#' + expected : expected, got, ok });
    if (!ok) failures++;
    log('  ' + (ok ? 'ok  ' : 'FAIL') + ' attack: ' + attempt + ' -> ' + got);
  };

  log('HoldCapture demo on Stellar testnet  (' + new Date().toISOString() + ')');
  log('node ' + process.version + ' | rpc ' + chain.cfg.rpcUrl);

  // ---------------------------------------------------------------- 0. preflight + setup
  const { wasm, hash } = loadVerifiedWasm(join(ROOT, 'wasm/hold_capture.wasm'), join(ROOT, 'wasm/SHA256SUMS'));
  log('wasm/hold_capture.wasm sha256 ' + hash + ' (matches wasm/SHA256SUMS)');
  const health = await chain.health();
  if (health !== 'healthy') throw new Error('RPC not healthy: ' + health);

  const issuer = Keypair.random();
  const payer = tokOpt.mode === 'sac' && process.env.PAYER_SECRET ? Keypair.fromSecret(process.env.PAYER_SECRET.trim()) : Keypair.random();
  const operator = Keypair.random();
  const receiver = Keypair.random();
  const feeRecv = Keypair.random();
  const who = { payer, operator, receiver, 'fee receiver': feeRecv };
  let tok;
  let tokenLabel = 'TUSDC';
  let payerStartBalance = U('500');

  if (tokOpt.mode === 'tusdc') {
    log('\n== Setup: 5 new accounts via Friendbot (keys live only in this process)');
    for (const [n, k] of Object.entries({ issuer, ...who })) log('  ' + n.padEnd(13) + k.publicKey());
    await Promise.all([issuer, payer, operator, receiver, feeRecv].map((k) => chain.friendbot(k.publicKey())));

    log('\n== Setup: test dollar (TUSDC, 7 decimals) and its token contract');
    tok = await issueTestToken(chain, issuer, [payer, receiver, feeRecv], payer, '500');
    for (const t of tok.txs) log('  ' + t.label + '  ' + txLink(t.hash) + '  fee ' + xlm(t.fee));
    log('  token ' + tok.tokenId);
  } else {
    log('\n== Setup: external SEP-41 token (' + tokOpt.label + ')');
    const toFund = process.env.PAYER_SECRET ? [operator, receiver, feeRecv] : [operator];
    await Promise.all(toFund.map((k) => chain.friendbot(k.publicKey())));
    const meta = await inspectSep41Token(chain, tokOpt.contractId, operator.publicKey());
    tokenLabel = String(meta.symbol || tokOpt.code || 'TOKEN');
    log('  contract : ' + meta.tokenId + '  ' + contractLink(meta.tokenId));
    log('  name     : ' + meta.name + ' | symbol: ' + tokenLabel + ' | decimals: ' + meta.decimals);
    if (Number(meta.decimals) !== TOKEN_DECIMALS) {
      log('STOPPED: HoldCapture demo expects 7-decimal token units; found decimals=' + meta.decimals);
      return 2;
    }
    if (!process.env.PAYER_SECRET) {
      log('\nNOTE: Official testnet ' + tokenLabel + ' cannot be minted by Friendbot.');
      log('To run the full demo with ' + tokenLabel + ', fund a testnet account (e.g. https://faucet.circle.com/) with >= 250 ' + tokenLabel + ' and run:');
      log('  PAYER_SECRET=S... node demo.mjs --token ' + (rawToken || 'usdc'));
      log('For zero-setup SEP-41 verification of ' + tokenLabel + ', run:');
      log('  node demo.mjs --token ' + (rawToken || 'usdc') + ' --check-token');
      return 2;
    }
    const startBal = await chain.tokenBalance(tokOpt.contractId, payer.publicKey(), operator.publicKey());
    if (startBal < U('250')) {
      log('STOPPED: payer ' + payer.publicKey() + ' has ' + F(startBal) + ' ' + tokenLabel + ' (demo needs at least 250.00 ' + tokenLabel + ').');
      return 2;
    }
    payerStartBalance = startBal;
    const txs = [];
    if (tokOpt.issuer) {
      const asset = new Asset(tokOpt.code, tokOpt.issuer);
      const ops = [receiver, feeRecv].map((h) => Operation.changeTrust({ asset, source: h.publicKey() }));
      const tl = await chain.submit(await chain.build(operator.publicKey(), ops), [operator, receiver, feeRecv], tokenLabel + ' trustlines');
      txs.push({ label: tokenLabel + ' trustlines (receiver, fee receiver)', hash: tl.hash, fee: tl.fee });
    }
    tok = { tokenId: tokOpt.contractId, txs };
  }

  log('\n== Setup: deploy the committed WASM (JS SDK only)');
  let dep;
  try {
    dep = await deployContract(chain, operator, wasm, { log: (m) => log('  ' + m) });
  } catch (e) {
    if (!(e instanceof SpendCapError)) throw e;
    log('\nDEPLOY STOPPED (spending cap): ' + e.message);
    return 2;
  }
  for (const t of dep.txs) log('  ' + t.label + '  ' + txLink(t.hash) + '  fee ' + xlm(t.fee) + ' (simulated ' + xlm(t.estimate || 0n) + ')');
  log('  deploy cost: ' + xlm(dep.spent) + ' (code entry was ' + dep.codeState + '; reported separately from the payment fees)');
  log('  contract ' + dep.contractId + '  ' + contractLink(dep.contractId));
  const hc = await HoldClient.create(chain, operator, wasm, dep.contractId);
  const C = dep.contractId;

  const bal = (addr) => chain.tokenBalance(tok.tokenId, addr, operator.publicKey());
  const expected = { payer: payerStartBalance, receiver: 0n, 'fee receiver': 0n, contract: 0n };
  const addrOf = (n) => (n === 'contract' ? C : who[n].publicKey());
  const checkBalances = async (scene, names) => {
    for (const n of names) {
      const a = await bal(addrOf(n));
      record(scene, n + ' balance ' + F(a), a === expected[n], a === expected[n] ? 'expected ' + F(expected[n]) : 'EXPECTED ' + F(expected[n]));
    }
  };
  const payerXlmStart = await chain.xlmBalance(payer.publicKey());

  const t0 = await chain.ledgerTime();
  const base = (over) => ({
    operator: operator.publicKey(), payer: payer.publicKey(), receiver: receiver.publicKey(), token: tok.tokenId,
    max_amount: U('100'), pre_approval_expiry: BigInt(t0 + 900), authorization_expiry: BigInt(t0 + 7 * 86_400),
    refund_expiry: BigInt(t0 + 30 * 86_400), min_fee_bps: 0, max_fee_bps: 100, fee_receiver: feeRecv.publicKey(),
    salt: BigInt(Math.floor(Math.random() * 2 ** 48)), ...over,
  });

  try {
    // ---------------------------------------------------------------- Scene A
    log('\n== Scene A: hotel hold (authorize 100.00, capture 63.20 at 1%, void the rest)');
    const A = base({});
    const a1 = await hc.authorize(A, U('100'), payer);
    mustOk('A', 'payer authorizes 100.00 (payer signs only its own entry; operator submits and pays)', a1, 'authorize');
    const shape = checkPayerEntry(addressEntries(a1.tx)[0], { payer: payer.publicKey(), contractId: C, fn: 'authorize', token: tok.tokenId, amount: U('100') });
    record('A', 'payer entry = authorize(info, amount) -> token.transfer(payer, contract, 100.00)', shape.length === 0, shape.join('; '));
    expected.payer -= U('100'); expected.contract += U('100');
    await checkBalances('A', ['payer', 'contract']);
    mustOk('A', 'operator captures 63.20 at 100 bps', await hc.capture(A, U('63.20'), 100), 'capture');
    expected.contract -= U('63.20'); expected.receiver += U('62.568'); expected['fee receiver'] += U('0.632');
    await checkBalances('A', ['receiver', 'fee receiver']);
    mustOk('A', 'operator voids: 36.80 back to the payer', await hc.voidHold(A), 'void_hold');
    expected.contract -= U('36.80'); expected.payer += U('36.80');
    await checkBalances('A', ['payer', 'contract']);
    const A4 = base({ max_amount: U('1') });
    mustOk('A', 'one-shot charge 1.00 at 1% (authorize + capture in one call)', await hc.charge(A4, U('1'), 100, payer), 'charge');
    expected.payer -= U('1'); expected.receiver += U('0.99'); expected['fee receiver'] += U('0.01');
    await checkBalances('A', ['payer', 'receiver', 'fee receiver', 'contract']);

    // ---------------------------------------------------------------- Scene B
    log('\n== Scene B: refund (receiver refunds 20.00 directly to the payer)');
    mustOk('B', 'receiver refunds 20.00 (receiver signs its own entry)', await hc.refund(A, U('20'), receiver), 'refund');
    expected.receiver -= U('20'); expected.payer += U('20');
    await checkBalances('B', ['payer', 'receiver', 'contract']);
    attack('refund 50.00 more than is left refundable (43.20)', 10, await hc.refund(A, U('50'), receiver));

    // ---------------------------------------------------------------- Scene C
    log('\n== Scene C: abandoned hold (authorize 50.00, capture deadline ' + countdown + ' s away, payer reclaims)');
    const now = await chain.ledgerTime();
    const deadline = now + countdown;
    const Cinfo = base({ pre_approval_expiry: BigInt(deadline), authorization_expiry: BigInt(deadline), refund_expiry: BigInt(deadline + 600) });
    mustOk('C', 'payer authorizes 50.00', await hc.authorize(Cinfo, U('50'), payer), 'authorize');
    expected.payer -= U('50'); expected.contract += U('50');
    await checkBalances('C', ['payer', 'contract']);
    attack('payer reclaims before the deadline', 5, await hc.reclaim(Cinfo, payer));
    for (;;) {
      const lt = await chain.ledgerTime();
      const left = deadline - lt;
      if (left < 0) break;
      log('  capturable 50.00, deadline in ' + left + ' s (ledger time)');
      await sleep(5000);
    }
    attack('operator captures after the deadline', 4, await hc.capture(Cinfo, U('10'), 0));
    mustOk('C', 'payer reclaims 50.00 with no operator action', await hc.reclaim(Cinfo, payer), 'reclaim');
    expected.payer += U('50'); expected.contract -= U('50');
    await checkBalances('C', ['payer', 'contract']);

    // ---------------------------------------------------------------- Scene D
    log('\n== Scene D: attacks (each must fail with its error)');
    const D = base({ authorization_expiry: BigInt(t0 + 43_200), refund_expiry: BigInt(t0 + 86_400) });
    const d1 = await hc.authorize(D, U('100'), payer);
    mustOk('D', 'setup: payer authorizes 100.00', d1, 'authorize');
    expected.payer -= U('100'); expected.contract += U('100');
    const other = Keypair.random().publicKey();
    attack('operator captures to a different receiver', 2, await hc.capture({ ...D, receiver: other }, U('10'), 0));
    attack('capture 120.00 on a 100.00 hold', 9, await hc.capture(D, U('120'), 0));
    attack('literal replay of the identical signed authorization', 'HostAuthError', await hc.replay(d1.tx));
    attack('payer signs a NEW authorization for the same payment', 1, await hc.authorize(D, U('100'), payer));
    attack('hold that names the contract itself as receiver', 21, await hc.authorize(base({ receiver: C }), U('10'), payer));
    mustOk('D', 'setup: operator captures 10.00 at 1%', await hc.capture(D, U('10'), 100), 'capture');
    expected.contract -= U('10'); expected.receiver += U('9.90'); expected['fee receiver'] += U('0.10');
    attack('refund 10.01 when 10.00 was captured', 10, await hc.refund(D, U('10.01'), receiver));
    attack('payer reclaims before the deadline', 5, await hc.reclaim(D, payer));
    attack('fee of 5% when the payer allowed at most 1%', 11, await hc.capture(D, U('1'), 500));
    mustOk('D', 'cleanup: operator voids the remaining 90.00', await hc.voidHold(D), 'void_hold');
    expected.contract -= U('90'); expected.payer += U('90');

    // ---------------------------------------------------------------- Scene E
    if (!argv.includes('--no-agent')) {
      log('\n== Scene E: x402 auth-capture (agent holds 0.50, metered job costs 0.137, rest voided)');
      await sceneE({
        chain, wasm, hc, C, tok, payer, operator, receiver, feeRecv, U, F, log, expected, checkBalances,
        mustRow: (scene, what, ok, detail = '', tx = null, op = null) => record(scene, what, !!ok, detail, tx && tx.hash ? tx : null, op),
        txRow: (scene, what, hash, fee, op, rent = 0n) => record(scene, what, !!hash, '', { hash, fee, rent }, op),
        attackRow: (attempt, exp, got, ok) => { attacks.push({ attempt, expected: exp, got, ok }); if (!ok) failures++; log('  ' + (ok ? 'ok  ' : 'FAIL') + ' attack: ' + attempt + ' -> ' + got); },
      });
    }
  } catch (e) {
    if (!(e instanceof AssertionFailure)) throw e;
    log('\nSTOPPED: ' + e.message);
  }

  // ---------------------------------------------------------------- summary
  log('\n== Final balances (' + tokenLabel + '): expected vs actual');
  const rows = [];
  for (const n of ['payer', 'receiver', 'fee receiver', 'contract']) {
    const a = await bal(addrOf(n));
    const ok = a === expected[n];
    if (!ok) failures++;
    rows.push([n, F(expected[n]), F(a), ok ? 'ok' : 'MISMATCH']);
  }
  log(table(['account', 'expected', 'actual', ''], rows));
  const payerXlmEnd = await chain.xlmBalance(payer.publicKey());
  const xlmOk = payerXlmEnd === payerXlmStart;
  if (!xlmOk) failures++;
  log('\npayer XLM ' + xlm(payerXlmStart) + ' -> ' + xlm(payerXlmEnd) + (xlmOk ? '  ok: the payer paid no fees' : '  MISMATCH'));

  log('\n== Attacks');
  log(table(['attempt', 'expected', 'got', ''], attacks.map((a) => [a.attempt, a.expected, a.got, a.ok ? 'ok' : 'FAIL'])));

  log('\n== Fees paid by the operator (testnet, this run)');
  log('fee = execution (CPU, I/O, size, inclusion) + storage rent. Rent pays to keep the hold record live until');
  log('its refund deadline (+1 day), so it scales with that window; it is shown separately.');
  log(table(['scene', 'operation', 'fee', 'of which rent', 'execution', 'tx'], fees.map((f) => [f.scene, f.op, xlm(f.fee), xlm(f.rent), xlm(f.fee - f.rent), txLink(f.hash)])));
  const depTotal = dep.txs.reduce((s, t) => s + t.fee, 0n);
  log('\nDeploy cost (one-off, paid by the deployer; includes rent to keep code + instance live ~31 days): ' + xlm(depTotal));
  log(table(['deploy step', 'fee', 'of which rent', 'tx'], dep.txs.map((t) => [t.label, xlm(t.fee), xlm(t.rent || 0n), txLink(t.hash)])));
  const byOp = {};
  for (const f of fees) (byOp[f.op] = byOp[f.op] || []).push(f);
  const mx = (l) => l.reduce((m, v) => (v > m ? v : m), 0n);
  log('\nFee bars on the EXECUTION fee (pass/fail): authorize < 0.01 XLM, every other operation < 0.005 XLM.');
  log('Rent is set by the network: each new ledger entry prepays at least 7 days, and a hold is kept until its');
  log('refund deadline + 1 day. It is reported, not barred. Totals = execution + rent.');
  const barRows = [];
  for (const [op, list] of Object.entries(byOp)) {
    const bar = op === 'authorize' ? U0('0.01', 7) : U0('0.005', 7);
    const exe = mx(list.map((f) => f.fee - f.rent));
    const ok = exe < bar;
    if (!ok) failures++;
    barRows.push([op, xlm(exe), '< ' + xlm(bar), ok ? 'ok' : 'FAIL', xlm(mx(list.map((f) => f.rent))), xlm(mx(list.map((f) => f.fee)))]);
  }
  log(table(['operation', 'max execution', 'bar', '', 'max rent', 'max total'], barRows));

  mkdirSync(join(ROOT, 'deployments'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const record_ = {
    network: 'testnet', at: new Date().toISOString(), wasmSha256: hash, contractId: C, tokenId: tok.tokenId,
    accounts: Object.fromEntries(Object.entries({ issuer, ...who }).map(([n, k]) => [n, k.publicKey()])),
    codeState: dep.codeState, deployTxs: dep.txs.map((t) => ({ ...t, fee: t.fee.toString(), rent: String(t.rent || 0n), estimate: String(t.estimate || 0n) })), tokenTxs: tok.txs.map((t) => ({ ...t, fee: t.fee.toString(), rent: String(t.rent || 0n) })),
    txs: fees.map((f) => ({ ...f, fee: f.fee.toString(), rent: f.rent.toString() })), attacks, failures,
  };
  const json = JSON.stringify(record_, null, 2);
  writeFileSync(join(ROOT, 'deployments/latest.json'), json);
  writeFileSync(join(ROOT, 'deployments/testnet-' + stamp + '.json'), json);
  log('\nwrote deployments/latest.json');
  log(failures === 0 ? '\nRESULT: PASS (all balances, attacks, fee bars and invariants as expected)' : '\nRESULT: FAIL (' + failures + ' failed checks)');
  return failures === 0 ? 0 : 1;
}

function offline() {
  log('Offline mode: no network. Running the Node tests' + (hasCargo() ? ' and the Rust tests.' : ' (cargo not found, Rust tests skipped).'));
  const dir = join(ROOT, 'client');
  const tests = readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).map((f) => join(dir, f));
  const n = spawnSync(process.execPath, ['--test', ...tests], { stdio: 'inherit', cwd: ROOT });
  let code = n.status === 0 ? 0 : 1;
  if (hasCargo()) {
    const r = spawnSync('cargo', ['test', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 67108864 });
    const out = (r.stdout || '') + (r.stderr || '');
    const missingDeps = /no matching package|failed to download|offline mode|unable to update|failed to load source/i.test(out) && !/test result:/.test(out);
    if (r.status === 0) {
      log(out.split('\n').filter((l) => l.startsWith('test result:')).join('\n'));
      log('Rust tests: PASS');
    } else if (missingDeps) {
      log('Rust tests: SKIPPED. cargo is installed but the crates are not in the local cargo cache and offline mode');
      log('cannot download them. Run "cargo fetch" once with network, or "npm run check".');
    } else {
      log(out.slice(-4000));
      log('Rust tests: FAIL');
      code = 1;
    }
  }
  log(code === 0 ? 'OFFLINE RESULT: PASS' : 'OFFLINE RESULT: FAIL');
  return code;
}

function hasCargo() {
  try {
    return spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status === 0;
  } catch {
    return false;
  }
}
