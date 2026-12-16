import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import { HEADERS, encodeHeader, decodeHeader, infoToJson, infoFromJson, jsonSafe } from '../x402/encoding.mjs';

const info = {
  operator: Keypair.random().publicKey(), payer: Keypair.random().publicKey(), receiver: Keypair.random().publicKey(),
  token: 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE', max_amount: 5_000_000n, pre_approval_expiry: 10n,
  authorization_expiry: 20n, refund_expiry: 30n, min_fee_bps: 0, max_fee_bps: 100, fee_receiver: undefined, salt: 123456789012n,
};

test('header names follow x402 v2 transport', () => {
  assert.deepEqual(HEADERS, { required: 'PAYMENT-REQUIRED', signature: 'PAYMENT-SIGNATURE', response: 'PAYMENT-RESPONSE' });
});

test('base64 JSON header round trip', () => {
  const o = { a: 1, b: 'x', c: [1, 2] };
  assert.deepEqual(decodeHeader(encodeHeader(o)), o);
  assert.throws(() => decodeHeader(''));
  assert.throws(() => decodeHeader('not base64 json'));
});

test('PaymentInfo JSON round trip keeps bigints exact', () => {
  const j = jsonSafe(infoToJson(info));
  assert.equal(j.salt, '123456789012');
  assert.deepEqual(infoFromJson(j), info);
});

test('infoFromJson rejects unknown fields, bad numbers and missing addresses', () => {
  const j = jsonSafe(infoToJson(info));
  assert.throws(() => infoFromJson({ ...j, extra_field: 1 }), /unknown/);
  assert.throws(() => infoFromJson({ ...j, max_amount: '-5' }), /integer/);
  assert.throws(() => infoFromJson({ ...j, max_amount: '1e9' }), /integer/);
  assert.throws(() => infoFromJson({ ...j, min_fee_bps: '0' }), /integer/);
  const { payer, ...noPayer } = j;
  assert.throws(() => infoFromJson(noPayer), /address/);
});
