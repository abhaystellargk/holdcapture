// Deploy the committed prebuilt WASM with the JS SDK only (no Rust, no stellar CLI):
// upload -> create -> extend the code + instance TTL (paid here, reported as a deploy cost).
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Operation, Address, Contract, SorobanDataBuilder, TransactionBuilder, xdr, scValToNative } from '@stellar/stellar-sdk';

export const DAY_LEDGERS = 17_280;
/** Matches the contract's instance rule (extend to 30 days) plus one day, so the first payment pays no instance/code rent. */
export const DEPLOY_EXTEND_TO = 31 * DAY_LEDGERS;

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** Reads wasm/SHA256SUMS ("<hex>  hold_capture.wasm") and checks the file against it. */
export function loadVerifiedWasm(wasmPath, sumsPath) {
  const wasm = readFileSync(wasmPath);
  const line = readFileSync(sumsPath, 'utf8').split('\n').find((l) => l.trim().endsWith('hold_capture.wasm'));
  if (!line) throw new Error('no hold_capture.wasm line in ' + sumsPath);
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  const actual = sha256Hex(wasm);
  if (expected !== actual) throw new Error('WASM hash mismatch: ' + actual + ' != SHA256SUMS ' + expected);
  return { wasm, hash: actual };
}

export function codeKey(wasmHashHex) {
  return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHashHex, 'hex') }));
}

/**
 * Returns { contractId, txs: [{ label, hash, fee }] }. Costs are paid by the operator (deployer).
 */
export async function deployContract(chain, deployer, wasm, { extendTo = DEPLOY_EXTEND_TO } = {}) {
  const txs = [];
  const hash = sha256Hex(wasm);
  const up = await chain.submitSoroban(deployer, [Operation.uploadContractWasm({ wasm })], 'upload wasm');
  txs.push({ label: 'upload wasm', hash: up.hash, fee: up.fee, rent: up.rent });
  const cr = await chain.submitSoroban(
    deployer,
    [Operation.createCustomContract({ address: new Address(deployer.publicKey()), wasmHash: Buffer.from(hash, 'hex'), salt: randomBytes(32) })],
    'create contract',
  );
  const contractId = scValToNative(cr.res.returnValue);
  txs.push({ label: 'create contract', hash: cr.hash, fee: cr.fee, rent: cr.rent });
  const ext = await extendTtl(chain, deployer, [codeKey(hash), new Contract(contractId).getFootprint()], extendTo, 'extend code+instance TTL');
  txs.push({ label: 'extend code+instance TTL to ' + extendTo + ' ledgers', hash: ext.hash, fee: ext.fee, rent: ext.rent });
  return { contractId, wasmHash: hash, txs };
}

export async function extendTtl(chain, source, keys, extendTo, label) {
  const data = new SorobanDataBuilder().setReadOnly(keys).build();
  const acct = await chain.server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(acct, { fee: '100000', networkPassphrase: chain.passphrase })
    .setSorobanData(data)
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setTimeout(120)
    .build();
  const prepared = await chain.server.prepareTransaction(tx);
  return chain.submit(prepared, [source], label);
}
