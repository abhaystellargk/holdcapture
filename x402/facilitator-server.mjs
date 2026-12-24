#!/usr/bin/env node
// Standalone x402 auth-capture facilitator HTTP server for Stellar testnet.
//   npm run facilitator
// Environment variables:
//   FACILITATOR_PORT / PORT   HTTP port (default 4021)
//   HOST                      bind host (default 127.0.0.1)
//   FACILITATOR_TOKEN         bearer token required on /capture and /void (required if HOST is not loopback)
//   OPERATOR_SECRET           Stellar secret seed for the operator (optional; ephemeral Friendbot account if omitted)
//   FACILITATOR_LANES         accounts that send transactions (default 4: that many payments at a time; 1 = operator only)
//   CONTRACT_ID               HoldCapture contract ID (optional; deploys verified wasm/hold_capture.wasm if omitted)
//   RPC_URL, HORIZON_URL, FRIENDBOT_URL, DEMO_MAX_DEPLOY_XLM
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { loadVerifiedWasm, deployContract } from '../client/deploy.mjs';
import { HoldClient } from '../client/ops.mjs';
import { Lanes } from '../client/lanes.mjs';
import { createFacilitator } from './facilitator.mjs';
import { createPr4124Facilitator, openPr4124 } from './pr4124.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const HELP = `HoldCapture standalone x402 facilitator (Stellar testnet)

Usage:
  npm run facilitator
  FACILITATOR_PORT=4021 CONTRACT_ID=C... OPERATOR_SECRET=S... node x402/facilitator-server.mjs

Environment:
  FACILITATOR_PORT / PORT   Port to listen on (default: 4021)
  HOST                      Bind address (default: 127.0.0.1)
  FACILITATOR_TOKEN         Bearer token required on /capture and /void. Set the same value for the meter API.
                            Required if HOST is not a loopback address; without it, anyone who can reach the
                            port can capture or void.
  OPERATOR_SECRET           Operator secret seed S... (optional; funds a fresh testnet account if omitted)
  FACILITATOR_LANES         How many payments can be sent at the same time, 1 to 20 (default: 4). Above 1, extra accounts
                            are created and funded by Friendbot. They only pay network fees; the operator still signs.
  CONTRACT_ID               Deployed HoldCapture contract C... (optional; deploys verified WASM if omitted)
  RPC_URL / HORIZON_URL / FRIENDBOT_URL / DEMO_MAX_DEPLOY_XLM

Endpoints:
  GET  /health
  GET  /supported
  POST /verify
  POST /settle
  POST /capture
  POST /void
`;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

const port = Number(process.env.FACILITATOR_PORT || process.env.PORT || 4021);
const host = process.env.HOST || '127.0.0.1';
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('Invalid port: ' + port);
  process.exit(2);
}

const laneCount = Number(process.env.FACILITATOR_LANES || 4);
if (!Number.isInteger(laneCount) || laneCount < 1 || laneCount > 20) {
  console.error('Invalid FACILITATOR_LANES: ' + process.env.FACILITATOR_LANES);
  process.exit(2);
}

const authToken = (process.env.FACILITATOR_TOKEN || '').trim();
if (!authToken && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
  console.error('HOST ' + host + ' is reachable from other machines: set FACILITATOR_TOKEN to protect /capture and /void.');
  process.exit(2);
}

const chain = new Chain(TESTNET);
const { wasm, hash } = loadVerifiedWasm(join(ROOT, 'wasm/hold_capture.wasm'), join(ROOT, 'wasm/SHA256SUMS'));
console.log('HoldCapture facilitator starting (wasm sha256 ' + hash.slice(0, 12) + '...)');

let operator;
if (process.env.OPERATOR_SECRET) {
  operator = Keypair.fromSecret(process.env.OPERATOR_SECRET.trim());
  console.log('  operator (from OPERATOR_SECRET): ' + operator.publicKey());
} else {
  operator = Keypair.random();
  console.log('  operator (ephemeral testnet): ' + operator.publicKey() + ' (funding via Friendbot...)');
  await chain.friendbot(operator.publicKey());
}

let contractId = (process.env.CONTRACT_ID || '').trim();
if (contractId) {
  if (!StrKey.isValidContract(contractId)) {
    console.error('Invalid CONTRACT_ID: ' + contractId);
    process.exit(2);
  }
  console.log('  contract (from CONTRACT_ID): ' + contractId);
} else {
  console.log('  deploying verified HoldCapture WASM to testnet...');
  const dep = await deployContract(chain, operator, wasm, { log: (m) => console.log('  ' + m) });
  contractId = dep.contractId;
  console.log('  contract deployed: ' + contractId + ' (code was ' + dep.codeState + ')');
}

const hold = await HoldClient.create(chain, operator, wasm, contractId);
const lanes = new Lanes([hold, ...await hold.openLanes(laneCount - 1, wasm)]);
console.log('  sending accounts: ' + laneCount);
let pr4124 = null;
try {
  pr4124 = createPr4124Facilitator({ chain, operator, binding: await openPr4124(chain) });
  console.log('  also accepts the format of x402 PR #4124');
} catch (e) {
  console.log('  x402 PR #4124 format is off: ' + ((e && e.message) || e));
}
const fac = await createFacilitator({ chain, operator, hold, port, host, authToken, lanes, pr4124 });
console.log('Facilitator listening on ' + fac.url);
console.log('  GET  ' + fac.url + '/health');
console.log('  GET  ' + fac.url + '/supported');
console.log('  POST ' + fac.url + '/verify  |  /settle  |  /capture  |  /void');
console.log('Next: in another terminal, start the metered API:');
console.log('  FACILITATOR_URL=' + fac.url + ' npm run meter-api');

const shutdown = async (sig) => {
  console.log('\nReceived ' + sig + ', shutting down facilitator...');
  await fac.close();
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
