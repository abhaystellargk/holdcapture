#!/usr/bin/env node
// HoldCapture one-command demo. Needs only Node >= 22.12 and internet access to Stellar testnet.
//   node demo.mjs            full testnet demo (about 3-4 minutes)
//   node demo.mjs --fast     shorter Scene C countdown (20 s)
//   node demo.mjs --offline        (or DEMO_OFFLINE=1) no network: Node tests (+ Rust tests if cargo is installed)
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 12)) {
  console.error('HoldCapture demo needs Node >= 22.12 (found ' + process.version + ').');
  process.exit(2);
}
try {
  await import('@stellar/stellar-sdk');
} catch {
  console.error('Dependencies missing: run "npm ci" first.');
  process.exit(2);
}
const { main } = await import('./client/demo.mjs');
main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error('\nDEMO ERROR (setup or network, not an assertion): ' + (err && err.stack ? err.stack : err));
    process.exit(2);
  },
);
