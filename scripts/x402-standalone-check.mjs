#!/usr/bin/env node
// Reproducible end-to-end paid flow against the STANDALONE x402 servers (Stellar testnet only).
//   npm run x402:check
// Starts `node x402/facilitator-server.mjs` and `node x402/meter-api-server.mjs` with their default settings
// (no TOKEN_ID, no PAY_TO, no FEE_RECEIVER: demo mode), then acts as an x402 client:
//   - creates and Friendbot-funds a demo payer, adds the payer's TUSDC trustline, and asks the meter API's
//     demo-mode POST /demo/fund to mint 10 TUSDC to it;
//   - checks that the unpaid GET /job answers 402 with paymentFlow "escrow";
//   - pays RUNS (default 3) consecutive jobs with x402/agent.mjs payForJob: hold (settle) -> job -> capture -> void;
//     each must return HTTP 200 with successful settle, capture and void transactions;
//   - replays the last payment, which must be rejected;
//   - checks the final token balances exactly.
// Options: --runs N, --facilitator-port P, --meter-port P, --keep (leave the servers running).
// Exit code 0 = PASS, 1 = FAIL.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Asset, Keypair, Operation, contract } from '@stellar/stellar-sdk';
import { Chain, TESTNET, sleep } from '../client/chain.mjs';
import { payForJob } from '../x402/agent.mjs';
import { HEADERS, decodeHeader } from '../x402/encoding.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; };
const RUNS = Number(arg('--runs', '3'));
const FAC_PORT = Number(arg('--facilitator-port', '14021'));
const METER_PORT = Number(arg('--meter-port', '14022'));
const KEEP = process.argv.includes('--keep');
const UNITS = 10;

const out = (s = '') => console.log(s);
const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok });
  out((ok ? '  PASS ' : '  FAIL ') + name + (detail ? '  (' + detail + ')' : ''));
}

