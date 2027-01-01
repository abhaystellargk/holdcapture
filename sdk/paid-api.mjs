// Usage-billed HTTP APIs over x402 (draft auth-capture scheme): hold a maximum, run your function, charge what it cost.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { contract } from '@stellar/stellar-sdk';
import { TESTNET_CONTRACT, Chain, TESTNET } from './index.mjs';
import { createFacilitator } from '../x402/facilitator.mjs';
import { createMeterApi } from '../x402/meter-api.mjs';
import { createBudget as unitBudget, payForJob } from '../x402/agent.mjs';
import { toUnits } from '../client/format.mjs';

/**
 * Serves GET <path>. run({ query }) returns { cost: '0.137', body: {...} } and is called only after the hold is placed.
 * If run throws, the whole hold goes back and nothing is charged. A cost above maxHold is charged as maxHold.
 * holds: from connectHolds(). payTo: the account that receives the money.
 */
export async function servePaidApi({ holds, payTo, maxHold, run, path = '/', description = 'paid API', port = 0, host = '127.0.0.1' }) {
  const facilitatorToken = randomBytes(32).toString('hex');
  const facilitator = await createFacilitator({ chain: holds.chain, operator: holds.client.operator, hold: holds.client, lanes: holds.lanes, authToken: facilitatorToken });
  try {
    const api = await createMeterApi({
      chain: holds.chain, facilitatorUrl: facilitator.url, facilitatorToken, contractId: holds.contractId, operatorPub: holds.operator,
      tokenId: holds.token, payTo, maxHold: toUnits(maxHold, holds.decimals), feeBps: 0, port, host,
      job: { path, description, run: async (req) => { const r = await run(req); return { body: r.body, cost: toUnits(r.cost, holds.decimals) }; } },
    });
    return { url: api.url, close: async () => { await api.close(); await facilitator.close(); } };
  } catch (e) {
    await facilitator.close();
    throw e;
  }
}

/** A total across calls, e.g. createBudget('5'). Kept by your code, not by the contract; every signed hold counts in full. */
export const createBudget = (total, decimals = 7) => unitBudget(toUnits(total, decimals));

/** Calls a paid API as the payer. limits { token, maxAmount } are the payer's own, whatever the server asks for. */
export async function payAndFetch(url, { payer, token, maxAmount, budget, maxLockSeconds, decimals = 7, contractId = TESTNET_CONTRACT, chain = new Chain(TESTNET) }) {
  const wasm = await readFile(new URL('../wasm/hold_capture.wasm', import.meta.url));
  // simulated with the operator as the invoker; only its public key is needed
  const hold = async (requirements) => ({ client: await contract.Client.fromWasm(wasm, { contractId, networkPassphrase: chain.passphrase, rpcUrl: chain.cfg.rpcUrl, server: chain.server, publicKey: requirements.extra.operator }) });
  const r = await payForJob({ chain, hold, payer, url, limits: { asset: token, maxAmount: toUnits(maxAmount, decimals), maxLockSeconds, budget } });
  return { status: r.status, body: r.body, payment: r.paymentResponse };
}
