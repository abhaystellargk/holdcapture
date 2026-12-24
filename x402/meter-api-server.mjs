#!/usr/bin/env node
// Standalone x402 metered API (resource server) for Stellar testnet.
//   npm run meter-api
// Discovers CONTRACT_ID and OPERATOR_PUBLIC_KEY from GET $FACILITATOR_URL/supported if omitted.
//
// Token modes:
//   default (TOKEN_ID unset or "tusdc"): demo mode. Creates a fresh TUSDC test asset, funds a fresh
//     PAY_TO and FEE_RECEIVER with Friendbot and gives both a TUSDC trustline, so a paid request works
//     out of the box. POST /demo/fund { "account": "G..." } mints 10 TUSDC to a demo payer that already
//     has a TUSDC trustline (testnet demo only; the payer account must already exist).
//   TOKEN_ID=usdc or TOKEN_ID=C...: uses that token. PAY_TO and FEE_RECEIVER are then required and must
//     be existing accounts that can receive the token (trustline for a classic asset's SAC).
import { Asset, Keypair, Operation, StrKey } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { resolveTokenOption, inspectSep41Token, TESTNET_USDC } from '../client/token.mjs';
import { createMeterApi, MAX_FEE_BPS } from './meter-api.mjs';
import { openPr4124 } from './pr4124.mjs';

const HELP = `HoldCapture standalone x402 metered API (Stellar testnet)

Usage:
  npm run meter-api                                   # demo mode: fresh TUSDC, funded PAY_TO + FEE_RECEIVER
  TOKEN_ID=usdc PAY_TO=G... FEE_RECEIVER=G... npm run meter-api

Environment:
  METER_PORT / PORT         Port to listen on (default: 4022)
  HOST                      Bind address (default: 127.0.0.1)
  FACILITATOR_URL           Running facilitator URL (default: http://127.0.0.1:4021)
  FACILITATOR_TOKEN         Bearer token for the facilitator's /capture and /void (same value as the facilitator's)
  CONTRACT_ID               HoldCapture contract C... (auto-discovered from facilitator /supported if omitted)
  OPERATOR_PUBLIC_KEY       Operator public key G... (auto-discovered from facilitator /supported if omitted)
  TOKEN_ID / HOLD_CAPTURE_TOKEN
                            unset or "tusdc": demo mode (fresh TUSDC).
                            "usdc": official Stellar testnet USDC SAC (${TESTNET_USDC.contractId}).
                            C...: any SEP-41 contract ID.
  PAY_TO                    Receiver public key G... (demo mode: fresh funded account if omitted; required otherwise)
  FEE_RECEIVER              Fee receiver public key G... (demo mode: fresh funded account if omitted; required otherwise)
  PRICE_PER_UNIT            Base units per job unit (default: 137000 = 0.0137 at 7 decimals)
  MAX_HOLD                  Maximum hold in base units (default: 5000000 = 0.50 at 7 decimals)
  FEE_BPS                   Capture fee in bps, 0..100 (default: 100 = 1%)

Endpoints:
  GET  /health
  GET  /job?units=10        402 + PAYMENT-REQUIRED without PAYMENT-SIGNATURE; 200 + PAYMENT-RESPONSE when paid
  POST /demo/fund           demo mode only: { "account": "G..." } mints 10 TUSDC to an existing account that
                            already has a TUSDC trustline (the payer signs its own ChangeTrust)
`;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

function fail(msg) {
  console.error(msg);
  process.exit(2);
}

const port = Number(process.env.METER_PORT || process.env.PORT || 4022);
const host = process.env.HOST || '127.0.0.1';
if (!Number.isInteger(port) || port < 0 || port > 65535) fail('Invalid port: ' + port);

// checked before anything is created on testnet
function intEnv(name, def, min, max) {
  const text = (process.env[name] || def).trim();
  if (!/^\d+$/.test(text) || BigInt(text) < min || (max !== undefined && BigInt(text) > max)) fail(name + ' must be a whole number ' + (max === undefined ? 'of at least ' + min : 'from ' + min + ' to ' + max) + ', got "' + text + '"');
  return BigInt(text);
}
const pricePerUnit = intEnv('PRICE_PER_UNIT', '137000', 1n);
const maxHold = intEnv('MAX_HOLD', '5000000', 1n);
const feeBps = Number(intEnv('FEE_BPS', '100', 0n, BigInt(MAX_FEE_BPS)));

const facilitatorUrl = (process.env.FACILITATOR_URL || 'http://127.0.0.1:4021').replace(/\/+$/, '');
let contractId = (process.env.CONTRACT_ID || '').trim();
let operatorPub = (process.env.OPERATOR_PUBLIC_KEY || '').trim();

