// Optional Freighter wallet (browser extension). Only used when the user ticks "Use Freighter as the payer".
import { Buffer } from 'buffer';
import { isConnected, requestAccess, signTransaction as fSignTx, signAuthEntry as fSignAuth } from '@stellar/freighter-api';
import { Networks } from '@stellar/stellar-sdk';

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
  if (!r || r.error || !r.address) throw new Error('Freighter access was not granted' + (r && r.error ? ': ' + r.error : ''));
  return r.address;
}

export async function signTransaction(xdr: string, addr: string): Promise<string> {
  const r: any = await fSignTx(xdr, { networkPassphrase: Networks.TESTNET, address: addr });
  if (r.error) throw new Error('Freighter refused to sign: ' + r.error);
  return r.signedTxXdr;
}

export async function signAuthEntry(preimage: string, addr: string): Promise<{ signedAuthEntry: string; signerAddress: string }> {
  const r: any = await fSignAuth(preimage, { networkPassphrase: Networks.TESTNET, address: addr });
  if (r.error) throw new Error('Freighter refused to sign the auth entry: ' + r.error);
  const s = r.signedAuthEntry;
  return { signedAuthEntry: typeof s === 'string' ? s : Buffer.from(s).toString('base64'), signerAddress: r.signerAddress || addr };
}
