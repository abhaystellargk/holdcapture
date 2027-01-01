// One hold in Circle's testnet EURC, through the developer kit and the shared contract. Testnet only.
//
//   node scripts/eurc-payment.mjs        first run: makes the accounts and prints the address to fund
//   (get EURC for that address at https://faucet.circle.com/, network "Stellar Testnet")
//   node scripts/eurc-payment.mjs        second run: hold 5.00, charge 3.00, return 2.00
//
// The throwaway testnet keys are kept in EURC_KEYS (default: a file in the temp folder), never in the repo.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { fromUnits, toUnits } from '../client/format.mjs';
import { TESTNET_CONTRACT, connectHolds, signHold } from '../sdk/index.mjs';

// Issuer from https://developers.circle.com/stablecoins/eurc-contract-addresses
const EURC = new Asset('EURC', 'GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO');
const KEYS = process.env.EURC_KEYS || join(tmpdir(), 'holdcapture-eurc-keys.json');

const chain = new Chain(TESTNET);
const token = EURC.contractId(chain.passphrase);
const saved = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, 'utf8')) : null;
const [operator, payer, merchant] = saved
  ? saved.map((s) => Keypair.fromSecret(s))
  : [Keypair.random(), Keypair.random(), Keypair.random()];

if (!saved) {
  writeFileSync(KEYS, JSON.stringify([operator, payer, merchant].map((k) => k.secret())), { mode: 0o600 });
  await Promise.all([operator, payer, merchant].map((k) => chain.friendbot(k.publicKey())));
  const trust = [payer, merchant].map((k) => Operation.changeTrust({ asset: EURC, source: k.publicKey() }));
  await chain.submit(await chain.build(operator.publicKey(), trust), [operator, payer, merchant], 'EURC trustlines');
  // the token contract for EURC exists once anyone has created it
  await chain.submitSoroban(operator, [Operation.createStellarAssetContract({ asset: EURC })], 'deploy EURC contract')
    .catch((e) => { if (!/ExistingValue|already exists/i.test(String(e.message || e))) throw e; });
}

const balance = async (who) => fromUnits(await chain.tokenBalance(token, who.publicKey(), operator.publicKey()), 7);
const start = await balance(payer);
if (toUnits(start, 7) < toUnits('5', 7)) {
  console.log('The payer has ' + start + ' EURC. Get testnet EURC for this address at https://faucet.circle.com/ (Stellar Testnet):');
  console.log(payer.publicKey());
  console.log('Then run this again.');
  process.exit(2);
}

const holds = await connectHolds({ operator, token });
const merchantStart = await balance(merchant);
const request = await holds.request({ payer: payer.publicKey(), receiver: merchant.publicKey(), amount: '5' });
const hold = await holds.place(request, await signHold(request, payer, { token, maxAmount: '5' }));
assert.equal((await holds.status(hold)).held, '5.00');
const { captured, released, releaseError } = await holds.settle(hold, '3');
assert.equal(releaseError, undefined);
assert.equal((await holds.status(hold)).held, '0.00');
const refused = await holds.capture(hold, '1').then(() => null, (e) => e.name);
assert.ok(refused, 'a charge after the return must be refused');

const payerEnd = await balance(payer);
const merchantEnd = await balance(merchant);
assert.equal(toUnits(start, 7) - toUnits(payerEnd, 7), toUnits('3', 7));
assert.equal(toUnits(merchantEnd, 7) - toUnits(merchantStart, 7), toUnits('3', 7));

const tx = (h) => 'https://stellar.expert/explorer/testnet/tx/' + h;
console.log('token     EURC ' + token);
console.log('contract  ' + TESTNET_CONTRACT);
console.log('hold 5.00    ' + tx(hold.transaction));
console.log('charge 3.00  ' + tx(captured));
console.log('return 2.00  ' + tx(released));
console.log('payer ' + start + ' -> ' + payerEnd + ', merchant ' + merchantStart + ' -> ' + merchantEnd);
console.log('a second charge was refused: ' + refused);
console.log('EURC RESULT: PASS');
