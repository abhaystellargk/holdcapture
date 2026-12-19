import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TESTNET_USDC, TOKEN_CODE, TOKEN_DECIMALS, resolveTokenOption } from './token.mjs';

test('TESTNET_USDC points to the official Stellar testnet USDC SAC', () => {
  assert.equal(TESTNET_USDC.code, 'USDC');
  assert.equal(TESTNET_USDC.issuer, 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
  assert.equal(TESTNET_USDC.contractId, 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA');
  assert.equal(TESTNET_USDC.decimals, 7);
});

test('resolveTokenOption handles default tusdc, usdc, custom C... and rejects invalid values', () => {
  assert.equal(resolveTokenOption('').mode, 'tusdc');
  assert.equal(resolveTokenOption('tusdc').code, TOKEN_CODE);
  assert.equal(resolveTokenOption('TUSDC').decimals, TOKEN_DECIMALS);

  const u = resolveTokenOption('usdc');
  assert.equal(u.mode, 'sac');
  assert.equal(u.contractId, TESTNET_USDC.contractId);

  const custom = resolveTokenOption('CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE');
  assert.equal(custom.mode, 'sac');
  assert.equal(custom.contractId, 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE');

  assert.throws(() => resolveTokenOption('not-a-contract'), /Invalid token option/);
  assert.throws(() => resolveTokenOption('GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'), /Invalid token option/);
});
