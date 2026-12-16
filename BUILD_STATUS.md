# Build status (stage 2 done, 16 Dec 2026 ~23:10 MUT)

## Done
- **Contract:** the full SPEC §5 contract. On 16 Dec the fee accumulator was folded into PaymentState (fee_num, fee_paid), so a capture creates no new ledger entry.
  The WASM is 14,432 B, sha256 7dbd2d5eab87f0286f3cba96fd855cd9ee9887a358725d6d4f982ff448b04624, and `npm run wasm-check` rebuilds it identically.
- **Stage-1 QA re-run on the merged code:**
  - fmt and pedantic clippy clean;
  - 67/67 tests (incl. r1–r9, A1–A8, T1–T2);
  - lib.rs line coverage 98.71%;
  - fuzz 26,438 runs in 600 s, 0 crashes;
  - mutants 27 caught, 7 unviable, 0 missed;
  - Scout 0/0/0 with 6 enhancements;
  - max charge 1,695,219 instructions.
- **Node client (`client/`):** the payer signs only its own auth entry; the operator submits and pays. It covers all ops and reports contract errors by code and name. 14 Node tests.
- **Deploy:** JS SDK only (upload, create, extend code + instance TTL to 31 days). The deploy cost is reported separately.
- **Demo:** `node demo.mjs` / `./demo.sh` / `DEMO_OFFLINE=1` / `--fast`. Scenes A–D are asserted with balances, 11 attacks are asserted as failing, there is an explorer link per tx, and execution-fee bars are pass/fail.
  8/8 testnet runs passed, 4 of them from clean clones with only node, npm and git on PATH. A run takes about 2 m 15 s.
- **Bindings:** generated and built (web/bindings).
- **Checks:** secret scan in `npm run check`. cargo audit findings are triaged as test-host only, and npm audit is clean.
- **Docs:** fees.md, fee-investigation.md (incl. the Day 1 14.6 XLM vs 0.67 XLM explanation), and the README "How to run".

## Next step (SPEC §15, Day 8 onward)
1. README criteria map, prior art and NOTICE polish (Day 8).
2. x402 binding doc + facilitator /verify, /supported (Day 9), then /settle, meter API, agent and Scene E (Day 10).
3. Read-only explorer (Day 11).
4. Day 12: independent QA on a different machine (and Windows if available), a 1,800 s fuzz run, three consecutive green runs, and a commit-date check.

## Open points
- The first deploy of a new WASM hash costs about 20 test XLM (code-entry rent). The deploy top-up grows by about 0.64 XLM per day without a deploy. Restoring an archived code entry (more than 31 days idle) is untested.
- The generated bindings pin stellar-sdk ^16, while the demo uses 17.5.0. The CLI bindings command is deprecated.
