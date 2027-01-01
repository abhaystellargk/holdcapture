// "An AI agent pays for a job": the repo's own x402 agent, metered API and payment service (x402/*.mjs), all in this tab.
// Only the transport is replaced (tab-http.ts). The hold, the charge and the return are real testnet transactions.
// Two over-limit tries are shown: the contract refuses a charge above the hold, and the agent refuses to sign above its own limit.
import { Buffer } from 'buffer';
import { contract, type Keypair } from '@stellar/stellar-sdk';
import { createFacilitator } from '../../x402/facilitator.mjs';
import { createMeterApi } from '../../x402/meter-api.mjs';
import { payForJob } from '../../x402/agent.mjs';
import { HEADERS, decodeHeader, infoFromJson } from '../../x402/encoding.mjs';
import { fromUnits } from '../../client/format.mjs';
import { tabFetch, watch } from './tab-http';
import { AGENT_HOLD, OVERCHARGE, PRICIER_HOLD, UNIT_PRICE } from './agent-terms';
import type { Log } from './demo-mode';

export async function agentPays({ chain, contractId, wasm, hc, operator, receiver, agent, tokenId, units, log, balances }: {
  chain: any; contractId: string; wasm: Uint8Array; hc: any; operator: Keypair; receiver: Keypair; agent: Keypair; tokenId: string; units: number;
  log: Log; balances: (label: string) => Promise<void>;
}) {
  const cost = fromUnits(UNIT_PRICE * BigInt(units));
  const held = fromUnits(AGENT_HOLD);
  const service: any = await createFacilitator({ chain, operator, hold: hc } as any);
  const meterApi = (maxHold: bigint) => createMeterApi({
    chain, facilitatorUrl: service.url, contractId, operatorPub: operator.publicKey(), tokenId, payTo: receiver.publicKey(),
    feeReceiver: undefined, feeBps: 0, pricePerUnit: UNIT_PRICE, maxHold,
  } as any);
  const api = await meterApi(AGENT_HOLD);
  // the agent's own view of the contract: public data only, no operator key
  const view = { client: await contract.Client.fromWasm(Buffer.from(wasm), { contractId, networkPassphrase: chain.passphrase, rpcUrl: chain.cfg.rpcUrl, server: chain.server, publicKey: operator.publicKey() }) };
  const url = api.url + '/job?units=' + units;
  const limits = { asset: tokenId, maxAmount: AGENT_HOLD };
  // what the agent signed, so the page can try to take more from that very hold
  let signed = '';
  const request = (u: string, o?: any) => { signed = o?.headers?.[HEADERS.signature] ?? signed; return tabFetch(u, o); };
  let overcharge = '';
  try {
    log('The agent will sign for at most ' + held + ' for one job');
    watch(async (path, status, body) => {
      if (path === '/job' && status === 402) log('The agent asks for a job of ' + units + ' units. The API answers 402 Payment Required: hold up to ' + held);
      if (!body.success) return;
      if (path === '/settle') {
        log('The agent signed once, within its own limit: ' + held + ' is held', body.transaction);
        await balances(held + ' held');
        // while the money is held, and before the API charges: ask the real contract for more than the hold
        const r = await hc.capture(infoFromJson((decodeHeader(signed) as any).payload.paymentInfo), OVERCHARGE, 0);
        overcharge = r.ok ? 'accepted' : r.error.name;
        if (!r.ok) log('Blocked: the API tries to charge ' + fromUnits(OVERCHARGE) + ' from the ' + held + ' hold (' + overcharge + ')');
      }
      if (path === '/capture') { log('The job is done and cost ' + cost + '. The API charged exactly that', body.transaction); await balances(cost + ' charged'); }
      if (path === '/void') { log('The remaining ' + fromUnits(AGENT_HOLD - UNIT_PRICE * BigInt(units)) + ' went back to the agent', body.transaction); await balances('Rest returned'); }
    });
    const run: any = await payForJob({ chain, hold: view, payer: agent, url, limits, request } as any);
    if (run.status !== 200) throw new Error(run.body.error || 'the API answered ' + run.status);
    if (overcharge !== 'ExceedsCapturable') throw new Error('a charge above the hold was not refused as expected: ' + overcharge);
    const { capture, void: rest } = run.paymentResponse.extensions;
    if (!capture.success || !rest.success) throw new Error('the payment did not finish: ' + (capture.errorReason || rest.errorReason));
    log('The API delivered the result: ' + run.body.result.slice(0, 16) + '…');
    watch(null);
    const again = await tabFetch(url, { headers: { [HEADERS.signature]: run.payloadHeader } });
    const { error } = await again.json();
    if (again.status !== 402) throw new Error('a used payment was accepted twice');
    log('Blocked: the same payment sent a second time (' + (/AlreadyCollected|HostAuthError/.exec(error)?.[0] || error) + ')');
    // another API asks for a bigger hold than the agent allows: refused by the agent's own code, before it signs anything
    const pricier = await meterApi(PRICIER_HOLD);
    try {
      const refusal = await payForJob({ chain, hold: view, payer: agent, url: pricier.url + '/job?units=' + units, limits, request: tabFetch } as any)
        .then(() => '', (e: any) => String(e.message || e));
      if (!/above the limit/.test(refusal)) throw new Error('the agent did not refuse a hold above its limit: ' + (refusal || 'it paid'));
      log('Blocked: a pricier API asks to hold ' + fromUnits(PRICIER_HOLD) + '. That is above the agent\'s limit, so it signs nothing');
    } finally {
      await pricier.close();
    }
  } finally {
    watch(null);
    await api.close();
    await service.close();
  }
}
