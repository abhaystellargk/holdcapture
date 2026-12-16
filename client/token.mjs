// Fresh test stablecoin for each demo run: a classic asset "TUSDC" from a new issuer, its Stellar Asset
// Contract (SAC), trustlines, and an initial mint to the payer. All via the JS SDK.
import { Asset, Operation } from '@stellar/stellar-sdk';

export const TOKEN_CODE = 'TUSDC';
export const TOKEN_DECIMALS = 7;

/** holders: keypairs that need a trustline. Returns { asset, tokenId, txs }. */
export async function issueTestToken(chain, issuer, holders, mintTo, mintAmountText) {
  const asset = new Asset(TOKEN_CODE, issuer.publicKey());
  const txs = [];
  const sac = await chain.submitSoroban(issuer, [Operation.createStellarAssetContract({ asset })], 'deploy token SAC');
  txs.push({ label: 'deploy TUSDC SAC', hash: sac.hash, fee: sac.fee });
  const ops = holders.map((h) => Operation.changeTrust({ asset, source: h.publicKey() }));
  ops.push(Operation.payment({ destination: mintTo.publicKey(), asset, amount: mintAmountText }));
  const tl = await chain.submit(await chain.build(issuer.publicKey(), ops), [issuer, ...holders], 'trustlines + mint');
  txs.push({ label: 'trustlines + mint ' + mintAmountText + ' ' + TOKEN_CODE, hash: tl.hash, fee: tl.fee });
  return { asset, tokenId: asset.contractId(chain.passphrase), txs };
}
