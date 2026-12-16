// Auth-entry helpers. The payer (or a refunding receiver) signs ONLY its own Soroban auth entry; the
// operator is the transaction source, signs the envelope and pays every fee.
import { Address, contract, scValToNative } from '@stellar/stellar-sdk';

/** Plain description of one SorobanAuthorizationEntry (works on the stellar-sdk 17 XDR objects). */
export function describeEntry(entry) {
  const c = entry.credentials;
  const cred = c.address || c.addressV2 || (c.addressWithDelegates && c.addressWithDelegates.addressCredentials);
  const inv = (i) => {
    const f = i.function.contractFn;
    return {
      contract: f ? Address.fromScAddress(f.contractAddress).toString() : null,
      fn: f ? f.functionName.toString() : i.function.type,
      args: f ? f.args : [],
      subs: i.subInvocations.map(inv),
    };
  };
  return { credentials: c.type, address: cred ? Address.fromScAddress(cred.address).toString() : null, root: inv(entry.rootInvocation) };
}

/**
 * Checks that an address-credential entry is exactly: payer -> contract.fn(...) with one sub-invocation
 * token.transfer(payer, contract, amount). Returns a list of problems (empty = ok).
 */
export function checkPayerEntry(entry, { payer, contractId, fn, token, amount }) {
  const d = describeEntry(entry);
  const p = [];
  if (d.credentials === 'sorobanCredentialsSourceAccount') p.push('not an address-credential entry');
  if (d.address !== payer) p.push('entry address ' + d.address + ' is not the payer');
  if (d.root.contract !== contractId || d.root.fn !== fn) p.push('root is ' + d.root.contract + '.' + d.root.fn);
  if (d.root.subs.length !== 1) p.push(d.root.subs.length + ' sub-invocations, expected 1');
  const s = d.root.subs[0];
  if (s) {
    if (s.contract !== token || s.fn !== 'transfer') p.push('sub is ' + s.contract + '.' + s.fn);
    const a = s.args;
    const from = a[0] && Address.fromScVal(a[0]).toString();
    const to = a[1] && Address.fromScVal(a[1]).toString();
    if (from !== payer || to !== contractId) p.push('transfer ' + from + ' -> ' + to);
    const amt = a[2] ? scValToNative(a[2]) : undefined;
    if (amount !== undefined && amt !== BigInt(amount)) p.push('transfer amount ' + amt);
  }
  return p;
}


/**
 * Signs, for each keypair, exactly that address's own auth entry in an AssembledTransaction.
 * Refuses if the set of addresses that must sign is not exactly the expected set.
 */
export async function signOwnEntries(tx, keypairs, networkPassphrase) {
  const need = tx.needsNonInvokerSigningBy().slice().sort();
  const have = keypairs.map((k) => k.publicKey()).sort();
  if (JSON.stringify(need) !== JSON.stringify(have)) {
    throw new Error('unexpected signers: transaction needs [' + need.join(', ') + '] but [' + have.join(', ') + '] were offered');
  }
  for (const kp of keypairs) {
    const signer = contract.basicNodeSigner(kp, networkPassphrase);
    await tx.signAuthEntries({ address: kp.publicKey(), signAuthEntry: signer.signAuthEntry });
  }
  const left = tx.needsNonInvokerSigningBy();
  if (left.length) throw new Error('still unsigned: ' + left.join(', '));
}

/** Address-credential entries in a built AssembledTransaction (after simulation). */
export function addressEntries(tx) {
  return tx.built.operations[0].auth.filter((e) => e.credentials.type !== 'sorobanCredentialsSourceAccount');
}
