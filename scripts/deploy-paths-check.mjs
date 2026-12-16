#!/usr/bin/env node
// QA: drive the deploy paths on testnet with a throwaway WASM variant (the committed WASM plus a random custom
// section, so its hash is new and its code entry is missing). Checks, in order:
//   1. spending cap: a 1 XLM cap stops the upload before anything is sent;
//   2. missing  -> upload, create, extend (real);
//   3. live     -> create, extend (real, same variant);
//   4. "archived" forced on the live entry -> RestoreFootprint, create, extend. On a live entry RestoreFootprint is a
//      no-op, so this proves the transaction is built and accepted, NOT that an archived entry is restored.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { Chain, TESTNET } from '../client/chain.mjs';
import { deployContract, SpendCap, SpendCapError, sha256Hex } from '../client/deploy.mjs';

const base = readFileSync(new URL('../wasm/hold_capture.wasm', import.meta.url));
const name = Buffer.from('qa-variant');
const payload = randomBytes(16);
const body = Buffer.concat([Buffer.from([name.length]), name, payload]);
const wasm = Buffer.concat([base, Buffer.from([0, body.length]), body]); // custom section id 0, size < 128
const chain = new Chain(TESTNET);
const kp = Keypair.random();
const x = (s) => (Number(s) / 1e7).toFixed(7) + ' XLM';
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
console.log('variant wasm sha256 ' + sha256Hex(wasm) + ' (' + wasm.length + ' bytes); deployer ' + kp.publicKey());
await chain.friendbot(kp.publicKey());
const log = (m) => console.log('   ' + m);
const show = (r) => { for (const t of r.txs) console.log('   ' + t.label + ' fee ' + x(t.fee) + ' simulated ' + x(t.estimate) + ' tx ' + t.hash); console.log('   total ' + x(r.spent)); };

try {
  await deployContract(chain, kp, wasm, { cap: new SpendCap(10_000_000n), log });
  ok(false, '1 XLM cap should have stopped the deploy');
} catch (e) {
  ok(e instanceof SpendCapError, '1. cap 1 XLM stopped before sending: ' + String(e.message).slice(0, 110) + '…');
}
const after = await chain.codeEntry(sha256Hex(wasm));
ok(after.entry === null, '1. nothing was uploaded (code entry still missing)');

const r2 = await deployContract(chain, kp, wasm, { log });
ok(r2.codeState === 'missing' && r2.txs.map((t) => t.label.split(' ')[0]).join(',') === 'upload,create,extend', '2. missing -> upload, create, extend; contract ' + r2.contractId);
show(r2);
const r3 = await deployContract(chain, kp, wasm, { log });
ok(r3.codeState === 'live' && r3.txs.length === 2, '3. live -> create, extend; contract ' + r3.contractId);
show(r3);
const r4 = await deployContract(chain, kp, wasm, { log, forceState: 'archived' });
ok(r4.txs[0].label.startsWith('restore') && r4.txs.length === 3, '4. forced archived -> restore (no-op on a live entry), create, extend; contract ' + r4.contractId);
show(r4);
console.log(bad ? 'DEPLOY PATHS: FAIL' : 'DEPLOY PATHS: PASS (archived restoration itself not exercised: no archived entry available)');
process.exit(bad ? 1 : 0);
