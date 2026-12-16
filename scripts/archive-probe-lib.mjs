// Shared by archive-restore-setup.mjs and archive-restore-check.mjs.
// The probe WASM is the committed hold_capture.wasm plus one custom section ("archive-probe" + a fixed text marker).
// Custom sections carry no code, so behaviour is identical, but the sha256 (and so the code-entry key) differs.
// The judged wasm/hold_capture.wasm and wasm/SHA256SUMS are not touched.
import { readFileSync, existsSync } from 'node:fs';
import { sha256Hex } from '../client/deploy.mjs';

export const PROBE_PATH = new URL('./archive-probe/archive-probe.wasm', import.meta.url);
export const SETUP_JSON = new URL('../docs/evidence/archive-restore-setup.json', import.meta.url);
export const MARKER = 'HoldCapture archive-restore probe, uploaded 2026-12-16, never extended';

export function buildProbe() {
  const base = readFileSync(new URL('../wasm/hold_capture.wasm', import.meta.url));
  const name = Buffer.from('archive-probe');
  const body = Buffer.concat([Buffer.from([name.length]), name, Buffer.from(MARKER)]);
  if (body.length >= 128) throw new Error('marker too long for a 1-byte LEB128 size');
  return Buffer.concat([base, Buffer.from([0, body.length]), body]);
}

export function loadProbe() {
  if (!existsSync(PROBE_PATH)) throw new Error('missing ' + PROBE_PATH.pathname + ' (run scripts/archive-restore-setup.mjs first)');
  return readFileSync(PROBE_PATH);
}

/** Average ledger close time in seconds over the RPC retention window. */
export async function ledgerSeconds(server) {
  const h = await server.getHealth();
  const span = Number(h.latestLedgerCloseTime) - Number(h.oldestLedgerCloseTime);
  const n = Number(h.latestLedger) - Number(h.oldestLedger);
  return { secs: n > 0 ? span / n : 5, latest: Number(h.latestLedger), latestClose: Number(h.latestLedgerCloseTime) };
}

export const mut = (unixSecs) => new Date(unixSecs * 1000 + 4 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' MUT (UTC+4)';
export { sha256Hex };
