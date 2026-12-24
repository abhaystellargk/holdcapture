# Archived-restore test: setup (16 Dec 2026)

Why: until now the deploy's **archived** path (RestoreFootprint on an expired code entry) has only been run as a forced
no-op on a live entry, plus unit tests (deploy-paths.txt, client/deploy-plan.test.mjs). This sets up a real archived entry.

What was done (23:36 MUT, UTC+4), by `node scripts/archive-restore-setup.mjs` (machine record: archive-restore-setup.json):
- Probe WASM: `scripts/archive-probe/archive-probe.wasm`, 14,518 bytes. It is the committed `wasm/hold_capture.wasm` with one extra
  custom section named `archive-probe`, holding the text "HoldCapture archive-restore probe, uploaded 2026-12-16, never extended". Custom sections hold no code,
  so the hash changes but the behaviour does not.
- Probe sha256: `a5b7d47776d08b7f10a0f1f667e52be386a76df0508b62334259a7000f2242f9`
- The judged WASM is unchanged: `wasm/hold_capture.wasm` sha256 `7dbd2d5e…4624`, which still matches `wasm/SHA256SUMS`.
- Upload tx (testnet): [5164673e…4845](https://stellar.expert/explorer/testnet/tx/5164673e1da5e79d85fb7fc701e297f1d3b5d261571e08e94c8a62bac2e74845),
  fee 4.5823400 XLM (rent 4.5778933). The uploader is a throwaway Friendbot account whose key was discarded.
- **Not extended.** Uploaded at ledger 6,285,231. The entry is live until ledger **6,406,190**, the network minimum persistent TTL.
- It becomes archived at ledger **6,406,191**.
- Estimated time: **23 Dec 2026, about 23:36 MUT (UTC+4)**. That assumes 5.0 s per ledger, the average over the RPC's 7-day window.
  Ledgers cannot close faster than the 5 s target, so this is the earliest likely time. Slower closes make it later.
  Run the check from **24 Dec 2026, 00:30 MUT** on.
- When it was set up (23:37 MUT), `node scripts/archive-restore-check.mjs` said "NOT ARCHIVED YET" and exited 3 with nothing sent.

How to run the check later:
```
node scripts/archive-restore-check.mjs | tee docs/evidence/archive-restore-result.txt   # writes archive-restore-result.json
```
Exit codes:
- 0 PASS;
- 1 FAIL;
- 2 setup or network error;
- 3 not archived yet (nothing sent).

The check confirms the entry is archived (or no longer in live state), then runs the normal `deployContract` with no forced state.
It then checks that the code entry is live again and that the new contract instance exists.

Two possible outcomes, both recorded in the result's `note` field:
- RPC returns the archived entry, so the deploy goes restore → create → extend. This is the RestoreFootprint path under test.
- RPC no longer returns it (evicted to the hot archive), so the deploy goes upload → create → extend. The network then restores it on upload.
  In that case the RestoreFootprint branch is **still** not exercised against a real archived entry.

Status: restored on testnet on 24 Dec 2026, 01:09 MUT; see archive-restore-onchain.json and VERIFICATION row D5.