if (!contractId || !operatorPub) {
  let sup;
  try {
    const r = await fetch(facilitatorUrl + '/supported');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    sup = await r.json();
  } catch (e) {
    console.error('Could not reach facilitator at ' + facilitatorUrl + '/supported (' + ((e && e.message) || e) + ').');
    fail('Start the facilitator first with: npm run facilitator');
  }
  const kind = sup && Array.isArray(sup.kinds) ? sup.kinds.find((k) => k.scheme === 'auth-capture') : null;
  if (!kind || !kind.extra || !kind.extra.contractId || !kind.extra.operator) {
    fail('Facilitator /supported did not advertise auth-capture contractId and operator.');
  }
  contractId = contractId || kind.extra.contractId;
  operatorPub = operatorPub || kind.extra.operator;
}

const chain = new Chain(TESTNET);
const rawTok = (process.env.TOKEN_ID || process.env.HOLD_CAPTURE_TOKEN || '').trim();
let tokOpt;
try {
  tokOpt = resolveTokenOption(rawTok);
} catch (e) {
  fail(e.message);
}
const demoMode = tokOpt.mode === 'tusdc';

async function horizonAccount(pub) {
  const r = await fetch(chain.cfg.horizonUrl + '/accounts/' + pub);
  if (!r.ok) return null;
  return r.json();
}
async function accountExists(pub) {
  return (await horizonAccount(pub)) !== null;
}
/** For a Stellar Asset Contract (name "CODE:ISSUER"), returns whether the account has a usable trustline; null for other SEP-41 tokens. */
async function sacTrustline(tokenMetaName, pub) {
  const m = /^(.+):([A-Z0-9]+)$/.exec(tokenMetaName || '');
  if (!m || !StrKey.isValidEd25519PublicKey(m[2])) return null;
  const acct = await horizonAccount(pub);
  if (!acct) return false;
  const b = (acct.balances || []).find((x) => x.asset_code === m[1] && x.asset_issuer === m[2]);
  return !!b && b.is_authorized !== false;
}

let tokenId;
let payTo = (process.env.PAY_TO || '').trim();
let feeReceiver = (process.env.FEE_RECEIVER || '').trim();
let consent = null;
let demo = null; // { issuer, asset }
const setupTxs = [];

if (demoMode) {
  const issuer = Keypair.random();
  const payKp = payTo ? null : Keypair.random();
  const feeKp = feeReceiver ? null : Keypair.random();
  if (payTo && !StrKey.isValidEd25519PublicKey(payTo)) fail('PAY_TO must be a G... public key.');
  if (feeReceiver && !StrKey.isValidEd25519PublicKey(feeReceiver)) fail('FEE_RECEIVER must be a G... public key.');
  payTo = payTo || payKp.publicKey();
  feeReceiver = feeReceiver || feeKp.publicKey();
  console.log('Demo mode: creating a fresh TUSDC test asset and trustlines for PAY_TO and FEE_RECEIVER...');
  const toFund = [issuer, payKp, feeKp].filter(Boolean);
  await Promise.all(toFund.map((k) => chain.friendbot(k.publicKey())));
  for (const [n, pub] of [['PAY_TO', payTo], ['FEE_RECEIVER', feeReceiver]]) {
    if (!(await accountExists(pub))) fail(n + ' ' + pub + ' does not exist on testnet. Omit it to get a fresh funded account.');
  }
  // Trustlines: accounts whose keys we hold sign here; accounts given by env must already trust TUSDC.
  const asset = new Asset('TUSDC', issuer.publicKey());
  const holders = [payKp, feeKp].filter(Boolean);
  const sac = await chain.submitSoroban(issuer, [Operation.createStellarAssetContract({ asset })], 'deploy demo TUSDC SAC');
  setupTxs.push({ label: 'deploy demo TUSDC SAC', hash: sac.hash });
  if (holders.length) {
    const tl = await chain.submit(await chain.build(issuer.publicKey(), holders.map((h) => Operation.changeTrust({ asset, source: h.publicKey() }))), [issuer, ...holders], 'PAY_TO/FEE_RECEIVER trustlines');
    setupTxs.push({ label: 'PAY_TO/FEE_RECEIVER TUSDC trustlines', hash: tl.hash });
  }
  tokenId = asset.contractId(chain.passphrase);
  for (const [n, pub, kp] of [['PAY_TO', payTo, payKp], ['FEE_RECEIVER', feeReceiver, feeKp]]) {
    if (!kp && (await sacTrustline('TUSDC:' + issuer.publicKey(), pub)) !== true) {
      fail(n + ' ' + pub + ' has no TUSDC trustline. Omit ' + n + ' in demo mode, or add the trustline first.');
    }
  }
  demo = { issuer, asset };
  consent = payKp;
} else {
  if (!payTo || !feeReceiver) {
    fail('TOKEN_ID=' + rawTok + ' needs PAY_TO and FEE_RECEIVER: existing accounts that can receive this token (a trustline for a classic asset such as USDC).\n' +
      'Example: TOKEN_ID=usdc PAY_TO=G... FEE_RECEIVER=G... npm run meter-api\n' +
      'Or omit TOKEN_ID to use demo mode (fresh TUSDC with funded PAY_TO and FEE_RECEIVER).');
  }
  if (!StrKey.isValidEd25519PublicKey(payTo) || !StrKey.isValidEd25519PublicKey(feeReceiver)) fail('PAY_TO and FEE_RECEIVER must be valid Stellar G... public keys.');
  tokenId = tokOpt.contractId;
  for (const [n, pub] of [['PAY_TO', payTo], ['FEE_RECEIVER', feeReceiver]]) {
    if (!(await accountExists(pub))) fail(n + ' ' + pub + ' does not exist on testnet.');
  }
  let meta;
  try {
    meta = await inspectSep41Token(chain, tokenId, payTo);
  } catch (e) {
    fail('Cannot read SEP-41 metadata of token ' + tokenId + ': ' + ((e && e.message) || e));
  }
  for (const [n, pub] of [['PAY_TO', payTo], ['FEE_RECEIVER', feeReceiver]]) {
    if ((await sacTrustline(meta.name, pub)) === false) fail(n + ' ' + pub + ' has no authorized trustline for ' + meta.name + '. Add it first; capture would fail otherwise.');
  }
  tokOpt = { ...tokOpt, label: tokOpt.label + ', symbol ' + meta.symbol + ', decimals ' + meta.decimals };
}


