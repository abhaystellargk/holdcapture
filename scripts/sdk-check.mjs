#!/usr/bin/env node
// Developer kit against Stellar testnet: the parts a merchant and a customer rely on, including what must be refused.
// npm run sdk:check. Exit code 0 = every line passed.
import { Keypair, Networks, contract } from '@stellar/stellar-sdk';
import { connectHolds, describeRequest, reclaimHold, signHold, testnetSandbox } from 'hold-capture';
import { payAndFetch, servePaidApi } from 'hold-capture/paid-api';

let failed = 0;
const row = (name, ok, note = '') => { if (!ok) failed++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + note)); };
const refuses = async (name, promise, pattern) => {
  const r = await promise.then(() => 'was accepted', (e) => e.name + ': ' + e.message);
  row(name, pattern.test(r), r);
};
const json = (v) => JSON.parse(JSON.stringify(v)); // everything crosses the wire as JSON in real use

const { operator, customer, merchant, token } = await testnetSandbox();
const holds = await connectHolds({ operator, token, parallel: 3 });
const limits = { token, maxAmount: '20', receiver: merchant.publicKey() };
const terms = { payer: customer.publicKey(), receiver: merchant.publicKey(), amount: '20' };
const balance = (k) => holds.chain.tokenBalance(token, k.publicKey(), operator.publicKey());

const [request, other, short] = (await Promise.all([holds.request(terms), holds.request(terms), holds.request({ ...terms, amount: '3', captureWithin: 40 })])).map(json);
row('request shows the terms', describeRequest(request).amount === '20.00' && describeRequest(request).receiver === merchant.publicKey());
await refuses('customer refuses more than their limit', signHold(request, customer, { ...limits, maxAmount: '19.99' }), /above your limit/);
await refuses('customer refuses another token', signHold(request, customer, { ...limits, token: holds.contractId }), /another token/);
await refuses('customer refuses another receiver', signHold(request, customer, { ...limits, receiver: operator.publicKey() }), /another receiver/);
const lie = json(request);
lie.info.receiver = operator.publicKey();
await refuses('customer refuses when the terms shown are not the terms signed', signHold(lie, customer, { token, maxAmount: '20' }), /differ from the terms shown/);

// a browser wallet instead of a keypair, for the short hold
const node = contract.basicNodeSigner(customer, Networks.TESTNET);
const [auth, authShort] = await Promise.all([
  signHold(request, customer, limits),
  signHold(short, { address: customer.publicKey(), signAuthEntry: (p) => node.signAuthEntry(p) }, limits),
]);
await refuses('a signature for one hold does not place another', holds.place(other, auth), /WrongAuthorization/);
const [hold, abandoned] = (await Promise.all([holds.place(request, auth), holds.place(short, authShort)])).map(json); // sent together on purpose
row('two holds placed at the same time', (await holds.status(hold)).held === '20.00' && (await holds.status(abandoned)).held === '3.00');
await refuses('the same signature cannot be used twice', holds.place(request, auth), /AlreadyCollected|HostAuthError/);
await refuses('charging more than the hold', holds.capture(hold, '20.01'), /ExceedsCapturable/);
await refuses('a fee the customer did not sign for', holds.capture(hold, '1', { feeBps: 100 }), /FeeOutOfBounds/);
const done = await holds.settle(hold, '12.50');
row('settle takes 12.50 and returns 7.50', done.captured && done.released && (await holds.status(hold)).held === '0.00' && await balance(merchant) === 125_000_000n, JSON.stringify(done));
await holds.refund(hold, '2.50', merchant);
row('refund from the merchant', (await holds.status(hold)).refundable === '10.00' && await balance(merchant) === 100_000_000n);

let back;
for (let i = 0; i < 30 && !back; i++) {
  back = await reclaimHold(abandoned, customer).catch(async (e) => { if (e.name !== 'NotYetExpired') throw e; await new Promise((r) => setTimeout(r, 2000)); });
}
row('customer takes an abandoned hold back alone', !!back && (await holds.status(abandoned)).held === '0.00' && await balance(customer) === 900_000_000n);

const api = await servePaidApi({
  holds, payTo: merchant.publicKey(), maxHold: '0.50',
  run: ({ query }) => { if (query.get('fail')) throw new Error('on purpose'); return { cost: query.get('cost'), body: { hello: 'world' } }; },
});
const pay = (q, maxAmount = '0.50') => payAndFetch(api.url + '/?' + q, { payer: customer, token, maxAmount });
console.log('  (the next line prints one expected error)');
const [good, bad, free, big] = await Promise.all([pay('cost=0.137'), pay('fail=1'), pay('cost=0'), pay('cost=9')]);
row('paid API charges what the call cost', good.status === 200 && good.body.hello === 'world' && good.payment.extensions.captured === '1370000', JSON.stringify(good.body));
row('a job that throws costs nothing', bad.status === 500 && bad.payment.extensions.captured === '0' && bad.payment.extensions.void.success, JSON.stringify(bad.body));
row('a free answer costs nothing', free.status === 200 && free.payment.extensions.captured === '0' && free.payment.extensions.void.success);
row('a cost above the hold is charged as the hold', big.status === 200 && big.payment.extensions.captured === '5000000');
await refuses('agent refuses a price above its limit', pay('cost=0', '0.49'), /above the limit/);
await api.close();
row('balances add up', await balance(customer) === 900_000_000n - 6_370_000n && await balance(merchant) === 100_000_000n + 6_370_000n);
await refuses('a contract with other code is refused', connectHolds({ operator: Keypair.random(), token, contractId: token }), /./);
console.log('SDK RESULT: ' + (failed ? 'FAIL' : 'PASS'));
process.exit(failed ? 1 : 0);
