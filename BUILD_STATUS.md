# Build status (stage 3 done; last updated 17 Dec 2026 00:33 MUT)

## Done
- **Contract:** the full SPEC §5 contract. WASM 14,432 B, sha256 7dbd2d5eab87f0286f3cba96fd855cd9ee9887a358725d6d4f982ff448b04624 (unchanged in stage 3).
- **QA on that code:** fmt and clippy clean; 67/67 Rust tests; 98.71% lib.rs line coverage; Scout 0/0/0.
  - The qa-long v3 run recorded its exit codes: fuzz 21,149 runs in 601 s, exit 0, 0 crashes; mutants 27 caught, 7 unviable, 0 missed, exit 0.
- **Deploy (stage 3, item 1):** handles a live, archived (RestoreFootprint) or missing code entry, and has a rent spending cap (`DEMO_MAX_DEPLOY_XLM`, default 100). The deploy cost is printed.
- **x402 (item 2):** draft Stellar binding of the auth-capture scheme (docs/x402-auth-capture-stellar.md), a local facilitator, a metered API and an agent. Scene E covers the flow plus 5 negative tests.
- **Explorer (item 3):** web/ in Vite and plain TS, read-only. It has demo mode with throwaway keys, optional Freighter (untested), a CSP, and no trackers.
- **E2E (item 4):** 7/7 Playwright tests, twice, including axe WCAG 2.1 AA and live demo mode. Accessibility checklist in docs/evidence/a11y.md.
- **README (item 5):** full SPEC §11/§17 README with sources (docs/evidence/prior-art-check.md).
- **CI (item 6):** .github/workflows/ci.yml is configured but has **never run**.
- **Finish-up (item 7):**
  - `npm run check` passes.
  - The demo passed 4 more times with Scene E: runs 9–10 local and 11–12 from a clean clone with only node, npm and git on PATH.
  - Offline: 32/32. Node tests: 32.
- **Archived-restore probe:** uploaded without extension; it archives around **23 Dec 2026 23:36 MUT** (ledger 6,406,191).

## After the stage-4 review (17 Dec, about 00:08–00:33 MUT)
- Review fixes committed: f7e5b7a (Rust 1.100.1 pinned, CI fetch-depth 0) and 85a226c (exact reuse disclosure, timeline, evidence links, nits).
- qa-long v4 on the clean tree at f7e5b7a: fuzz 18,587 runs in 601 s, exit 0, 0 crashes; mutants 27 caught, 7 unviable, 0 missed, exit 0.
- `npm run check` exit 0 (check-v4.txt); demo run 13 exit 0, PASS (demo-run-13.txt).

## Next steps
1. **On or after 24 Dec 2026, 00:30 MUT:**
   - Run `node scripts/archive-restore-check.mjs | tee docs/evidence/archive-restore-result.txt`.
   - Fill VERIFICATION row D5 and commit the result files.
2. Abhay runs docs/freighter-manual-test.md (VERIFICATION #17).
3. Push to GitHub (when Abhay decides). After that, CI #19 and a reproducible release #20.
4. Independent review on a different machine, plus Windows or macOS (#21). Also a screen-reader pass and Firefox/Safari.
5. The 1,800 s fuzz run (Day 12 plan).

## Open points
- The first deploy of a new WASM hash costs about 20 test XLM (code-entry rent). The deploy top-up grows by about 0.64 XLM per day without a deploy, up to about 20 XLM.
- If RPC stops returning an archived code entry after eviction, the deploy takes the "missing" path and re-uploads. Whether that restores the entry automatically will be seen in the D5 check.
- The generated bindings pin stellar-sdk ^16, while the demo uses 17.5.0. The CLI bindings command is deprecated.
- The x402 draft follows the auth-capture v1.0 fee style. It has not been checked against upstream v1.1 (PR 3197).
