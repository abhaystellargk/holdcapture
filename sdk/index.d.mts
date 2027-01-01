import type { Keypair } from '@stellar/stellar-sdk';

/** Plain JSON. Safe to send to the customer and to store. */
export interface HoldRequest { network: string; contractId: string; decimals: number; amount: string; info: Record<string, string | number | null>; entry: string }
/** Plain JSON. Store it: capture, release, refund and reclaim all need it. */
export interface Hold { id: string; contractId: string; decimals: number; info: Record<string, string | number | null>; transaction: string }
export interface Wallet { address: string; signAuthEntry(preimageXdr: string): Promise<{ signedAuthEntry: string }> }
export interface Tx { transaction: string }

export const TESTNET_CONTRACT: string;
export const WASM_SHA256: string;
export const TESTNET: { rpcUrl: string; horizonUrl: string; friendbotUrl: string; passphrase: string };
export class Chain { constructor(cfg?: typeof TESTNET); }
export class HoldError extends Error { code: number | null }

export class Holds {
  readonly contractId: string;
  readonly operator: string;
  readonly token: string;
  readonly decimals: number;
  request(terms: { payer: string; receiver: string; amount: string; captureWithin?: number; refundWithin?: number; signWithin?: number; maxFeeBps?: number; feeReceiver?: string }): Promise<HoldRequest>;
  place(request: HoldRequest, authorization: string): Promise<Hold>;
  capture(hold: Hold, amount: string, opts?: { feeBps?: number }): Promise<Tx>;
  release(hold: Hold): Promise<Tx>;
  settle(hold: Hold, amount: string, opts?: { feeBps?: number }): Promise<{ captured: string; released: string | null; releaseError?: string }>;
  refund(hold: Hold, amount: string, from: Keypair): Promise<Tx>;
  status(hold: Hold): Promise<{ held: string; refundable: string; captureBy: Date }>;
}
export function connectHolds(o: { operator: Keypair; token: string; contractId?: string; wasm?: Uint8Array; parallel?: number; chain?: Chain }): Promise<Holds>;
export function describeRequest(r: HoldRequest): { amount: string; token: string; receiver: string; maxFeePercent: number; signBy: Date; captureBy: Date; refundBy: Date };
export function signHold(r: HoldRequest, signer: Keypair | Wallet, limits: { token: string; maxAmount: string; receiver?: string; decimals?: number; maxLockSeconds?: number; contractId?: string }, chain?: Chain): Promise<string>;
export function reclaimHold(hold: Hold, payer: Keypair, o?: { wasm?: Uint8Array; chain?: Chain }): Promise<Tx>;
export function testnetSandbox(chain?: Chain): Promise<{ operator: Keypair; customer: Keypair; merchant: Keypair; token: string }>;
