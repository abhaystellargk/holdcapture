# HoldCapture

Card-style **holds** for stablecoins on Stellar (Soroban). A payer authorises up to X. The operator (merchant, hotel,
API provider or AI-agent server) then captures what was actually owed, in one or more partial captures, and voids the
rest back to the payer. Refunds are possible inside a window. If the operator disappears, the payer reclaims the hold
after a deadline. Held funds can only go to the payer, the receiver and the fee receiver that the payer signed for.

> **Status:** Stellar Hacks: Full Orbit entry. **Testnet only, unaudited.** Every claim below links to an evidence
> file in this repo; the full table is [docs/VERIFICATION.md](docs/VERIFICATION.md).

## Who it is for
- **Merchants with a final amount that isn't known up front:** hotels, car hire, fuel, and deliveries with substitutions.
  These businesses hold an amount on a card today; stablecoin transfers have no hold or partial capture.
- **API providers and AI agents** that bill by usage. Scene E is an HTTP 402 flow: the agent holds 0.50, the job costs 0.137,
  and the provider captures 0.137 and voids 0.363.
- **Wallets and payment processors** that want one payer signature that covers both the payment intent and the token pull.
  The operator submits every transaction and pays every fee.

## Architecture
```mermaid
flowchart LR
  subgraph Payer
    P["payer key or Freighter"]
  end
  subgraph Operator["Operator / merchant / API server"]
    C["client/ (Node): build, simulate, submit, pay fees"]
    F["x402/facilitator: /verify /settle /supported"]
    M["x402/meter-api: GET /job returns 402"]
  end
  subgraph Stellar["Stellar testnet (Soroban)"]
    H[("HoldCapture contract: authorize, charge, capture, void_hold, reclaim, refund, get_state")]
    T[("SEP-41 token, e.g. test USDC")]
  end
  W["web/ explorer (read-only) + demo mode"]
  P -- "signs ONE auth entry: authorize, then token.transfer" --> C
  P -- "PAYMENT-SIGNATURE header" --> M
  M --> F --> H
  C -- "operator is tx source and fee payer" --> H
  H -- transfer --> T
  W -- "getEvents, get_state (simulation)" --> H
```

- The payer signs only its own Soroban authorization entry. The tree of that entry is `authorize` → `token.transfer`.
  Evidence: [docs/evidence/day1-auth-gate.txt](docs/evidence/day1-auth-gate.txt) and the auth tests in VERIFICATION #4.
- The intent is **immutable**. The payment id is derived from the signed terms: payer, operator, receiver, token, amount, deadlines,
  fee bounds and salt. Each payment can be collected only once.

## How to run (one command)
You need **Node.js 22.12 or newer** and internet access to Stellar testnet. You don't need Rust, the stellar CLI, accounts or keys.
Every run creates new testnet accounts with Friendbot and deploys a new contract instance.

```
git clone <this repo> holdcapture && cd holdcapture
npm ci
node demo.mjs            # or ./demo.sh
```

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

The demo has passed on 8 earlier runs on testnet (runs 1–8, scenes A–D) and on the runs in VERIFICATION #12 that include Scene E.
Logs: [docs/evidence/demo-run-*.txt](docs/evidence/).

Exit code: **0** all checks passed; **1** a balance, attack or fee-bar check failed; **2** a setup or network problem,
including the deploy spending cap below.

Options:
- `node demo.mjs --fast` uses a 20-second countdown in scene C. `--no-agent` skips Scene E.
- `DEMO_OFFLINE=1 node demo.mjs` runs without network: the Node tests, plus the Rust tests if `cargo` is installed.
- `DEMO_MAX_DEPLOY_XLM` (default 100) caps what the deploy may spend on rent. If a step's simulated cost would go over the cap,
  the demo stops before sending it ([docs/evidence/deploy-paths.txt](docs/evidence/deploy-paths.txt)).
- Other endpoints: `RPC_URL`, `HORIZON_URL`, `FRIENDBOT_URL` (the defaults are the public testnet ones).

