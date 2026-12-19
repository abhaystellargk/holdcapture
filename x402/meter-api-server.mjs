#!/usr/bin/env node
// Standalone x402 metered API (resource server) for Stellar testnet.
//   npm run meter-api
// Automatically discovers CONTRACT_ID and OPERATOR_PUBLIC_KEY from GET $FACILITATOR_URL/supported if omitted.
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { resolveTokenOption, TESTNET_USDC } from '../client/token.mjs';
import { createMeterApi } from './meter-api.mjs';

const HELP = `HoldCapture standalone x402 metered API (Stellar testnet)

Usage:
  npm run meter-api
  FACILITATOR_URL=http://127.0.0.1:4021 TOKEN_ID=usdc npm run meter-api

Environment:
  METER_PORT / PORT         Port to listen on (default: 4022)
  HOST                      Bind address (default: 127.0.0.1)
  FACILITATOR_URL           Running facilitator URL (default: http://127.0.0.1:4021)
  CONTRACT_ID               HoldCapture contract C... (auto-discovered from facilitator /supported if omitted)
  OPERATOR_PUBLIC_KEY       Operator public key G... (auto-discovered from facilitator /supported if omitted)
  TOKEN_ID / HOLD_CAPTURE_TOKEN
                            "usdc" for official Stellar testnet USDC SAC (${TESTNET_USDC.contractId}),
                            or any SEP-41 contract ID C... (default: official testnet USDC)
  PAY_TO                    Receiver public key G... (optional; ephemeral address if omitted)
  FEE_RECEIVER              Fee receiver public key G... (optional; defaults to PAY_TO)
  PRICE_PER_UNIT            Base units per job unit (default: 137000 = 0.0137 at 7 decimals)
  MAX_HOLD                  Maximum hold in base units (default: 5000000 = 0.50 at 7 decimals)
  FEE_BPS                   Capture fee in bps, 0..100 (default: 100 = 1%)

Endpoints:
  GET  /health
  GET  /job?units=10        Returns 402 + PAYMENT-REQUIRED without PAYMENT-SIGNATURE; 200 + PAYMENT-RESPONSE when paid
`;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

const port = Number(process.env.METER_PORT || process.env.PORT || 4022);
const host = process.env.HOST || '127.0.0.1';
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('Invalid port: ' + port);
  process.exit(2);
}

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
    console.error('Could not reach facilitator at ' + facilitatorUrl + '/supported (' + (e && e.message || e) + ').');
    console.error('Start the facilitator first with: npm run facilitator');
    process.exit(2);
  }
  const kind = sup && Array.isArray(sup.kinds) ? sup.kinds.find((k) => k.scheme === 'auth-capture') : null;
  if (!kind || !kind.extra || !kind.extra.contractId || !kind.extra.operator) {
    console.error('Facilitator /supported did not advertise auth-capture contractId and operator.');
    process.exit(2);
  }
  contractId = contractId || kind.extra.contractId;
  operatorPub = operatorPub || kind.extra.operator;
}

const rawTok = (process.env.TOKEN_ID || process.env.HOLD_CAPTURE_TOKEN || 'usdc').trim();
const tokOpt = resolveTokenOption(rawTok === 'tusdc' ? 'usdc' : rawTok);
const tokenId = tokOpt.contractId;
const payTo = (process.env.PAY_TO || '').trim() || Keypair.random().publicKey();
const feeReceiver = (process.env.FEE_RECEIVER || '').trim() || payTo;
if (!StrKey.isValidEd25519PublicKey(payTo) || !StrKey.isValidEd25519PublicKey(feeReceiver)) {
  console.error('PAY_TO and FEE_RECEIVER must be valid Stellar G... public keys.');
  process.exit(2);
}

const pricePerUnit = BigInt(process.env.PRICE_PER_UNIT || '137000');
const maxHold = BigInt(process.env.MAX_HOLD || '5000000');
const feeBps = Number(process.env.FEE_BPS || '100');

const chain = new Chain(TESTNET);
const api = await createMeterApi({
  chain, facilitatorUrl, contractId, operatorPub, tokenId, payTo, feeReceiver, pricePerUnit, maxHold, feeBps, port, host,
});

console.log('Metered API listening on ' + api.url);
console.log('  facilitator : ' + facilitatorUrl);
console.log('  contract    : ' + contractId);
console.log('  operator    : ' + operatorPub);
console.log('  token       : ' + tokenId + ' (' + tokOpt.label + ')');
console.log('  payTo       : ' + payTo);
console.log('  pricing     : ' + pricePerUnit + '/unit, max hold ' + maxHold + ', fee ' + feeBps + ' bps');
console.log('Try it:');
console.log('  curl -i ' + api.url + '/job?units=10');

const shutdown = async (sig) => {
  console.log('\nReceived ' + sig + ', shutting down metered API...');
  await api.close();
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
