import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toUnits, fromUnits, xlm, txLink, table } from './format.mjs';

test('toUnits parses decimals exactly (no floats)', () => {
  assert.equal(toUnits('63.20'), 632_000_000n);
  assert.equal(toUnits('0.0000001'), 1n);
  assert.equal(toUnits('500'), 5_000_000_000n);
  assert.equal(toUnits('62.568'), 625_680_000n);
});

test('toUnits rejects bad input', () => {
  for (const bad of ['-1', '1.00000001', 'abc', '1e3', '']) assert.throws(() => toUnits(bad), undefined, bad);
});

test('fromUnits formats with at least two decimals', () => {
  assert.equal(fromUnits(632_000_000n), '63.20');
  assert.equal(fromUnits(625_680_000n), '62.568');
  assert.equal(fromUnits(0n), '0.00');
  assert.equal(fromUnits(-200_000_000n), '-20.00');
  assert.equal(xlm(115_947n), '0.0115947 XLM');
});

test('round trip', () => {
  for (const s of ['0.01', '1.00', '445.80', '0.632', '1234567.1234567']) assert.equal(fromUnits(toUnits(s)), s);
});

test('links and table', () => {
  assert.match(txLink('ab'), /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/ab$/);
  const t = table(['a', 'bb'], [['1', '2']]);
  assert.ok(t.includes('a') && t.includes('bb') && t.includes('1'));
});
