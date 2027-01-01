# Build log, 16 to 24 Dec 2026 (historical: for the current state see README and docs/VERIFICATION.md)

## Done
- **Contract:** the full SPEC §5 contract. WASM 14,432 B, sha256 7dbd2d5eab87f0286f3cba96fd855cd9ee9887a358725d6d4f982ff448b04624 (unchanged in stage 3).
- **QA on that code:** fmt and clippy clean; 67/67 Rust tests; 98.71% lib.rs line coverage; Scout 0/0/0.
  - The qa-long v3 run recorded its exit codes: fuzz 21,149 runs in 601 s, exit 0, 0 crashes; mutants 27 caught, 7 unviable, 0 missed, exit 0.
- **Deploy (stage 3, item 1):** handles a live, archived (RestoreFootprint) or missing code entry, and has a rent spending cap (`DEMO_MAX_DEPLOY_XLM`, default 100). The deploy cost is printed.
- **x402 (item 2):** draft Stellar binding of the auth-capture scheme (docs/x402-auth-capture-stellar.md), a local facilitator, a metered API and an agent. Scene E covers the flow plus 5 negative tests.
- **Explorer (item 3):** web/ in Vite and plain TS, read-only. It has demo mode with throwaway keys, optional Freighter (untested), a CSP, and no trackers.
- **E2E (item 4):** 7/7 Playwright tests, twice, including axe WCAG 2.1 AA and live demo mode. Accessibility checklist in docs/evidence/a11y.md.
- **README (item 5):** full SPEC §11/§17 README with sources (docs/evidence/prior-art-check.md).
- **CI (item 6):** .github/workflows/ci.yml was configured; first run on 23 Dec (see below).
- **Finish-up (item 7):**
  - `npm run check` passes.
  - The demo passed 4 more times with Scene E: runs 9–10 local and 11–12 from a clean clone with only node, npm and git on PATH.
  - Offline: 32/32. Node tests: 32.
- **Archived-restore probe:** uploaded without extension; it archives around **23 Dec 2026 23:36 MUT** (ledger 6,406,191).

## After the stage-4 review (17 Dec, about 00:08–00:33 MUT)
- Review fixes committed: f7e5b7a (Rust 1.100.1 pinned, CI fetch-depth 0) and 85a226c (exact reuse disclosure, timeline, evidence links, nits).
- qa-long v4 on the clean tree at f7e5b7a: fuzz 18,587 runs in 601 s, exit 0, 0 crashes; mutants 27 caught, 7 unviable, 0 missed, exit 0.
- `npm run check` exit 0 (check-v4.txt); demo run 13 exit 0, PASS (demo-run-13.txt).

## 18–19 Dec 2026 updates
- **1,800 s fuzz run (18 Dec, commit `68a9931`):** 47,668 runs in 1,801 s on `707f904`, exit 0, 0 crash artifacts (`docs/evidence/fuzz-1800s.txt`).
- **x402 & testnet USDC upgrade (19 Dec, commits `31f095a`, `6ff7076`):**
  - Fixed `paymentFlow` to `"escrow"` (v1.1 alignment) in `x402/meter-api.mjs` and `x402/facilitator.mjs`.
  - Added standalone runnable HTTP servers (`npm run facilitator`, `npm run meter-api`) and verified them live on Stellar testnet (`docs/evidence/x402-standalone-testnet.txt`).
  - Added official Stellar testnet USDC support (`--token usdc` / `--check-token`), verified on-chain against `CBIELTK6…XQDAMA` (`docs/evidence/testnet-usdc-check.txt`).
  - Updated README and prior-art docs: cited upstream `x402-foundation/x402` issue #4122 and open PR #4124, Rail402 `upto`, comparison table, "Verify on testnet" section (run 14), and Varial (formerly Freighter) naming.
  - Contract source (`contracts/hold_capture/src`) and judged WASM (`7dbd2d5e…4624`) were not touched.
- **Full verification (19 Dec):** `npm run check` exit 0 (67 Rust + 36 Node tests + secret scan across 31 commits, `check-v5.txt`), demo run 14 PASS (`demo-run-14.txt`), Playwright e2e 7/7 PASS (`e2e-run-3.txt`), clean-clone judge run PASS (`independent-run-v4.md`, `offline-v4.txt`, `demo-run-15-cleanclone.txt`).

