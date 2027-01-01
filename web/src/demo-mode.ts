// Demo mode: throwaway testnet keys created in this tab, a fresh test token, and one hold with the ending the visitor picked,
// against the loaded contract. Reuses the repo's Node client modules (same code path as node demo.mjs).
import { Buffer } from 'buffer';
import { Keypair, Operation, TransactionBuilder, Networks } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../../client/chain.mjs';
import { issueTestToken } from '../../client/token.mjs';
import { HoldClient } from '../../client/ops.mjs';
import { fromUnits, toUnits } from '../../client/format.mjs';
import * as freighter from './freighter';

export type Log = (text: string, hash?: string) => void;
/** Token balances (base units) read from the chain after a step. */
export type Step = (label: string, payer: bigint, held: bigint, receiver: bigint) => void;

export type Scenario = 'bill' | 'gone' | 'cheat' | 'agent';
/** What the visitor chose: the hotel's final bill, or the size of the agent's job. */
export interface Choice { scenario: Scenario; bill: string; units: number }

/** Accounts from the last run in this tab. Reused while the payer still has 5.00, so later runs skip the setup. */
let session: { operator: Keypair; receiver: Keypair; payerKp: Keypair; tokenId: string } | null = null;
const HOLD = toUnits('5');
/** How long the "hotel disappears" hold lasts. */
const SHORT_HOLD_S = 30;

