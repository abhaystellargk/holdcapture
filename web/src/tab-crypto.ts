// The three node:crypto functions the x402 modules use, for the browser build (see vite.config.ts).
import { Buffer } from 'buffer';
import { hash } from '@stellar/stellar-sdk';

export function createHash(name: string) {
  if (name !== 'sha256') throw new Error('unsupported hash ' + name);
  const parts: Uint8Array[] = [];
  return {
    update(data: any) { parts.push(Buffer.from(data)); return this; },
    digest(encoding?: 'hex' | 'base64'): any { const h = Buffer.from(hash(Buffer.concat(parts))); return encoding ? h.toString(encoding) : h; },
  };
}
export function randomBytes(n: number) {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
}
/** Compares every byte whatever the result. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) throw new RangeError('inputs must have the same length');
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
