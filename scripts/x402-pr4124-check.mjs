#!/usr/bin/env node
// Pays a metered API in the format of x402 PR #4124, through that proposal's own escrow contract on Stellar testnet.
// npm run x402:pr4124. Exit code 0 = every line passed. Agent, server and facilitator are ours, the contract is theirs;
// their TypeScript packages are not part of this check.
import { readFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { HoldClient } from '../client/ops.mjs';
import { issueTestToken } from '../client/token.mjs';
import { TESTNET_CONTRACT } from '../sdk/index.mjs';
import { payForJob } from '../x402/agent.mjs';
import { HEADERS, encodeHeader } from '../x402/encoding.mjs';
import { createFacilitator } from '../x402/facilitator.mjs';
import { postJson } from '../x402/http.mjs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { PR4124_ESCROW, createPr4124Facilitator, openPr4124, paymentInfoFromPayload, signConsent, signPr4124 } from '../x402/pr4124.mjs';

let failed = 0;
const row = (name, ok, note = '') => { if (!ok) failed++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + note)); };
const chain = new Chain(TESTNET);
const wasm = readFileSync(new URL('../wasm/hold_capture.wasm', import.meta.url));
const [issuer, operator, payer, receiver, feeReceiver] = Array.from({ length: 5 }, () => Keypair.random());
const [binding] = await Promise.all([openPr4124(chain), ...[issuer, operator, payer, receiver, feeReceiver].map((k) => chain.friendbot(k.publicKey()))]);
const { tokenId } = await issueTestToken(chain, issuer, [payer, receiver, feeReceiver], payer, '10');
const hold = await HoldClient.create(chain, operator, wasm, TESTNET_CONTRACT);
const fac = await createFacilitator({ chain, operator, hold, pr4124: createPr4124Facilitator({ chain, operator, binding }) });
const api = await createMeterApi({
  chain, facilitatorUrl: fac.url, contractId: TESTNET_CONTRACT, operatorPub: operator.publicKey(), tokenId, payTo: receiver.publicKey(),
  feeReceiver: feeReceiver.publicKey(), pricePerUnit: 137_000n, maxHold: 5_000_000n, pr4124: { binding, consent: receiver },
});
const limits = { asset: tokenId, maxAmount: 5_000_000n };
const url = api.url + '/job?units=10';
const balance = (k) => chain.tokenBalance(tokenId, k.publicKey(), operator.publicKey());
console.log('escrow contract of x402 PR #4124: ' + PR4124_ESCROW + ', ' + new Date().toISOString());

const paid = await payForJob({ chain, hold, payer, url, limits, prefer: 'pr4124' });
const ext = (paid.paymentResponse || {}).extensions || {};
row('paid request: hold 0.50, capture 0.137 and return the rest in one transaction', paid.status === 200 && ext.captureTransaction && ext.captureTransaction === ext.voidTransaction, JSON.stringify(paid.body));
console.log('       authorize ' + (paid.paymentResponse || {}).transaction + '\n       capture   ' + ext.captureTransaction);
const [p, r, f] = await Promise.all([payer, receiver, feeReceiver].map(balance));
row('exact balances: payer -0.137, receiver +0.13563, fee +0.00137', p === 98_630_000n && r === 1_356_300n && f === 13_700n, [p, r, f].join(' '));
const again = await fetch(url, { headers: { [HEADERS.signature]: paid.payloadHeader } });
row('the same payment twice is refused', again.status === 402 && /already_collected/.test((await again.json()).error));

// a second hold, finished by hand
const req = paid.requirements;
const now = await chain.ledgerTime();
const pay = await signPr4124({ chain, payer, requirements: req, now });
const settle = async (payload, over = {}) => (await postJson(fac.url + '/settle', { paymentPayload: { x402Version: 2, payload }, paymentRequirements: { ...req, ...over } })).body;
const changed = (await postJson(fac.url + '/verify', { paymentPayload: { ...pay, payload: { ...pay.payload, salt: '00'.repeat(32) } }, paymentRequirements: req })).body;
row('a changed payment is refused', changed.isValid === false && /authorization_entry/.test(changed.invalidReason), changed.invalidReason);
const placed = (await postJson(fac.url + '/settle', { paymentPayload: pay, paymentRequirements: req })).body;
row('second hold placed', placed.success === true, placed.errorReason);
const paymentInfo = paymentInfoFromPayload(req, pay.payload);
const good = await signConsent({ chain, binding, consent: receiver, paymentInfo, type: 'capture', amount: 1_000_000n, feeBps: 100 });
const more = await settle({ ...good, amount: '2000000', feeAmount: '20000' });
row('capturing more than the receiver approved is refused', !more.success && /consent_entry/.test(more.errorReason), more.errorReason);
const none = await settle({ type: 'void', paymentInfo });
row('finishing without the receiver\'s approval is refused', !none.success && /payload_format/.test(none.errorReason), none.errorReason);
const back = await settle(await signConsent({ chain, binding, consent: receiver, paymentInfo, type: 'void' }));
row('void returns the hold', back.success === true && await balance(payer) === 98_630_000n, back.errorReason);
const own = await payForJob({ chain, hold, payer, url, limits });
row('the same server still takes HoldCapture payments', own.status === 200 && !own.requirements.extra.authCaptureEscrow, JSON.stringify(own.body));
await api.close();
await fac.close();
console.log('PR #4124 RESULT: ' + (failed ? 'FAIL' : 'PASS'));
process.exit(failed ? 1 : 0);