The demo uses the committed `wasm/hold_capture.wasm` and refuses to run if its sha256 differs from `wasm/SHA256SUMS`
(VERIFICATION #25). Keys exist only in memory for the length of the run. Public ids and tx hashes of the last run are saved to
`deployments/latest.json`.

### Explorer (optional)
```
npm run web:build && (cd web && npm run preview)     # http://localhost:4173
```
The explorer is a read-only page in Vite and plain TypeScript. It reads contract events and `get_state` from testnet and shows scenes A–E
of the last demo run after you click **Load latest demo run**, or of any contract ID you enter. Demo mode runs authorize 5 → capture 2 → void with throwaway keys
created in the tab; Freighter is optional. The page has a content security policy that allows only this origin and the Stellar testnet
endpoints. It uses no cookies, no storage, no trackers and no analytics.
Evidence:
- [docs/evidence/web-build.txt](docs/evidence/web-build.txt);
- Playwright: [docs/evidence/e2e-run-1.txt](docs/evidence/e2e-run-1.txt), 7/7, including axe WCAG 2.1 AA and the allowed-hosts check;
- [docs/evidence/a11y.md](docs/evidence/a11y.md).

## Judging criteria → evidence
| Criterion | What to look at | Evidence in this repo |
|---|---|---|
| Working product | `node demo.mjs` from a clean clone with only Node; balances asserted; exit codes; explorer links; offline mode; explorer | VERIFICATION #12, #21; docs/evidence/demo-run-*.txt, independent-run*.md; e2e-run-1.txt |
| Innovation | A Soroban auth-capture lifecycle where one payer signature covers both the intent and the token pull; a **draft Stellar binding** of the x402 `auth-capture` scheme. Upstream has only an EVM binding (Stellar file 404 on 16 Dec 2026). | docs/x402-auth-capture-stellar.md; Scene E in demo output; docs/evidence/prior-art-check.md, day1-auth-gate.txt |
| Market fit | The same pattern runs Shopify's USDC checkout on Base (Commerce Payments Protocol); card-style holds; agent metering | docs/evidence/prior-art-check.md (sources) |
| Code quality | Immutable intent, typed errors 1–21, 67 Rust tests + 32 Node tests, property tests, fuzzing, coverage, mutants, Scout, budget | VERIFICATION #1–11, #22–25; docs/evidence/test-v2.txt, proptest.txt, fuzz-v4.txt, coverage-v2.txt, mutants-v4.txt, scout-report-v2.md, budget-v2.txt; 32 Node tests: check-v3.txt, offline-v3.txt |

## Fees
The operator pays every fee and the payer pays none: the demo checks that the payer's XLM balance is unchanged.
A Soroban fee is execution plus **storage rent**.
- **Execution:** about 0.0011–0.0023 XLM per operation (charge is the highest, 0.00224). The demo fails if it goes over 0.01 XLM (authorize) or 0.005 XLM (any other operation).
- **Rent:** set by the network. Each new ledger entry prepays at least 7 days, and a hold is kept until its refund deadline plus one day.
  - An authorize with a 30-day refund window costs about 0.12 XLM in total; a short one about 0.015 XLM.
  - Captures, voids, refunds and reclaims create no new entry and cost about 0.0011–0.0017 XLM.
- **Deploy:** this step pays, once, the rent that keeps the contract code and instance alive for 31 days, and the demo shows it separately.
  - About 0.027 XLM when runs follow each other.
  - About 0.64 XLM more for each day since the last deploy.
  - About 20 XLM the first time a new WASM is deployed.

Measured numbers are in [docs/evidence/fees.md](docs/evidence/fees.md) and [fee-investigation.md](docs/evidence/fee-investigation.md).

## Security notes
Attacks that the demo runs on testnet. Each must fail with the named error, otherwise the run exits 1
(see the demo-run-*.txt logs and demo-scene-e-first.txt):

| Attack | Result |
|---|---|
| Operator captures to a different receiver than the payer signed | `NotFound (2)`: the id is bound to the signed terms |
| Capture 120 on a 100 hold | `ExceedsCapturable (9)` |
| Literal replay of the same signed authorization | host auth error (nonce already used) |
| Payer signs a new authorization for an already-collected payment | `AlreadyCollected (1)` |
| Hold that names the contract itself as receiver | `InvalidParty (21)` |
| Refund more than captured / more than is left refundable | `ExceedsRefundable (10)` |
| Payer reclaims before the deadline | `NotYetExpired (5)` |
| Operator captures after the deadline | `AuthorizationExpired (4)` |
| Fee of 5% when the payer allowed at most 1% | `FeeOutOfBounds (11)` |
| x402: PAYMENT-SIGNATURE tampered after signing (paymentInfo changed) | facilitator 402: the signed entry does not authorize exactly this call |
| x402: receiver swapped | 402: receiver differs from payTo |
| x402: replay of a settled PAYMENT-SIGNATURE | 402: `AlreadyCollected (1)` |
| x402: job priced above the maximum hold | 400 |
| x402: capture 0.60 on a 0.50 hold | `ExceedsCapturable (9)` |

More checks:
- **Conservation invariants:** for each token, the contract's balance always equals the sum of what is still capturable (I1), and no payment goes above its signed maximum (I2).
  These are checked by property tests and fuzzing (VERIFICATION #5, #6).
- **Mutation testing:** 0 missed mutants (#8).
- **Scout static analysis:** 0 critical, 0 medium and 0 minor findings, plus 6 `enhancement` notes that were triaged as false positives (#9, docs/evidence/scout-report-v2.md).
- **Secret scan:** 0 hits across all commits (#22). No keys are committed: testnet keys are generated per run.

## Prior art (no claim of being first)
- **EVM:**
  - Base [Commerce Payments Protocol / AuthCaptureEscrow](https://github.com/base/commerce-payments), which
    [powers Shopify's USDC checkout](https://www.base.org/blog/commerce-payments-protocol). HoldCapture's operation names follow it.
  - Circle [Refund Protocol](https://github.com/circlefin/refund-protocol).
- **x402:**
  - The upstream [`auth-capture` scheme](https://github.com/x402-foundation/x402/tree/main/specs/schemes/auth-capture) has an EVM binding only.
  - Stellar is supported upstream through the [`exact` scheme](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_stellar.md),
    which moves a fixed amount with no hold, void or refund. Our Stellar auth-capture binding is an **unofficial draft**.
- **Stellar:**
  - [Trustless Work](https://docs.trustlesswork.com/trustless-work) offers milestone and dispute escrows.
  - Pre-window research also found release-or-refund escrows such as LumoraPay, Timi16/Hodl, SafeTrust, SecureFlow and FacilPay;
    FluxaPay (partial refunds); and FranklinIV94 reserve_credit/capture.
  - As far as our searches show, none of them combines a payer-signed immutable intent with partial capture, void, a refund window,
    payer reclaim, fee bounds and an x402 binding. That is a search result, not a proof.

Sources and the date checked: [docs/evidence/prior-art-check.md](docs/evidence/prior-art-check.md).

## Limitations
- Testnet only and unaudited. Stellar merchant demand is unproven; the market evidence above is from EVM.
- The x402 modules (`x402/`) are libraries with no standalone server or CLI. They are started and exercised only inside demo Scene E (`node demo.mjs`).
- The x402 binding is an unofficial draft. It follows the v1.0 fee style and has not been checked against the upstream v1.1 update.
  The facilitator is local, not a hosted service.
- The payer needs an XLM minimum balance and a token trustline even though the operator pays the fees.
- An issuer freeze, clawback or trustline removal can block payouts.
- The generated TypeScript bindings (`web/bindings/package.json`) depend on `@stellar/stellar-sdk` ^16.0.1, while the client and explorer use 17.5.0.
  The bindings build and the explorer work with this mix (web-build.txt, e2e-run-1.txt), but the versions were not aligned.
- The explorer's JavaScript bundle is about 680 kB (145 kB gzipped), mostly the Stellar SDK. Vite warns about this; it was not code-split.
- The explorer's content security policy is a `<meta>` tag, so `frame-ancestors` cannot be enforced there.
- `cargo audit` reports two advisories (crypto-bigint 0.5.5, curve25519-dalek 4.1.3) and two "unmaintained" warnings.
  All of them are in the local Soroban **test host** only, not in the deployed WASM's dependency tree.
  Triage: [docs/evidence/audit.md](docs/evidence/audit.md). `npm audit` is clean.

### Not tested (stated plainly)
- **Restoring a truly archived code entry.** The deploy's restore path ran only against a live entry (a no-op) and in unit tests.
  A probe WASM was uploaded without extension on 16 Dec and archives around 23 Dec 2026, 23:36 MUT. The check
  (`node scripts/archive-restore-check.mjs`) has not been run yet. See [docs/evidence/archive-restore-setup.md](docs/evidence/archive-restore-setup.md).
- **Freighter.** The wallet path in demo mode has not been run with the extension. The manual script is
  [docs/freighter-manual-test.md](docs/freighter-manual-test.md).
- **CI.** [.github/workflows/ci.yml](.github/workflows/ci.yml) is configured but has never run, because the repo has not been on GitHub (VERIFICATION #19).
- **Screen readers** (NVDA, VoiceOver), 200% zoom and reflow were not tested. Automated checks used axe-core and keyboard tests only.
- **Browsers other than Chromium** were not tested.
- **Other operating systems and machines.** Every run so far was on one Linux box, including the "clean clone" runs with only node, npm and git
  on PATH. Windows and macOS were not tested.

## Optional checks (need Rust)
```
npm run check            # cargo fmt --check, clippy (pedantic, -D warnings), cargo test, Node tests, secret scan
npm run wasm-check       # rebuild with stellar CLI 30.0.1 and compare with wasm/SHA256SUMS
npm run qa-long -- v4    # 600 s fuzz + cargo-mutants, exit codes recorded in docs/evidence/
npm run web:e2e          # Playwright against the built explorer (needs Playwright's Chromium)
```
Toolchain used: Rust 1.100.1 (pinned by rust-toolchain.toml), target wasm32v1-none, stellar CLI 30.0.1, Node 24.

## What is here
| Path | What |
|---|---|
| `contracts/hold_capture/src/lib.rs` | the contract: `authorize`, `charge`, `capture`, `void_hold`, `reclaim`, `refund`, `payment_id`, `get_state` |
| `contracts/hold_capture/src/test*.rs` | unit, auth, invariant, adversarial-review and property tests |
| `wasm/` | prebuilt contract and its SHA256SUMS |
| `client/` | Node client: payer signs only its own auth entry, operator submits and pays; deploy (live/archived/missing code, spending cap); demo; Node tests |
| `x402/` | x402 headers and encoding, local facilitator, metered API, agent. These are library modules with no standalone server; they run inside demo Scene E |
| `web/` | read-only explorer and demo mode (Vite + TS), Playwright e2e, generated TS bindings in `web/bindings/` |
| `fuzz/` | cargo-fuzz harness (nightly) asserting the conservation invariants |
| `scripts/` | check, wasm-check, bindings, qa-long, deploy-paths and archive-restore checks, secret scan |
| `docs/` | VERIFICATION, x402 Stellar draft binding, Freighter manual test, evidence |

## Disclosure
- **AI assistance:** this entry was built with substantial help from an AI coding assistant (Grok Bot), directed and reviewed by Abhay R.
  The assistant wrote most of the code, tests and docs to his specification. The evidence files record what was actually run.
- **Pre-window work and reuse.** Design research, throwaway feasibility spikes and an independent review of the spike
  were done before 14 Dec 2026 and are not part of this repo. All files in this repo were typed during the submission period.
  However, some of that typing **ported or adapted pre-window code**, and that code was re-typed and adapted rather than written from scratch:
  - `contracts/hold_capture/src/lib.rs`: the contract skeleton (error codes, events, `PaymentInfo`, storage helpers and checks).
    106 of its 468 lines are identical to the spike's `lib.rs` in order (similarity 0.29).
  - `contracts/hold_capture/src/test/review.rs` (reviewer tests r1–r9): 95 of 247 lines identical in order to the pre-window review tests (similarity 0.48).
  - `contracts/hold_capture/src/test/review2.rs` (reviewer tests A1–A8, T1–T2, including the mock malicious-token contracts):
    105 of 444 lines identical in order (similarity 0.30).
  - `test.rs`, `props.rs`, `wasm_budget.rs` and the fuzz harness are largely new but reuse some test scaffolding.
  - The Node client and demo, deploy logic, x402 modules, explorer, e2e tests, scripts and docs are wholly new in the window,
    as are in-window contract changes such as merging the fee accumulator into the payment state.
  - Measurement and method: [docs/evidence/prewindow-overlap.md](docs/evidence/prewindow-overlap.md).

## Development timeline
- The specification (SPEC), QA plan and build guide were written **before** the submission window, together with the spikes above.
- The build itself was done in **AI-assisted sessions** (see the AI-assistance note above), working from that spec and QA plan.
  That is why the history is compressed: all commits so far are from 16 Dec 2026, 21:42 to 17 Dec 00:10 MUT,
  and large pieces such as the 1,430-line test suite landed within minutes of the scaffold.
- The commits were made as the work happened, with real timestamps. Nothing was backdated, amended or squashed.
- The dated evidence files in [docs/evidence/](docs/evidence/) (each records its run time in MUT) and
  [docs/evidence/commit-dates.txt](docs/evidence/commit-dates.txt) show when each check ran.

License: MIT (see LICENSE and NOTICE).