## Review v4 fixes (19 Dec 2026, about 08:17–08:37 MUT)
- **S1 (standalone paid flow failed with HTTP 500, capture `BadDeadlines (13)`):** the cause was not deadlines. With `PAY_TO`/`FEE_RECEIVER` unset, `x402/meter-api-server.mjs` used a random address that has no trustline. Capture failed with the token contract's `TrustlineMissingError` (code 13), and the client reported it as `BadDeadlines (13)`.
- **S2 (default meter API unusable):** by default (or `TOKEN_ID=tusdc`) the meter API now creates a fresh TUSDC test asset and funds `PAY_TO` and `FEE_RECEIVER` with trustlines; `POST /demo/fund` mints 10 TUSDC to a payer that already has that trustline. `TOKEN_ID=usdc` or `C...` requires existing `PAY_TO` and `FEE_RECEIVER` that can receive the token. Invalid `TOKEN_ID` values are rejected (`tusdc` is no longer mapped to USDC).
- **Reproducible check:** `npm run x402:check` starts both standalone servers with default settings and runs 3 paid requests (hold, capture, void), replay rejection and balance checks. Live testnet result: 3/3 HTTP 200, replay HTTP 402, balances exact, PASS (`docs/evidence/x402-standalone-testnet.txt`, VERIFICATION D10).
- **S3:** removed the unevidenced WalletConnect / Stellar Wallets Kit wallet claims from the README.
- **S4:** README comparison table now says "extensive QA" instead of "audited-style QA".
- **Nits:** README demo run count corrected to 15 (runs 1–15, including `demo-run-15-cleanclone.txt`); the facilitator now requires `paymentFlow: "escrow"` strictly, including when it is omitted (unit test added); PR #4124 comparison-table cells re-checked against the draft spec.
- **Checks:** `npm run check` exit 0 (67 Rust + 36 Node tests, secret scan clean); Playwright e2e 7/7. Contract source and judged WASM (`7dbd2d5e…4624`) unchanged since `c2cdeb9`.

## 23 Dec 2026 updates
- Pushed to GitHub. CI failed twice in the Rust job while building stellar-cli (missing dbus-1, then libudev). The web and node jobs passed. `libudev-dev` added; the third run (`39d037d`) **passed**, with an identical WASM rebuild.
- x402: the facilitator now requires the full hold and the issued pre-approval deadline; the meter API returns a result only after capture; `FACILITATOR_TOKEN` protects `/capture` and `/void` (VERIFICATION D11).
- `npm run demo:offline` now works on Windows (`node demo.mjs --offline`); 43/43 Node tests on Windows 11.
- Contract source and judged WASM unchanged.

## 24 Dec 2026 audit
- No contract problem found; contract source and judged WASM unchanged.
- x402: operator transactions are queued (4 agents paying at once: 1/4 before, 4/4 after); agent spending limits; body limit; void attempt when an outcome is unknown.
- Explorer: refresh no longer empties the list on slow connections; readable wallet errors; wallet network check; tested in Chromium, Firefox and WebKit.
- Client: retries reads and resends when the network is busy. `axios` and `semver` pinned to patched versions.
- Live page: https://abhaystellargk.github.io/holdcapture/ (one-click testnet payment; pages.yml publishes it from `main`). Capture and void also work through `POST /settle`.
- Developer kit: `sdk/` (`hold-capture`, `hold-capture/paid-api`), examples and docs/QUICKSTART.md. The live page has three scenarios and a bill slider.
- Known limits (later on 24 Dec): several payments at a time, x402 PR #4124 format, 320 px layout, NVDA, clean Windows machine, dependency audit workflow (VERIFICATION D18–D21).

## Next steps
1. Done 24 Dec: archived-restore on testnet (VERIFICATION D5, checked on-chain).
2. Done 29 Dec: real Varial (formerly Freighter) wallet test, 8/8 (VERIFICATION #17).
3. Done 24 Dec: reproducible releases `v0.1.0` and `v0.2.0` (VERIFICATION #20).
4. Done 25 Dec: macOS clean clone and Safari (VERIFICATION D21). Open: VoiceOver (`gh workflow run platforms.yml -f job=screen-reader`).

## Open points
- The first deploy of a new WASM hash costs about 20 test XLM (code-entry rent). The deploy top-up grows by about 0.64 XLM per day without a deploy, up to about 20 XLM.
- If RPC stops returning an archived code entry after eviction, the deploy takes the "missing" path and re-uploads. The D5 restore used RestoreFootprint, so the re-upload case is still untested against a real archived entry.
- The generated bindings pin stellar-sdk ^16, while the demo uses 17.5.0. The CLI bindings command is deprecated.
- The x402 draft uses `paymentFlow: "escrow"`, v1.0-style `fee_bps`, and `POST /capture` + `POST /void` extension endpoints; differences from upstream v1.1 and open Stellar PR #4124 are documented in `docs/x402-auth-capture-stellar.md`.
