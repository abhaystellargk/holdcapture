# Running HoldCapture: demo, x402 servers, explorer, fees and checks

The short version is in the [README](../README.md#how-to-run). Stellar **testnet only**.

## The demo in detail
`npm ci`, then `node demo.mjs` (or `./demo.sh`).
The run goes through these stages:
1. Setup: 5 Friendbot accounts, a test dollar "TUSDC", and the deploy.
2. Scene A, hotel hold: authorize 100, capture 63.20 at a 1% fee, void the rest, plus a one-shot charge.
3. Scene B, refund.
4. Scene C, abandoned hold: a countdown, a late capture that fails, then the payer reclaims.
5. Scene D, attacks: each one must fail with its named error.
6. Scene E, x402: an AI agent pays a metered API with a 0.50 hold, the API captures 0.137 and voids the rest, plus negative tests.

Every transaction prints a stellar.expert link. The run ends with:
- an expected-vs-actual balance table;
- the attack table;
- the fees per operation and the one-off deploy cost;
- `RESULT: PASS`.

It takes 3 to 4 minutes. 17 passing runs on testnet are logged (runs 1–8 scenes A–D; runs 9–17 scenes A–E, 15 to 17 from a clean clone).
Logs: [docs/evidence/demo-run-*.txt](evidence/).

Exit code: **0** all checks passed; **1** a balance, attack or fee-bar check failed; **2** a setup or network problem,
including the deploy spending cap below.

Options:
- `node demo.mjs --fast` uses a 20-second countdown in scene C. `--no-agent` skips Scene E.
- `node demo.mjs --offline` (or `DEMO_OFFLINE=1 node demo.mjs`) runs without network: the Node tests, plus the Rust tests if `cargo` is installed (run `cargo fetch` once first).
- **Official Stellar testnet USDC option:**
  - Zero-setup SEP-41 verification of Stellar's official testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`):
    `node demo.mjs --token usdc --check-token` (evidence: [docs/evidence/testnet-usdc-check.txt](evidence/testnet-usdc-check.txt)).
  - Full demo with a pre-funded testnet USDC account (funded via https://faucet.circle.com/):
    `PAYER_SECRET=S... node demo.mjs --token usdc` (or set `HOLD_CAPTURE_TOKEN=usdc` / any `C...` SEP-41 contract ID).
- `DEMO_MAX_DEPLOY_XLM` (default 100) caps what the deploy may spend on rent. If a step's simulated cost would go over the cap,
  the demo stops before sending it ([docs/evidence/deploy-paths.txt](evidence/deploy-paths.txt)).
- Other endpoints: `RPC_URL`, `HORIZON_URL`, `FRIENDBOT_URL` (the defaults are the public testnet ones).

The demo uses the committed `wasm/hold_capture.wasm` and refuses to run if its sha256 differs from `wasm/SHA256SUMS`
(VERIFICATION #25). Keys exist only in memory for the length of the run. Public ids and tx hashes of the last run are saved to
`deployments/latest.json`.

## Standalone x402 HTTP servers
The x402 facilitator and metered API run as standalone HTTP servers on Stellar testnet (live evidence: [docs/evidence/x402-standalone-testnet.txt](evidence/x402-standalone-testnet.txt)):

```bash
# Terminal 1: start the facilitator (bootstraps an ephemeral testnet operator + deploys verified WASM if env vars are omitted)
npm run facilitator

# Terminal 2: start the metered API (auto-discovers contractId & operator from GET /supported; by default creates a fresh TUSDC test asset and funded PAY_TO + FEE_RECEIVER)
FACILITATOR_URL=http://127.0.0.1:4021 npm run meter-api
```

Quick `curl` walkthrough:
```bash
curl -s http://127.0.0.1:4021/health
curl -s http://127.0.0.1:4021/supported
curl -i "http://127.0.0.1:4022/job?units=10"        # HTTP 402 + PAYMENT-REQUIRED (paymentFlow: "escrow")
curl -i "http://127.0.0.1:4022/job?units=50"        # HTTP 400 (cost exceeds maxHold before any hold)
```

Paid flow end to end with one command (starts both standalone servers itself with their default settings, creates a demo payer, then runs 3 consecutive paid requests, each hold -> capture -> void with HTTP 200, checks replay rejection and exact final balances):
```bash
npm run x402:check
```

Token modes for `npm run meter-api`:
- **Default (`TOKEN_ID` unset or `TOKEN_ID=tusdc`): demo mode.** It creates a fresh TUSDC test asset, funds a fresh `PAY_TO` and `FEE_RECEIVER` with Friendbot and gives both a TUSDC trustline, so paid requests work out of the box. `POST /demo/fund {"account":"G..."}` mints 10 TUSDC to an existing account that already has a trustline for that TUSDC (the payer signs its own `ChangeTrust`).
- **`TOKEN_ID=usdc` (official Stellar testnet USDC SAC) or `TOKEN_ID=C...`:** `PAY_TO` and `FEE_RECEIVER` are required. Both must be existing testnet accounts, and for a Stellar Asset Contract they must hold an authorized trustline for that asset. The server refuses to start otherwise, because capture would fail when paying the receiver.
- Any other `TOKEN_ID` value is rejected.
Use `node x402/facilitator-server.mjs --help` and `node x402/meter-api-server.mjs --help` for all environment variables (`OPERATOR_SECRET`, `CONTRACT_ID`, `TOKEN_ID`, `PAY_TO`, `FEE_RECEIVER`, `PRICE_PER_UNIT`, `MAX_HOLD`, `FACILITATOR_TOKEN`).

`FACILITATOR_TOKEN` protects the facilitator's `/capture` and `/void` (set the same value for both servers). It is optional on the default loopback address and required for any other `HOST`. The meter API returns a job result only after the capture succeeds.

Agents that pay at the same moment are served in parallel: the facilitator sends from several accounts (`FACILITATOR_LANES`, default 4), while the operator still signs every action and the steps of one payment stay in order.
`npm run x402:parallel` has 4 agents pay at once: 26 s in total with 4 sending accounts, 69 s with one ([docs/evidence/limits-24dec.txt](evidence/limits-24dec.txt)).

The facilitator, the meter API (demo mode) and the agent also speak the format of the other Stellar proposal, [x402 PR #4124](https://github.com/x402-foundation/x402/pull/4124), through that proposal's own testnet contract: `npm run x402:pr4124`.
The agent signs only within its own limits (`{ asset, maxAmount, maxLockSeconds, budget }`), whatever the 402 answer asks for. `budget` (optional) is a total across payments kept by the agent itself, not by the contract.

## Live page and explorer
Published at https://abhaystellargk.github.io/holdcapture/ (built from `main` by [pages.yml](../.github/workflows/pages.yml)). To run it locally:
```
npm run web:build && (cd web && npm run preview)     # http://localhost:4173
```
The explorer is a read-only page in Vite and plain TypeScript. It reads contract events and `get_state` from testnet and shows scenes A–E
of the last demo run as soon as it opens, or of any contract ID you enter, 10 payments at a time with your own first. Demo mode places a 5.00 hold with throwaway keys created in the tab, and
the visitor picks the ending: a final bill, a hotel that disappears (the guest reclaims alone), or four cheating attempts that must fail.
The fourth story, an AI agent that pays by use, holds 0.50 and runs the agent, metered API and facilitator from `x402/` in the tab; only their HTTP transport is replaced by in-memory calls (`web/src/tab-http.ts`).
Paying with **Varial (formerly Freighter)** is optional (`@stellar/freighter-api` continues to work unchanged).
The page has a content security policy that allows only this origin and the Stellar testnet endpoints. It uses no cookies, no storage, no trackers and no analytics.
Evidence:
- [docs/evidence/web-build.txt](evidence/web-build.txt);
- Playwright: [docs/evidence/e2e-run-1.txt](evidence/e2e-run-1.txt), [e2e-run-3.txt](evidence/e2e-run-3.txt), 7/7, including axe WCAG 2.1 AA and the allowed-hosts check;
- 24 Dec: 31 passed and 2 skipped in Chromium, Firefox and WebKit, including the wallet path with a stand-in wallet ([docs/evidence/audit-24dec.txt](evidence/audit-24dec.txt));
- 26 Dec: every check rerun, and a slow start on the live page fixed ([docs/evidence/recheck-26dec.txt](evidence/recheck-26dec.txt));
- 26 Dec: redesign and AI agent story, 23 tests per browser ([docs/evidence/live-page-26dec.txt](evidence/live-page-26dec.txt));
- 30 Dec: retries on a busy network and the result brought into view, 25 tests per browser ([docs/evidence/busy-network-30dec.txt](evidence/busy-network-30dec.txt));
- 1 Jan: the agent's over-limit tries, 73 passed and 2 skipped over the three browsers ([docs/evidence/agent-limits-01jan.txt](evidence/agent-limits-01jan.txt));
- [docs/evidence/a11y.md](evidence/a11y.md).

## Fees
The operator pays every fee and the payer pays none: the demo checks that the payer's XLM balance is unchanged.
A Soroban fee is execution plus **storage rent**.
- **Execution:** about 0.0011–0.0023 XLM per operation (charge is the highest, 0.00224). The demo fails if it goes over 0.01 XLM (authorize) or 0.005 XLM (any other operation).
- **Rent:** set by the network. Each new ledger entry prepays at least 7 days, and a hold is kept until its refund deadline plus one day.
  - An authorize with a 30-day refund window costs about 0.06–0.17 XLM in total; a short one about 0.015–0.02 XLM.
  - Captures, voids, refunds and reclaims create no new entry and cost about 0.0011–0.0017 XLM.
- **Deploy:** this step pays, once, the rent that keeps the contract code and instance alive for 31 days, and the demo shows it separately.
  - About 0.027–0.031 XLM when runs follow each other.
  - About 0.64 XLM more for each day since the last deploy.
  - About 20 XLM the first time a new WASM is deployed.

Measured numbers are in [docs/evidence/fees.md](evidence/fees.md) and [fee-investigation.md](evidence/fee-investigation.md).

## Optional checks (need Rust)
CI ([.github/workflows/ci.yml](../.github/workflows/ci.yml)) passed on GitHub on 1 Jan 2027 at commit `6e87b15` ([run](https://github.com/abhaystellargk/holdcapture/actions/runs/53099030265)): format,
clippy, 67 Rust tests, 64 Node tests, secret scan, offline demo, web build, and a WASM rebuild identical to `wasm/SHA256SUMS`.
The [v0.2.0 release](https://github.com/abhaystellargk/holdcapture/releases/tag/v0.2.0) carries a WASM rebuilt from its tag with the same hash.

```
npm run check            # cargo fmt --check, clippy (pedantic, -D warnings), cargo test, Node tests, secret scan
npm run wasm-check       # rebuild with stellar CLI 30.0.1 and compare with wasm/SHA256SUMS
npm run qa-long -- v4    # 600 s fuzz + cargo-mutants, exit codes recorded in docs/evidence/
npm run web:e2e          # Playwright against the built explorer (needs Playwright's Chromium and a finished demo run)
npm run web:e2e:all      # the same in Chromium, Firefox and WebKit
node scripts/eurc-payment.mjs   # one hold in testnet EURC; the first run prints the address to fund at faucet.circle.com
```
Toolchain used: Rust 1.100.1 (pinned by rust-toolchain.toml), target wasm32v1-none, stellar CLI 30.0.1, Node 24.
