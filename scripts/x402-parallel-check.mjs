#!/usr/bin/env node
// Several agents pay the metered API at the same moment (Stellar testnet).  npm run x402:parallel [-- N [LANES]]
// One account can have one transaction in flight. LANES accounts send at the same time (default N); 1 = the operator only, in turn.
// Uses the contract of the last `node demo.mjs` run. Exit code 0 = every payment succeeded and nothing is left held.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, Operation, contract } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { issueTestToken } from '../client/token.mjs';
import { HoldClient } from '../client/ops.mjs';
import { Lanes } from '../client/lanes.mjs';
import { createFacilitator } from '../x402/facilitator.mjs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { payForJob } from '../x402/agent.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const N = Number(process.argv[2] || '4');
if (!Number.isInteger(N) || N < 2 || N > 8) { console.error('N must be 2 to 8'); process.exit(2); }
const LANES = Number(process.argv[3] || N);
if (!Number.isInteger(LANES) || LANES < 1 || LANES > 8) { console.error('LANES must be 1 to 8'); process.exit(2); }
let contractId;
try {
  contractId = JSON.parse(readFileSync(join(ROOT, 'deployments/latest.json'), 'utf8')).contractId;
} catch {
  console.error('No deployments/latest.json yet: run node demo.mjs first.');
  process.exit(2);
}
const chain = new Chain(TESTNET);
const wasm = readFileSync(join(ROOT, 'wasm/hold_capture.wasm'));
const [issuer, operator, receiver, feeReceiver] = Array.from({ length: 4 }, () => Keypair.random());
const payers = Array.from({ length: N }, () => Keypair.random());
await Promise.all([issuer, operator, receiver, feeReceiver, ...payers].map((k) => chain.friendbot(k.publicKey())));
const { asset, tokenId } = await issueTestToken(chain, issuer, [receiver, feeReceiver, ...payers], payers[0], '10');
await chain.submit(await chain.build(issuer.publicKey(), payers.slice(1).map((p) => Operation.payment({ destination: p.publicKey(), asset, amount: '10' }))), [issuer], 'mint');

const hold = await HoldClient.create(chain, operator, wasm, contractId);
const fac = await createFacilitator({ chain, operator, hold, lanes: new Lanes([hold, ...await hold.openLanes(LANES - 1, wasm)]) });
const api = await createMeterApi({
  chain, facilitatorUrl: fac.url, contractId, operatorPub: operator.publicKey(), tokenId, payTo: receiver.publicKey(),
  feeReceiver: feeReceiver.publicKey(), pricePerUnit: 137_000n, maxHold: 5_000_000n,
});
const agent = { client: await contract.Client.fromWasm(wasm, { contractId, networkPassphrase: chain.passphrase, rpcUrl: chain.cfg.rpcUrl, server: chain.server, publicKey: operator.publicKey() }) };
console.log(N + ' agents paying at once, ' + LANES + ' sending account(s), contract ' + contractId + ', ' + new Date().toISOString());
const t0 = Date.now();
const runs = await Promise.allSettled(payers.map((payer) => payForJob({ chain, hold: agent, payer, url: api.url + '/job?units=10', limits: { asset: tokenId, maxAmount: 5_000_000n } })));
let paid = 0;
for (const r of runs) {
  if (r.value && r.value.status === 200) paid++;
  console.log('  ' + (r.value ? 'HTTP ' + r.value.status + ' ' + (r.value.body.error || 'paid ' + r.value.body.cost) : 'threw ' + r.reason));
}
const left = await chain.tokenBalance(tokenId, contractId, operator.publicKey());
const got = await chain.tokenBalance(tokenId, receiver.publicKey(), operator.publicKey());
const ok = paid === N && left === 0n && got === BigInt(N) * 1_356_300n;
console.log(paid + '/' + N + ' paid in ' + Math.round((Date.now() - t0) / 1000) + ' s; still held ' + left + '; receiver got ' + got);
console.log('PARALLEL X402 RESULT: ' + (ok ? 'PASS' : 'FAIL'));
await api.close();
await fac.close();
process.exit(ok ? 0 : 1);
