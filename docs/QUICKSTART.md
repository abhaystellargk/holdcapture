# Quickstart

Stellar **testnet only, unaudited**. You need Node 22.12 or newer.

```
npm install github:abhaystellargk/holdcapture
```

`npm audit` in your project will flag `axios`, because Stellar SDK 17.5.0 asks for an older one. Add `"overrides": { "axios": "1.22.0" }`
to your `package.json` before installing, as this repository does.

You don't deploy anything. A shared testnet contract is built in: it has no owner, no upgrade and keeps every payment separate.
`connectHolds` checks that the contract on chain is the published build before it is used.

## Hold, charge, return the rest

```js
import { connectHolds, describeRequest, signHold, testnetSandbox } from 'hold-capture';

// Throwaway accounts and test dollars, so you can run this as it is
const { operator, customer, merchant, token } = await testnetSandbox();

// Your server
const holds = await connectHolds({ operator, token });
const request = await holds.request({ payer: customer.publicKey(), receiver: merchant.publicKey(), amount: '100' });

// The customer's device: show the terms, then sign
console.log(describeRequest(request));
const authorization = await signHold(request, customer, { token, maxAmount: '100' });

// Your server
const hold = await holds.place(request, authorization);
await holds.settle(hold, '63.20');
```

- `request` and `hold` are plain JSON. **Store the hold**: every later call needs it.
- Pass `place` your own copy of the request, not one the customer sent back.
- The operator account sends the transactions and pays the network fees. Use one operator per server process.

| Later | Call |
|---|---|
| Take part of the hold, more than once | `holds.capture(hold, '10')` |
| Cancel, everything goes back | `holds.release(hold)` |
| Send captured money back | `holds.refund(hold, '5', merchantKeypair)` |
| What is still held | `holds.status(hold)` |
| Your server is gone and the deadline has passed (customer) | `reclaimHold(hold, customerKeypair)` |

Deadlines are set in `request`: `captureWithin` (default 7 days), `refundWithin` (30 days), `signWithin` (10 minutes), all in seconds. The customer has the last word on how long money may stay held: `signHold` refuses more than 31 days unless their limits say otherwise (`maxLockSeconds`).

A caller of paid APIs can also cap what it spends in total: `const budget = createBudget('5')` from `hold-capture/paid-api`, then `payAndFetch(url, { payer, token, maxAmount, budget })`. It counts every signed hold in full, and it lives in the caller's code: the contract has no total budget.
A refused call throws a `HoldError` whose `name` says why, for example `ExceedsCapturable`, `AuthorizationExpired` or `FeeOutOfBounds`.

**Browser wallet.** Instead of a keypair, `signHold` takes `{ address, signAuthEntry(preimage) }`, the shape Varial (formerly Freighter) uses.
The real extension passed a manual test on the live page (Edge on Windows only); see [freighter-manual-test.md](freighter-manual-test.md).

**Your own token.** Pass any SEP-41 contract ID as `token`. The customer and the merchant need a trustline if it is a classic asset.
Stellar assets have 7 decimals. For a token with another number, the customer's side passes it: `signHold(request, wallet, { token, maxAmount, decimals: 18 })`.

**Before signing, show the customer the terms** from `describeRequest(request)`, including `captureBy`: until then the money stays held unless you release it.

## Bill any API by usage (x402)

The caller holds a maximum, your function runs, and only its real cost is charged.

```js
import { payAndFetch, servePaidApi } from 'hold-capture/paid-api';

const api = await servePaidApi({
  holds, payTo: merchant.publicKey(), maxHold: '0.50',
  run: async ({ query }) => ({ cost: '0.06', body: { answer: 'your result' } }),
});

const answer = await payAndFetch(api.url + '/?q=hello', { payer: customer, token, maxAmount: '0.50' });
```

- If `run` throws, nothing is charged and the hold goes back.
- A cost above `maxHold` is charged as `maxHold`, the most the caller signed for.
- The caller's own `maxAmount` decides what is signed, whatever the server asks for.
- It listens on 127.0.0.1 unless you pass `host`. A paid call takes about 15 seconds.
- To serve several callers at the same time, use `connectHolds({ operator, token, parallel: 4 })`. It opens extra testnet accounts that only pay network fees.
- The wire format is a draft. The one in x402 PR #4124 is supported separately, in `x402/pr4124.mjs`.

## Run the examples

```
git clone https://github.com/abhaystellargk/holdcapture && cd holdcapture && npm ci
npm run example:hotel
npm run example:paid-api
npm run sdk:check        # every call above plus 10 things that must be refused, on testnet
```
