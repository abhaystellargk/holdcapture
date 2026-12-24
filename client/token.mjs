// Token helpers for HoldCapture on Stellar testnet:
// - Default: a fresh classic test dollar ("TUSDC", 7 decimals) and its Stellar Asset Contract (SAC).
// - Optional: official Stellar testnet USDC SAC or any custom SEP-41 contract ID.
import { Asset, Operation, StrKey, scValToNative, rpc } from '@stellar/stellar-sdk';

export const TOKEN_CODE = 'TUSDC';
export const TOKEN_DECIMALS = 7;

// Official Stellar testnet USDC (https://developers.stellar.org/docs/build/agentic-payments/x402).
export const TESTNET_USDC = Object.freeze({
  code: 'USDC',
  issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  contractId: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  decimals: 7,
});

/**
 * Resolves a CLI/env token selector:
 * - empty or "tusdc" -> self-minted demo TUSDC
 * - "usdc" -> official Stellar testnet USDC SAC
 * - "C..." -> custom SEP-41 contract ID
 */
export function resolveTokenOption(raw) {
  const v = (raw || '').trim();
  if (!v || v.toLowerCase() === 'tusdc') {
    return { mode: 'tusdc', label: 'TUSDC (fresh test asset)', code: TOKEN_CODE, decimals: TOKEN_DECIMALS };
  }
  if (v.toLowerCase() === 'usdc') {
    return { mode: 'sac', label: 'USDC (official testnet SAC)', ...TESTNET_USDC };
  }
  if (StrKey.isValidContract(v)) {
    return { mode: 'sac', label: 'custom SEP-41 token', code: 'TOKEN', contractId: v, decimals: TOKEN_DECIMALS };
  }
  throw new Error('Invalid token option "' + v + '". Use "tusdc", "usdc", or a valid Stellar contract ID (C...).');
}

/** Read-only SEP-41 metadata check (name, symbol, decimals) via Soroban simulation. */
export async function inspectSep41Token(chain, tokenId, sourcePub) {
  const out = { tokenId };
  for (const fn of ['name', 'symbol', 'decimals']) {
    const tx = await chain.build(sourcePub, [Operation.invokeContractFunction({ contract: tokenId, function: fn, args: [] })]);
    const sim = await chain.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error('SEP-41 ' + fn + '() failed on ' + tokenId + ': ' + sim.error);
    out[fn] = scValToNative(sim.result.retval);
  }
  return out;
}

/** holders: keypairs that need a trustline. mintTo may be null (no mint). Returns { asset, tokenId, txs }. */
export async function issueTestToken(chain, issuer, holders, mintTo, mintAmountText) {
  const asset = new Asset(TOKEN_CODE, issuer.publicKey());
  const txs = [];
  const sac = await chain.submitSoroban(issuer, [Operation.createStellarAssetContract({ asset })], 'deploy token SAC');
  txs.push({ label: 'deploy TUSDC SAC', hash: sac.hash, fee: sac.fee });
  const ops = holders.map((h) => Operation.changeTrust({ asset, source: h.publicKey() }));
  if (mintTo) ops.push(Operation.payment({ destination: mintTo.publicKey(), asset, amount: mintAmountText }));
  const tl = await chain.submit(await chain.build(issuer.publicKey(), ops), [issuer, ...holders], 'trustlines + mint');
  txs.push({ label: mintTo ? 'trustlines + mint ' + mintAmountText + ' ' + TOKEN_CODE : 'trustlines', hash: tl.hash, fee: tl.fee });
  return { asset, tokenId: asset.contractId(chain.passphrase), txs };
}
