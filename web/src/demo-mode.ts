// Demo mode: throwaway testnet keys created in this tab, a fresh test token, and one hold -> capture -> void
import { Buffer } from 'buffer';
// against the loaded contract. Reuses the repo's Node client modules (same code path as node demo.mjs).
import { Keypair, Operation, TransactionBuilder, Networks } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../../client/chain.mjs';
import { issueTestToken } from '../../client/token.mjs';
import { HoldClient } from '../../client/ops.mjs';
import { toUnits } from '../../client/format.mjs';
import * as freighter from './freighter';

export type Log = (text: string, hash?: string) => void;
/** Token balances (base units) read from the chain after a step. */
export type Step = (label: string, payer: bigint, held: bigint, receiver: bigint) => void;

export async function runDemo(contractId: string, wasm: Uint8Array, log: Log, step: Step, useFreighter: boolean): Promise<void> {
  const chain: any = new Chain(TESTNET);
  const issuer = Keypair.random();
  const operator = Keypair.random();
  const receiver = Keypair.random();
  const payerKp = useFreighter ? null : Keypair.random();
  const payerPub = useFreighter ? await freighter.address() : payerKp!.publicKey();
  log('Throwaway accounts: operator ' + operator.publicKey().slice(0, 8) + '…, receiver ' + receiver.publicKey().slice(0, 8) + '…, payer ' + payerPub.slice(0, 8) + '…' + (useFreighter ? ' (Varial)' : ''));
  const fund = [issuer, operator, receiver].map((k) => chain.friendbot(k.publicKey()));
  if (payerKp) fund.push(chain.friendbot(payerKp.publicKey()));
  else fund.push(chain.friendbot(payerPub).catch(() => log('Friendbot skipped the Varial account (probably already funded)')));
  await Promise.all(fund);
  log('Funded with Friendbot');

  let tokenId: string;
  if (payerKp) {
    const t = await issueTestToken(chain, issuer, [payerKp, receiver], payerKp, '10');
    tokenId = t.tokenId;
    for (const x of t.txs) log(x.label, x.hash);
  } else {
    const t = await issueTestToken(chain, issuer, [receiver], null, '');
    tokenId = t.tokenId;
    for (const x of t.txs) log(x.label, x.hash);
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

  const balances = async (label: string) => {
    const [p, h, r] = await Promise.all([payerPub, contractId, receiver.publicKey()].map((a) => chain.tokenBalance(tokenId, a, operator.publicKey())));
    step(label, p, h, r);
  };
  await balances('Start');

  const hc: any = await HoldClient.create(chain, operator, Buffer.from(wasm), contractId);
  const now = Math.floor(Date.now() / 1000);
  const info = {
    operator: operator.publicKey(), payer: payerPub, receiver: receiver.publicKey(), token: tokenId,
    max_amount: toUnits('5'), pre_approval_expiry: BigInt(now + 600), authorization_expiry: BigInt(now + 3600),
    refund_expiry: BigInt(now + 7200), min_fee_bps: 0, max_fee_bps: 0, fee_receiver: undefined,
    salt: BigInt(Math.floor(Math.random() * 2 ** 40)),
  };
  let a: any;
  if (payerKp) {
    a = await hc.authorize(info, toUnits('5'), payerKp);
  } else {
    const tx: any = await hc.client.authorize({ info, amount: toUnits('5') });
    await tx.signAuthEntries({ address: payerPub, signAuthEntry: (preimage: string) => freighter.signAuthEntry(preimage, payerPub) });
    const sent: any = await tx.signAndSend();
    a = { ok: true, hash: sent.sendTransactionResponse.hash };
  }
  if (!a.ok) throw new Error('authorize failed: ' + a.error.name);
  log('Payer authorized a 5.00 hold (payer signed only its own auth entry; the operator paid the fee)', a.hash);
  await balances('5.00 held');
  const c = await hc.capture(info, toUnits('2'), 0);
  if (!c.ok) throw new Error('capture failed: ' + c.error.name);
  log('Operator captured 2.00 to the receiver', c.hash);
  await balances('2.00 charged');
  const v = await hc.voidHold(info);
  if (!v.ok) throw new Error('void failed: ' + v.error.name);
  log('Operator voided the remaining 3.00 back to the payer', v.hash);
  await balances('Rest returned');
}