async function demoFund({ method, path, body }) {
  if (path !== '/demo/fund') return null;
  if (!demo) return { status: 404, body: { error: '/demo/fund exists only in demo mode (TOKEN_ID unset or tusdc)' } };
  if (method !== 'POST') return { status: 405, body: { error: 'POST only' } };
  const account = body && typeof body.account === 'string' ? body.account.trim() : '';
  if (!StrKey.isValidEd25519PublicKey(account)) return { status: 400, body: { error: 'account must be a G... public key' } };
  if (!(await accountExists(account))) {
    try {
      await chain.friendbot(account);
    } catch (e) {
      return { status: 400, body: { error: 'account does not exist and Friendbot failed: ' + ((e && e.message) || e) } };
    }
  }
  if ((await sacTrustline('TUSDC:' + demo.issuer.publicKey(), account)) !== true) {
    // Testnet demo only: the demo issuer is the TUSDC issuer, so it cannot add a trustline for the payer.
    return { status: 400, body: { error: 'account has no TUSDC trustline; add one first (the payer signs its own ChangeTrust)', asset: { code: 'TUSDC', issuer: demo.issuer.publicKey() } } };
  }
  const pay = await chain.submit(await chain.build(demo.issuer.publicKey(), [Operation.payment({ destination: account, asset: demo.asset, amount: '10' })]), [demo.issuer], 'demo fund payer');
  const balance = await chain.tokenBalance(tokenId, account, demo.issuer.publicKey());
  return { body: { ok: true, account, tokenId, minted: '100000000', mintTx: pay.hash, balance: balance.toString() } };
}

// Demo mode holds PAY_TO's key, so it can also offer the format of x402 PR #4124, where the receiver signs each capture.
let pr4124 = null;
if (demoMode && consent) {
  try {
    const { kinds } = await (await fetch(facilitatorUrl + '/supported')).json();
    if (kinds.some((k) => k.extra && k.extra.authCaptureEscrow)) pr4124 = { binding: await openPr4124(chain), consent };
  } catch (e) {
    console.log('x402 PR #4124 format is off: ' + ((e && e.message) || e));
  }
}

const api = await createMeterApi({
  chain, facilitatorUrl, contractId, operatorPub, tokenId, payTo, feeReceiver, pricePerUnit, maxHold, feeBps, port, host,
  healthExtra: { demoMode, tokenLabel: tokOpt.label, ...(demo ? { demoAsset: { code: 'TUSDC', issuer: demo.issuer.publicKey() } } : {}) },
  pr4124, extraRoutes: demoFund, facilitatorToken: (process.env.FACILITATOR_TOKEN || '').trim(),
});

console.log('Metered API listening on ' + api.url);
console.log('  facilitator : ' + facilitatorUrl);
console.log('  contract    : ' + contractId);
console.log('  operator    : ' + operatorPub);
console.log('  token       : ' + tokenId + ' (' + tokOpt.label + ')');
console.log('  payTo       : ' + payTo);
console.log('  feeReceiver : ' + feeReceiver);
for (const t of setupTxs) console.log('  setup tx    : ' + t.label + ' ' + t.hash);
console.log('  pricing     : ' + pricePerUnit + '/unit, max hold ' + maxHold + ', fee ' + feeBps + ' bps');
console.log('Try it:');
console.log('  curl -i ' + api.url + '/job?units=10');
if (demoMode) console.log('  paid flow   : npm run x402:check   (one command; starts its own default servers on ports 14021/14022)');

const shutdown = async (sig) => {
  console.log('\nReceived ' + sig + ', shutting down metered API...');
  await api.close();
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
