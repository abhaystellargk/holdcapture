import type { Keypair } from '@stellar/stellar-sdk';
import type { Chain, Holds } from './index.mjs';

export function servePaidApi(o: {
  holds: Holds; payTo: string; maxHold: string; path?: string; description?: string; port?: number; host?: string;
  run(req: { query: URLSearchParams }): Promise<{ cost: string; body: unknown }> | { cost: string; body: unknown };
}): Promise<{ url: string; close(): Promise<void> }>;
export interface Budget { readonly left: bigint; take(amount: bigint | string): () => void }
export function createBudget(total: string, decimals?: number): Budget;
export function payAndFetch(url: string, o: { payer: Keypair; token: string; maxAmount: string; budget?: Budget; maxLockSeconds?: number; decimals?: number; contractId?: string; chain?: Chain }): Promise<{ status: number; body: any; payment: any }>;
