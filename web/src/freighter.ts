// Optional Varial wallet (formerly Freighter; browser extension). Only used when the user ticks "Use Varial … as the payer".
import { Buffer } from 'buffer';
import { getNetwork, isConnected, requestAccess, signTransaction as fSignTx, signAuthEntry as fSignAuth } from '@stellar/freighter-api';
import { Networks } from '@stellar/stellar-sdk';

/** The wallet API reports errors as { code, message, ext? } objects (older versions: strings). */
function reason(e: any): string {
  return typeof e === 'string' ? e : (e && e.message) || 'unknown wallet error';
}

export async function available(): Promise<boolean> {
  try {
    const r: any = await isConnected();
    return !!(r && r.isConnected);
  } catch {
    return false;
  }
}

export async function address(): Promise<string> {
  const r: any = await requestAccess();
  if (!r || r.error || !r.address) throw new Error('Varial access was not granted' + (r && r.error ? ': ' + reason(r.error) : ''));
  const n: any = await getNetwork();
  if (n.error) throw new Error('could not read the Varial network: ' + reason(n.error));
  if (n.networkPassphrase !== Networks.TESTNET) throw new Error('Varial is set to ' + (n.network || 'another network') + '. Switch it to Testnet and try again; nothing was signed.');
  return r.address;
}

export async function signTransaction(xdr: string, addr: string): Promise<string> {
  const r: any = await fSignTx(xdr, { networkPassphrase: Networks.TESTNET, address: addr });
  if (r.error) throw new Error('Varial did not sign the transaction: ' + reason(r.error));
  return r.signedTxXdr;
}

export async function signAuthEntry(preimage: string, addr: string): Promise<{ signedAuthEntry: string; signerAddress: string }> {
  const r: any = await fSignAuth(preimage, { networkPassphrase: Networks.TESTNET, address: addr });
  if (r.error || !r.signedAuthEntry) throw new Error('Varial did not sign the auth entry: ' + reason(r.error));
  const s = r.signedAuthEntry;
  return { signedAuthEntry: typeof s === 'string' ? s : Buffer.from(s).toString('base64'), signerAddress: r.signerAddress || addr };
}
