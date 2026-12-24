// Sell any function by usage: the caller holds at most 0.50 and pays only for what the call used.
// Run: node examples/paid-api.mjs (about 60 seconds, no setup)
import { connectHolds, testnetSandbox } from 'hold-capture';
import { payAndFetch, servePaidApi } from 'hold-capture/paid-api';

const { operator, customer, merchant, token } = await testnetSandbox();
const holds = await connectHolds({ operator, token });

const api = await servePaidApi({
  holds, payTo: merchant.publicKey(), maxHold: '0.50',
  run: ({ query }) => {
    const words = (query.get('text') || '').split(/\s+/).filter(Boolean); // your real work goes here
    return { cost: (words.length * 0.01).toFixed(2), body: { words: words.length } };
  },
});

const answer = await payAndFetch(api.url + '/?text=pay+only+for+what+you+use', { payer: customer, token, maxAmount: '0.50' });
console.log('HTTP', answer.status, answer.body);
console.log('Held 0.50, charged', Number(answer.payment.extensions.captured) / 1e7, ' https://stellar.expert/explorer/testnet/tx/' + answer.payment.extensions.captureTransaction);
await api.close();