const children = [];
function startServer(label, script, env) {
  const child = spawn(process.execPath, [join(ROOT, script)], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = (d) => String(d).split('\n').filter(Boolean).forEach((l) => out('[' + label + '] ' + l));
  child.stdout.on('data', tag);
  child.stderr.on('data', tag);
  children.push(child);
  return child;
}
async function waitHealth(url, child, seconds = 180) {
  for (let i = 0; i < seconds; i++) {
    if (child.exitCode !== null) throw new Error(url + ': server exited with code ' + child.exitCode);
    try { const r = await fetch(url + '/health'); if (r.ok) return r.json(); } catch {}
    await sleep(1000);
  }
  throw new Error('timeout waiting for ' + url + '/health');
}
async function txOk(hash) {
  if (!hash) return false;
  for (let i = 0; i < 10; i++) {
    const r = await fetch(TESTNET.horizonUrl + '/transactions/' + hash);
    if (r.ok) return (await r.json()).successful === true;
    await sleep(1000);
  }
  return false;
}

async function main() {
  out('Standalone x402 paid-flow check (npm run x402:check), Stellar testnet, ' + new Date().toISOString());
  out('Servers are started with default settings: no TOKEN_ID, no PAY_TO, no FEE_RECEIVER.');
  const chain = new Chain(TESTNET);

  const facEnv = { ...process.env };
  delete facEnv.PORT;
  const fac = startServer('facilitator', 'x402/facilitator-server.mjs', { PORT: '', FACILITATOR_PORT: String(FAC_PORT) });
  const facUrl = 'http://127.0.0.1:' + FAC_PORT;
  const fh = await waitHealth(facUrl, fac);
  out('Facilitator /health: ' + JSON.stringify(fh));

  const apiEnv = { TOKEN_ID: '', HOLD_CAPTURE_TOKEN: '', PAY_TO: '', FEE_RECEIVER: '', PORT: '', METER_PORT: String(METER_PORT), FACILITATOR_URL: facUrl };
  const api = startServer('meter-api', 'x402/meter-api-server.mjs', apiEnv);
  const apiUrl = 'http://127.0.0.1:' + METER_PORT;
  const ah = await waitHealth(apiUrl, api);
  out('Meter API /health: ' + JSON.stringify(ah));
  check('meter API default is demo mode (fresh TUSDC)', ah.demoMode === true && !!ah.demoAsset, ah.tokenId);
  check('meter API discovered the facilitator contract', ah.contractId === fh.contractId && ah.operator === fh.operator);

  const tokenId = ah.tokenId;
  const asset = new Asset(ah.demoAsset.code, ah.demoAsset.issuer);
  const payer = Keypair.random();
  await chain.friendbot(payer.publicKey());
  const tl = await chain.submit(await chain.build(payer.publicKey(), [Operation.changeTrust({ asset })]), [payer], 'payer TUSDC trustline');
  out('Demo payer: ' + payer.publicKey() + ' (trustline tx ' + tl.hash + ')');
  const fundRes = await fetch(apiUrl + '/demo/fund', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: payer.publicKey() }) });
  const fund = await fundRes.json();
  out('POST /demo/fund -> HTTP ' + fundRes.status + ' ' + JSON.stringify(fund));
  check('demo payer funded with 10 TUSDC', fundRes.status === 200 && fund.balance === '100000000');

  const bal = async (who) => (await chain.tokenBalance(tokenId, who, payer.publicKey())).toString();
  const start = { payer: await bal(payer.publicKey()), payTo: await bal(ah.payTo), fee: await bal(ah.feeReceiver), contract: await bal(ah.contractId) };
  out('Start balances (base units): ' + JSON.stringify(start));

  const unpaid = await fetch(apiUrl + '/job?units=' + UNITS);
  const req = unpaid.headers.get(HEADERS.required) ? decodeHeader(unpaid.headers.get(HEADERS.required)) : null;
  const flow = req && req.accepts && req.accepts[0] && req.accepts[0].extra ? req.accepts[0].extra.paymentFlow : undefined;
  check('unpaid GET /job -> 402 with paymentFlow "escrow"', unpaid.status === 402 && flow === 'escrow', 'HTTP ' + unpaid.status + ', paymentFlow=' + flow);

  const wasm = readFileSync(join(ROOT, 'wasm/hold_capture.wasm'));
  const agentHold = { client: await contract.Client.fromWasm(wasm, { contractId: fh.contractId, networkPassphrase: chain.passphrase, rpcUrl: chain.cfg.rpcUrl, server: chain.server, publicKey: fh.operator }) };

  const price = BigInt(ah.pricePerUnit);
  const feeBps = 100n;
  let captured = 0n;
  let toPay = 0n;
  let toFee = 0n;
  let last = null;
  let passed = 0;
  for (let i = 1; i <= RUNS; i++) {
    const run = await payForJob({ chain, hold: agentHold, payer, url: apiUrl + '/job?units=' + UNITS, limits: { asset: tokenId, maxAmount: BigInt(ah.maxHold) } });
    const pr = run.paymentResponse || {};
    const ext = pr.extensions || {};
    out('Paid run ' + i + '/' + RUNS + ': GET /job?units=' + UNITS + ' -> HTTP ' + run.status + ' ' + JSON.stringify(run.body));
    out('  hold (settle) tx : ' + pr.transaction + (pr.success ? '' : '  settle: ' + JSON.stringify(pr)));
    out('  capture tx       : ' + ext.captureTransaction + '  ' + JSON.stringify(ext.capture && { success: ext.capture.success, errorReason: ext.capture.errorReason }));
    out('  void tx          : ' + ext.voidTransaction + '  ' + JSON.stringify(ext.void && { success: ext.void.success, errorReason: ext.void.errorReason }));
    const cost = BigInt(UNITS) * price;
    const fee = (cost * feeBps) / 10000n;
    const okTx = (await txOk(pr.transaction)) && (await txOk(ext.captureTransaction)) && (await txOk(ext.voidTransaction));
    const ok = run.status === 200 && pr.success === true && ext.capture && ext.capture.success === true && ext.void && ext.void.success === true && okTx;
    check('paid run ' + i + ': HTTP 200, hold + capture + void successful on Horizon', ok, 'HTTP ' + run.status);
    if (ok) { passed++; captured += cost; toPay += cost - fee; toFee += fee; }
    last = run;
  }

  const replay = await fetch(apiUrl + '/job?units=' + UNITS, { headers: { [HEADERS.signature]: last.payloadHeader } });
  const replayBody = await replay.json();
  out('Replay of the last payment -> HTTP ' + replay.status + ' ' + JSON.stringify(replayBody));
  check('replay rejected (not HTTP 200)', replay.status !== 200 && replay.status >= 400, 'HTTP ' + replay.status);

  const end = { payer: await bal(payer.publicKey()), payTo: await bal(ah.payTo), fee: await bal(ah.feeReceiver), contract: await bal(ah.contractId) };
  out('End balances (base units):   ' + JSON.stringify(end));
  const exp = {
    payer: (BigInt(start.payer) - captured).toString(),
    payTo: (BigInt(start.payTo) + toPay).toString(),
    fee: (BigInt(start.fee) + toFee).toString(),
    contract: start.contract,
  };
  out('Expected end balances:       ' + JSON.stringify(exp));
  check('final balances exact (payer paid only captured amounts; voided remainder returned; contract holds 0)', JSON.stringify(end) === JSON.stringify(exp));
  check(passed + '/' + RUNS + ' consecutive paid runs passed', passed === RUNS);

  const failed = checks.filter((c) => !c.ok).length;
  out('Checks: ' + (checks.length - failed) + '/' + checks.length + ' passed');
  out('STANDALONE X402 PAID-FLOW RESULT: ' + (failed ? 'FAIL' : 'PASS'));
  return failed ? 1 : 0;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  out('ERROR: ' + ((e && e.stack) || e));
  out('STANDALONE X402 PAID-FLOW RESULT: FAIL');
} finally {
  if (!KEEP) for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  await sleep(1500);
  for (const c of children) if (c.exitCode === null) c.kill('SIGKILL');
}
process.exit(code);
