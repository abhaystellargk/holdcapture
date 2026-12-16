import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Address, nativeToScVal, xdr, StrKey, Networks } from '@stellar/stellar-sdk';
import { checkPayerEntry, signOwnEntries } from './sign.mjs';

const payer = Keypair.random().publicKey();
const contractId = StrKey.encodeContract(Buffer.alloc(32, 1));
const token = StrKey.encodeContract(Buffer.alloc(32, 2));

function inv(c, fn, args, subs = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(c).toScAddress(), functionName: fn, args })),
    subInvocations: subs,
  });
}
function entry(who, root) {
  const cred = xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
    address: new Address(who).toScAddress(), nonce: xdr.Int64.fromString('7'), signatureExpirationLedger: 100, signature: xdr.ScVal.scvVoid(),
  }));
  return new xdr.SorobanAuthorizationEntry({ credentials: cred, rootInvocation: root });
}
const transfer = (from, to, amt, tk = token) =>
  inv(tk, 'transfer', [new Address(from).toScVal(), new Address(to).toScVal(), nativeToScVal(amt, { type: 'i128' })]);
const want = { payer, contractId, fn: 'authorize', token, amount: 1_000_000_000n };

test('accepts exactly authorize -> token.transfer(payer, contract, amount)', () => {
  const e = entry(payer, inv(contractId, 'authorize', [], [transfer(payer, contractId, 1_000_000_000n)]));
  assert.deepEqual(checkPayerEntry(e, want), []);
});

test('flags a different amount, recipient, token, signer or extra call', () => {
  const other = Keypair.random().publicKey();
  const cases = [
    entry(payer, inv(contractId, 'authorize', [], [transfer(payer, contractId, 1_000_000_001n)])),
    entry(payer, inv(contractId, 'authorize', [], [transfer(payer, other, 1_000_000_000n)])),
    entry(payer, inv(contractId, 'authorize', [], [transfer(payer, contractId, 1_000_000_000n, contractId)])),
    entry(other, inv(contractId, 'authorize', [], [transfer(payer, contractId, 1_000_000_000n)])),
    entry(payer, inv(contractId, 'authorize', [], [transfer(payer, contractId, 1_000_000_000n), transfer(payer, contractId, 1n)])),
    entry(payer, inv(contractId, 'capture', [], [transfer(payer, contractId, 1_000_000_000n)])),
  ];
  for (const [i, e] of cases.entries()) assert.ok(checkPayerEntry(e, want).length > 0, 'case ' + i);
});

test('signOwnEntries refuses when the required signer set differs from the offered keys', async () => {
  const a = Keypair.random();
  const b = Keypair.random();
  const fake = (need) => ({ needsNonInvokerSigningBy: () => need, signAuthEntries: async () => { throw new Error('must not sign'); } });
  await assert.rejects(signOwnEntries(fake([a.publicKey(), b.publicKey()]), [a], Networks.TESTNET), /unexpected signers/);
  await assert.rejects(signOwnEntries(fake([a.publicKey()]), [a, b], Networks.TESTNET), /unexpected signers/);
});

test('signOwnEntries signs only the offered address and checks nothing is left', async () => {
  const a = Keypair.random();
  const signed = [];
  let need = [a.publicKey()];
  const tx = { needsNonInvokerSigningBy: () => need, signAuthEntries: async ({ address }) => { signed.push(address); need = []; } };
  await signOwnEntries(tx, [a], Networks.TESTNET);
  assert.deepEqual(signed, [a.publicKey()]);
});
