import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadVerifiedWasm, sha256Hex, codeKey } from './deploy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WASM = join(ROOT, 'wasm/hold_capture.wasm');
const SUMS = join(ROOT, 'wasm/SHA256SUMS');

test('committed WASM matches wasm/SHA256SUMS', () => {
  const { wasm, hash } = loadVerifiedWasm(WASM, SUMS);
  assert.equal(hash, sha256Hex(wasm));
  assert.equal(readFileSync(SUMS, 'utf8').split(/\s+/)[0], hash);
  assert.equal(wasm.subarray(0, 4).toString('hex'), '0061736d');
});

test('a tampered WASM is refused', () => {
  const d = mkdtempSync(join(tmpdir(), 'hc-'));
  const bad = Buffer.from(readFileSync(WASM));
  bad[bad.length - 1] ^= 1;
  writeFileSync(join(d, 'hold_capture.wasm'), bad);
  assert.throws(() => loadVerifiedWasm(join(d, 'hold_capture.wasm'), SUMS));
});

test('code ledger key is built from the hash', () => {
  const { hash } = loadVerifiedWasm(WASM, SUMS);
  const k = codeKey(hash);
  assert.ok(k.toXDR('base64').length > 40);
});
