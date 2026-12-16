import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contract, Keypair, Networks } from '@stellar/stellar-sdk';
import { errorTable } from './ops.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasm = readFileSync(join(ROOT, 'wasm/hold_capture.wasm'));

const client = await contract.Client.fromWasm(wasm, {
  contractId: 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE',
  networkPassphrase: Networks.TESTNET,
  rpcUrl: 'https://rpc.invalid',
  publicKey: Keypair.random().publicKey(),
});

test('spec exposes every public function from SPEC section 5', () => {
  const names = client.spec.funcs().map((f) => String(typeof f.name === 'function' ? f.name() : f.name));
  for (const n of ['authorize', 'charge', 'capture', 'void_hold', 'reclaim', 'refund', 'payment_id', 'get_state']) {
    assert.ok(names.includes(n), n + ' missing from spec');
  }
});

test('error table maps codes 1..21 to names and the doc messages the SDK returns', () => {
  const t = errorTable(client.spec);
  for (let c = 1; c <= 21; c++) assert.ok(t[c] && t[c].name && t[c].message, 'code ' + c);
  assert.equal(t[1].name, 'AlreadyCollected');
  assert.equal(t[4].name, 'AuthorizationExpired');
  assert.equal(t[10].name, 'ExceedsRefundable');
  const msgs = new Set(Object.values(t).map((e) => e.message));
  assert.equal(msgs.size, 21, 'messages must be unique so decode() is unambiguous');
});