export async function runDemo(contractId: string, wasm: Uint8Array, log: Log, step: Step, useFreighter: boolean, choice: Choice): Promise<void> {
  const chain: any = new Chain(TESTNET);
  if (!useFreighter && session && (await chain.tokenBalance(session.tokenId, session.payerKp.publicKey(), session.operator.publicKey())) >= HOLD) {
    log('Same throwaway accounts as your last run');
    await payment(chain, contractId, wasm, log, step, session.operator, session.receiver, session.payerKp.publicKey(), session.payerKp, session.tokenId, choice);
    return;
  }
  const issuer = Keypair.random();
  const operator = Keypair.random();
  const receiver = Keypair.random();
  const payerKp = useFreighter ? null : Keypair.random();
  const payerPub = useFreighter ? await freighter.address() : payerKp!.publicKey();
  const [runs, gets, pays] = choice.scenario === 'agent' ? ['payment service', 'API', 'agent'] : ['hotel operator', 'hotel', 'guest'];
  log('Throwaway accounts: ' + runs + ' ' + operator.publicKey().slice(0, 8) + '…, ' + gets + ' ' + receiver.publicKey().slice(0, 8) + '…, ' + pays + ' ' + payerPub.slice(0, 8) + '…' + (useFreighter ? ' (Varial)' : ''));
  const fund = [issuer, operator, receiver].map((k) => chain.friendbot(k.publicKey()));
  if (payerKp) fund.push(chain.friendbot(payerKp.publicKey()));
  else fund.push(chain.friendbot(payerPub).catch(() => log('Friendbot skipped the Varial account (probably already funded)')));
  await Promise.all(fund);
  log('Funded with Friendbot');

  let tokenId: string;
  if (payerKp) {
    const t = await issueTestToken(chain, issuer, [payerKp, receiver], payerKp, '10');
    tokenId = t.tokenId;
    logSetup(t.txs, log, choice.scenario === 'agent' ? 'agent' : 'guest');
  } else {
    const t = await issueTestToken(chain, issuer, [receiver], null, '');
    tokenId = t.tokenId;
    logSetup(t.txs, log, choice.scenario === 'agent' ? 'agent' : 'guest');
    // Varial signs the payer's trustline; the issuer then mints 10 to it
    const acct = await chain.server.getAccount(payerPub);
    const tl = new TransactionBuilder(acct, { fee: '1000', networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.changeTrust({ asset: t.asset })).setTimeout(300).build();
    const signed = await freighter.signTransaction(tl.toXDR(), payerPub);
    const tx = TransactionBuilder.fromXDR(signed, Networks.TESTNET);
    const sent = await chain.submit(tx, [], 'trustline');
    log('Varial: trustline signed', sent.hash);
    const mint = await chain.submit(await chain.build(issuer.publicKey(), [Operation.payment({ destination: payerPub, asset: t.asset, amount: '10' })]), [issuer], 'mint');
    log('Minted 10 TUSDC to the Varial account', mint.hash);
  }

  if (payerKp) session = { operator, receiver, payerKp, tokenId };
  await payment(chain, contractId, wasm, log, step, operator, receiver, payerPub, payerKp, tokenId, choice);
}

/** The token setup in plain words, in the order issueTestToken sends it. */
function logSetup(txs: { label: string; hash: string }[], log: Log, payer: string) {
  for (const x of txs) log(x.label.startsWith('deploy') ? 'Created a test dollar for this demo' : 'Set up the accounts to hold it' + (/mint/.test(x.label) ? ' and gave the ' + payer + ' 10.00' : ''), x.hash);
}

async function payment(chain: any, contractId: string, wasm: Uint8Array, log: Log, step: Step, operator: Keypair, receiver: Keypair,
  payerPub: string, payerKp: Keypair | null, tokenId: string, { scenario, bill, units }: Choice): Promise<void> {
  const balances = async (label: string) => {
    const [p, h, r] = await Promise.all([payerPub, contractId, receiver.publicKey()].map((a) => chain.tokenBalance(tokenId, a, operator.publicKey())));
    step(label, p, h, r);
  };
  await balances('Start');

  const hc: any = await HoldClient.create(chain, operator, Buffer.from(wasm), contractId);
  if (scenario === 'agent') {
    const { agentPays } = await import('./agent-demo'); // loaded only when chosen
    return agentPays({ chain, contractId, wasm, hc, operator, receiver, agent: payerKp!, tokenId, units, log, balances });
  }
  const now = await chain.ledgerTime(); // the contract's clock; this computer's may be wrong
  const deadline = now + (scenario === 'gone' ? SHORT_HOLD_S : 3600);
  const info = {
    operator: operator.publicKey(), payer: payerPub, receiver: receiver.publicKey(), token: tokenId,
    max_amount: HOLD, pre_approval_expiry: BigInt(Math.min(now + 600, deadline)), authorization_expiry: BigInt(deadline),
    refund_expiry: BigInt(now + 7200), min_fee_bps: 0, max_fee_bps: 0, fee_receiver: undefined,
    salt: BigInt(Math.floor(Math.random() * 2 ** 40)),
  };
  let a: any;
  if (payerKp) {
    a = await hc.authorize(info, HOLD, payerKp);
  } else {
    const tx: any = await hc.client.authorize({ info, amount: HOLD });
    await tx.signAuthEntries({ address: payerPub, signAuthEntry: (preimage: string) => freighter.signAuthEntry(preimage, payerPub) });
    const sent: any = await tx.signAndSend();
    a = { ok: true, hash: sent.sendTransactionResponse.hash };
  }
  if (!a.ok) throw new Error('authorize failed: ' + a.error.name);
  log('The guest signed once: 5.00 is held (the hotel paid the network fee)', a.hash);
  await balances('5.00 held');

  if (scenario === 'gone') return disappear(chain, contractId, wasm, log, balances, hc, info, payerKp!);
  if (scenario === 'cheat') await cheat(log, balances, hc, info, a.tx, operator);
  else {
    const c = await hc.capture(info, toUnits(bill), 0);
    if (!c.ok) throw new Error('capture failed: ' + c.error.name);
    log('The hotel charged ' + bill, c.hash);
    await balances(bill + ' charged');
    if (toUnits(bill) === HOLD) return;
  }
  const v = await hc.voidHold(info);
  if (!v.ok) throw new Error('void failed: ' + v.error.name);
  const rest = scenario === 'cheat' ? HOLD : HOLD - toUnits(bill);
  log('The remaining ' + fromUnits(rest) + ' went back to the guest', v.hash);
  await balances('Rest returned');
}

/** Nobody captures or voids. After the deadline the payer takes the hold back in its own transaction. */
async function disappear(chain: any, contractId: string, wasm: Uint8Array, log: Log, balances: (l: string) => Promise<void>, hc: any, info: any, payerKp: Keypair) {
  log('The hotel goes silent. The hold can be charged for ' + SHORT_HOLD_S + ' seconds in this demo (days in real use)');
  const own: any = await HoldClient.create(chain, payerKp, Buffer.from(wasm), contractId);
  const early = await own.reclaim(info, payerKp);
  if (early.ok) throw new Error('the payer could reclaim before the deadline');
  log('Blocked: the guest cannot take it back early either (' + early.error.name + ')');
  for (let i = 0; i < 40; i++) {
    const r = await own.reclaim(info, payerKp);
    if (r.ok) {
      log('Deadline passed. The guest took the 5.00 back, with no help from the hotel or this site', r.hash);
      await balances('Taken back');
      const late = await hc.capture(info, 1n, 0);
      if (late.ok) throw new Error('a late charge went through');
      log('Blocked: the hotel comes back and tries to charge (' + late.error.name + ')');
      return;
    }
    if (r.error.name !== 'NotYetExpired') throw new Error('reclaim failed: ' + r.error.name);
    await new Promise((f) => setTimeout(f, 2000));
  }
  throw new Error('the deadline did not pass in time');
}

/** Each attempt is checked by the real contract on the real hold, and must be refused. */
async function cheat(log: Log, balances: (l: string) => Promise<void>, hc: any, info: any, authorizeTx: any, operator: Keypair) {
  const tries: [string, () => Promise<any>][] = [
    ['charge 6.00 on a 5.00 hold', () => hc.capture(info, toUnits('6'), 0)],
    ['send the money to another account', () => hc.capture({ ...info, receiver: operator.publicKey() }, HOLD, 0)],
    ['take a 5% fee the guest never agreed to', () => hc.capture(info, HOLD, 500)],
    ['use the guest\'s signature a second time', () => hc.replay(authorizeTx)],
  ];
  for (const [what, run] of tries) {
    const r = await run();
    if (r.ok) throw new Error('this should have been refused: ' + what);
    log('Blocked: ' + what + ' (' + r.error.name + ')');
  }
  await balances('After 4 attempts');
}
