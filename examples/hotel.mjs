// Hold 100, charge the 63.20 actually owed, return 36.80. Run: node examples/hotel.mjs (about 40 seconds, no setup)
import { connectHolds, describeRequest, signHold, testnetSandbox } from 'hold-capture';

const { operator, customer, merchant, token } = await testnetSandbox(); // throwaway test accounts and test dollars
const holds = await connectHolds({ operator, token });

// 1. Your server asks for a hold
const request = await holds.request({ payer: customer.publicKey(), receiver: merchant.publicKey(), amount: '100' });

// 2. The customer checks and signs it, on their own device
console.log('Customer approves a hold of', describeRequest(request).amount);
const authorization = await signHold(request, customer, { token, maxAmount: '100' });

// 3. Your server places the hold, and later charges the final bill
const hold = await holds.place(request, authorization);
console.log('Held:   ', (await holds.status(hold)).held);
const done = await holds.settle(hold, '63.20');
console.log('Charged: 63.20  https://stellar.expert/explorer/testnet/tx/' + done.captured);
console.log('Returned the rest: https://stellar.expert/explorer/testnet/tx/' + done.released);
console.log('Held:   ', (await holds.status(hold)).held);
