# HoldCapture

**Hold up to $100, charge the $63.20 actually owed, and the other $36.80 goes back in seconds.**
Card-style holds for stablecoins on Stellar (Soroban), for hotels, fuel, deliveries and AI agents that pay for metered work.

### ▶ [Run a live payment in your browser](https://abhaystellargk.github.io/holdcapture/) (testnet, one click, about 45 seconds, nothing to install)

[<img src="docs/images/live-payment.png" width="640" alt="The live page after a payment: a hotel holds 5.00, charges 2.00 and the other 3.00 goes back to the guest, with balances read from the chain after each step">](https://abhaystellargk.github.io/holdcapture/)

Or run every scenario and attack yourself. You need only Node 22.12+; the exit code is 0 only if every balance and rejection is exact:
```
git clone https://github.com/abhaystellargk/holdcapture && cd holdcapture
npm ci
node demo.mjs
```

**Build with it** ([quickstart](docs/QUICKSTART.md)): `npm install github:abhaystellargk/holdcapture`
```js
const holds = await connectHolds({ operator, token });              // shared testnet contract, nothing to deploy
const request = await holds.request({ payer, receiver, amount: '100' });
const authorization = await signHold(request, wallet, { token, maxAmount: '100' });   // on the customer's device
const hold = await holds.place(request, authorization);
await holds.settle(hold, '63.20');                                  // charge 63.20, return 36.80
```

- **One signature.** The payer signs once for both the hold and the token transfer. The operator submits everything and pays every fee.
- **Funds can't be redirected.** Held money can go only to the payer, the receiver and the fee receiver the payer signed for. There is no admin key and no upgrade.
- **An exit for the payer.** If the operator disappears, the payer takes the hold back after a deadline.
- **Works for AI agents.** A runnable x402 `auth-capture` server holds 0.50, captures the 0.137 a job cost and voids the rest.
- **Checkable.** The [v0.2.0 release](https://github.com/abhaystellargk/holdcapture/releases/tag/v0.2.0) WASM was rebuilt by CI with the same hash as the deployed one. Every claim is tracked in [docs/VERIFICATION.md](docs/VERIFICATION.md), including what failed or was not tested.

> **Status:** Stellar Hacks: Full Orbit entry. **Testnet only, unaudited.** Not the first or only auth-capture proposal for Stellar: see [prior art](#prior-art--comparison-no-claim-of-being-first).

## Who it is for (Stellar market fit)
- **Usage-billed AI APIs & agentic commerce (x402):** LLM/tool/compute APIs where final cost is only known after execution.
  The agent places a capped hold (e.g. 0.50 USDC), the API runs the job, captures exact usage (0.137 USDC), and voids the remainder (0.363 USDC) —
  preventing both unpaid inference and overcharging.
- **Travel, hospitality & delivery holds:** hotels, car hire, fuel pumps, and grocery deliveries with substitutions.
  These merchants hold an amount on a card today; plain SEP-41 / USDC transfers on Stellar have no hold, partial capture, or void.
- **Marketplace & service escrow:** platforms that need payer-signed immutable terms, bounded platform fees (`min_fee_bps..max_fee_bps`),
  post-capture refund windows, and a unilateral payer `reclaim` escape hatch if the operator disappears.
- **Wallets & payment processors:** one payer signature covers both the payment intent and the token pull, while the operator submits every transaction and pays every fee.
  Compatible with **Varial (formerly Freighter)** via `@stellar/freighter-api` (which continues to work unchanged after the 2026 Varial rebrand).

## Architecture
```mermaid
flowchart LR
  subgraph Payer
    P["payer key or Varial (formerly Freighter)"]
  end
  subgraph Operator["Operator / merchant / API server"]
    C["client/ (Node): build, simulate, submit, pay fees"]
    F["x402/facilitator: /health /supported /verify /settle /capture /void"]
    M["x402/meter-api: GET /job returns 402 (paymentFlow: escrow)"]
  end
  subgraph Stellar["Stellar testnet (Soroban)"]
    H[("HoldCapture contract: authorize, charge, capture, void_hold, reclaim, refund, get_state")]
    T[("SEP-41 token: TUSDC or official testnet USDC SAC")]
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
git clone https://github.com/abhaystellargk/holdcapture && cd holdcapture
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

The demo has passed on 15 runs on testnet (runs 1–8 scenes A–D; runs 9–15 scenes A–E, including the clean-clone run `demo-run-15-cleanclone.txt`).
Logs: [docs/evidence/demo-run-*.txt](docs/evidence/).

Exit code: **0** all checks passed; **1** a balance, attack or fee-bar check failed; **2** a setup or network problem,
including the deploy spending cap below.

Options:
- `node demo.mjs --fast` uses a 20-second countdown in scene C. `--no-agent` skips Scene E.
- `node demo.mjs --offline` (or `DEMO_OFFLINE=1 node demo.mjs`) runs without network: the Node tests, plus the Rust tests if `cargo` is installed.
- **Official Stellar testnet USDC option:**
  - Zero-setup SEP-41 verification of Stellar's official testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`):
    `node demo.mjs --token usdc --check-token` (evidence: [docs/evidence/testnet-usdc-check.txt](docs/evidence/testnet-usdc-check.txt)).
  - Full demo with a pre-funded testnet USDC account (funded via https://faucet.circle.com/):
    `PAYER_SECRET=S... node demo.mjs --token usdc` (or set `HOLD_CAPTURE_TOKEN=usdc` / any `C...` SEP-41 contract ID).
- `DEMO_MAX_DEPLOY_XLM` (default 100) caps what the deploy may spend on rent. If a step's simulated cost would go over the cap,
  the demo stops before sending it ([docs/evidence/deploy-paths.txt](docs/evidence/deploy-paths.txt)).
- Other endpoints: `RPC_URL`, `HORIZON_URL`, `FRIENDBOT_URL` (the defaults are the public testnet ones).

The demo uses the committed `wasm/hold_capture.wasm` and refuses to run if its sha256 differs from `wasm/SHA256SUMS`
(VERIFICATION #25). Keys exist only in memory for the length of the run. Public ids and tx hashes of the last run are saved to
`deployments/latest.json`.

### Standalone x402 HTTP servers
The x402 facilitator and metered API run as standalone HTTP servers on Stellar testnet (live evidence: [docs/evidence/x402-standalone-testnet.txt](docs/evidence/x402-standalone-testnet.txt)):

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
`npm run x402:parallel` has 4 agents pay at once: 26 s in total with 4 sending accounts, 69 s with one ([docs/evidence/limits-24dec.txt](docs/evidence/limits-24dec.txt)).

The facilitator, the meter API (demo mode) and the agent also speak the format of the other Stellar proposal, [x402 PR #4124](https://github.com/x402-foundation/x402/pull/4124), through that proposal's own testnet contract: `npm run x402:pr4124`.
The agent signs only within its own limits (`{ asset, maxAmount, maxLockSeconds }`), whatever the 402 answer asks for.

### Verify on testnet (latest verified run)
From demo run 14 (19 Dec 2026, [docs/evidence/demo-run-14.txt](docs/evidence/demo-run-14.txt), WASM sha256 `7dbd2d5e…4624`):
- **HoldCapture contract:** [`CCDN4GEQITUZQWJDF2CLPIVNJMPIFAF37UE4UJGJWUILH3DDHCKGQ4BM`](https://stellar.expert/explorer/testnet/contract/CCDN4GEQITUZQWJDF2CLPIVNJMPIFAF37UE4UJGJWUILH3DDHCKGQ4BM)
- **Scene A — authorize (100.00 hold):** [`e48fcecf…aabe5a`](https://stellar.expert/explorer/testnet/tx/e48fcecfed188733d51b8272661299d25ba0831c3a39a8c313931681b1aabe5a)
- **Scene A — capture (63.20 at 1%):** [`f958f9b2…ea6452`](https://stellar.expert/explorer/testnet/tx/f958f9b23a551d9751916dd27018f7a92fe0cdb8ce87cdfb58bc2cb6f8ea6452)
- **Scene A — void_hold (36.80 back to payer):** [`89f5aaf7…f195d3`](https://stellar.expert/explorer/testnet/tx/89f5aaf7005678c1300f8eb5485ed8018ce6859c4713550b1c505591c6f195d3)
- **Scene A — charge (1.00 one-shot):** [`07fe6614…81d0e5`](https://stellar.expert/explorer/testnet/tx/07fe66143f67867a18b838bf36008c2eefdc90c00df9c4a40be49cdbdb81d0e5)
- **Scene B — refund (20.00 receiver → payer):** [`ee0597cf…3fbc54`](https://stellar.expert/explorer/testnet/tx/ee0597cf06c635674b6c9ce3f6db0c2acef7b1fd7cabf2798e55deca153fbc54)
- **Scene C — reclaim (50.00 after expiry):** [`9b5ba9f0…adb0a1`](https://stellar.expert/explorer/testnet/tx/9b5ba9f09c9db92ce360394f9eadbf7b7831e4724b45dd370619f6495dadb0a1)
- **Scene E — x402 authorize / capture / void:** [`8369d124…107a07`](https://stellar.expert/explorer/testnet/tx/8369d1246d3c7eec73c65343245a7dd55e06d6c99c8b39e762eaef5da1107a07) · [`fa1728b6…9346bfc`](https://stellar.expert/explorer/testnet/tx/fa1728b6c9ae6129907799d35cb6c2843617588c3171b2bf0e41e943c9346bfc) · [`4b7f9054…4636bbc`](https://stellar.expert/explorer/testnet/tx/4b7f905443ca9993d2e61eea6a97fb95111a8737b524e3a65d673e0c14636bbc)

### Explorer (optional)
Published at https://abhaystellargk.github.io/holdcapture/ (built from `main` by [pages.yml](.github/workflows/pages.yml)). To run it locally:
```
npm run web:build && (cd web && npm run preview)     # http://localhost:4173
```
The explorer is a read-only page in Vite and plain TypeScript. It reads contract events and `get_state` from testnet and shows scenes A–E
of the last demo run as soon as it opens, or of any contract ID you enter, 10 payments at a time with your own first. Demo mode places a 5.00 hold with throwaway keys created in the tab, and
the visitor picks the ending: a final bill, a hotel that disappears (the guest reclaims alone), or four cheating attempts that must fail; **Varial (formerly Freighter)** is optional (`@stellar/freighter-api` continues to work unchanged).
The page has a content security policy that allows only this origin and the Stellar testnet endpoints. It uses no cookies, no storage, no trackers and no analytics.
Evidence:
- [docs/evidence/web-build.txt](docs/evidence/web-build.txt);
- Playwright: [docs/evidence/e2e-run-1.txt](docs/evidence/e2e-run-1.txt), [e2e-run-3.txt](docs/evidence/e2e-run-3.txt), 7/7, including axe WCAG 2.1 AA and the allowed-hosts check;
- 24 Dec: 31 passed and 2 skipped in Chromium, Firefox and WebKit, including the wallet path with a stand-in wallet ([docs/evidence/audit-24dec.txt](docs/evidence/audit-24dec.txt));
- 26 Dec: every check rerun, and a slow start on the live page fixed ([docs/evidence/recheck-26dec.txt](docs/evidence/recheck-26dec.txt));
- [docs/evidence/a11y.md](docs/evidence/a11y.md).

## Judging criteria → evidence
| Criterion | What to look at | Evidence in this repo |
|---|---|---|
| Working product | `node demo.mjs` from a clean clone with only Node; standalone `npm run facilitator` + `npm run meter-api`; official testnet USDC SAC check; balances asserted; exit codes; explorer links; offline mode; explorer | VERIFICATION #12, #21; docs/evidence/demo-run-14.txt, x402-standalone-testnet.txt, testnet-usdc-check.txt, independent-run*.md; e2e-run-3.txt |
| Innovation | A Soroban auth-capture lifecycle where one payer signature covers both the intent and the token pull; runnable Stellar x402 `auth-capture` services (`paymentFlow: "escrow"`), contrasted transparently against upstream open PR #4124, Rail402 `upto`, and Stellar `exact` | docs/x402-auth-capture-stellar.md; Scene E + standalone HTTP servers; docs/evidence/prior-art-check.md, day1-auth-gate.txt |
| Market fit | Same authorize/capture pattern powering Shopify USDC checkout on Base; usage-billed AI APIs, travel/hospitality holds, marketplace escrow; verified official testnet USDC SAC compatibility; Varial (formerly Freighter) integration via `@stellar/freighter-api` | docs/evidence/prior-art-check.md, testnet-usdc-check.txt |
| Code quality | Immutable intent, typed errors 1–21, 67 Rust tests + 62 Node tests, property tests, 30-min fuzzing (47,668 runs / 0 crashes), 98.71% coverage, 0 missed mutants, Scout clean, WASM budget | VERIFICATION #1–11, #22–25; docs/evidence/test-v2.txt, proptest.txt, fuzz-1800s.txt, coverage-v2.txt, mutants-v4.txt, scout-report-v2.md, budget-v2.txt, check-v5.txt |

## Fees
The operator pays every fee and the payer pays none: the demo checks that the payer's XLM balance is unchanged.
A Soroban fee is execution plus **storage rent**.
- **Execution:** about 0.0011–0.0023 XLM per operation (charge is the highest, 0.00224). The demo fails if it goes over 0.01 XLM (authorize) or 0.005 XLM (any other operation).
- **Rent:** set by the network. Each new ledger entry prepays at least 7 days, and a hold is kept until its refund deadline plus one day.
  - An authorize with a 30-day refund window costs about 0.12–0.17 XLM in total; a short one about 0.015–0.02 XLM.
  - Captures, voids, refunds and reclaims create no new entry and cost about 0.0011–0.0017 XLM.
- **Deploy:** this step pays, once, the rent that keeps the contract code and instance alive for 31 days, and the demo shows it separately.
  - About 0.027–0.031 XLM when runs follow each other.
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

Two more x402 checks are unit tests, not demo steps (`client/x402-security.test.mjs`): a hold below the required amount and a
later pre-approval deadline are both rejected at `/verify`, and a failed capture returns no job result.

More checks:
- **Conservation invariants:** for each token, the contract's balance always equals the sum of what is still capturable (I1), and no payment goes above its signed maximum (I2).
  These are checked by property tests and fuzzing (VERIFICATION #5, #6: 47,668 runs in 1,801 s, 0 crashes).
- **Mutation testing:** 0 missed mutants (#8).
- **Scout static analysis:** 0 critical, 0 medium and 0 minor findings, plus 6 `enhancement` notes that were triaged as false positives (#9, docs/evidence/scout-report-v2.md).
- **Secret scan:** 0 hits across all commits (#22). No keys are committed: testnet keys are generated per run.

## Prior art & comparison (no claim of being first)
- **EVM:**
  - Base [Commerce Payments Protocol / AuthCaptureEscrow](https://github.com/base/commerce-payments), which
    [powers Shopify's USDC checkout](https://www.base.org/blog/commerce-payments-protocol). HoldCapture's operation names follow it.
  - Circle [Refund Protocol](https://github.com/circlefin/refund-protocol).
- **x402 & Stellar:**
  - Upstream `x402-foundation/x402` `main` has an EVM binding of `auth-capture` only (`scheme_auth_capture_stellar.md` on `main` returns 404 as of 26 Dec 2026),
    and supports Stellar today via the [`exact` scheme](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_stellar.md).
  - An **open, unmerged upstream proposal** for Stellar `auth-capture` exists: [issue #4122](https://github.com/x402-foundation/x402/issues/4122) and
    [PR #4124](https://github.com/x402-foundation/x402/pull/4124) (opened 3 Nov 2026, still open on 26 Dec 2026; testnet escrow `CCB3W554…HCCI`). Its author also has a TypeScript client, server and
    facilitator on a [branch](https://github.com/enliven17/x402/tree/feat/stellar-auth-capture).
  - [Rail402 `x402-upto-stellar`](https://docs.rail402.dev/reference/upto-contract) settles capped one-shot charges on Stellar without holding funds.
  - [Trustless Work](https://docs.trustlesswork.com/trustless-work) offers milestone and dispute escrows on Soroban.

| Capability | HoldCapture (this repo) | Upstream x402 PR #4124 (open) | Rail402 Stellar `upto` | Stellar x402 `exact` |
|---|---|---|---|---|
| Holds funds in escrow | Yes | Yes | No (stateless, charges once) | No (single transfer) |
| Partial / split captures | Yes (cumulative-floor fees) | Yes (per-call `feeAmount`) | No | No |
| Void remaining hold | Yes | Yes (`void` / `voidRemainder`) | No | No |
| Post-capture refund window | Yes (operator or receiver) | Yes (separate `funder`) | No | No |
| Unilateral payer `reclaim` | Yes (after capture deadline) | Yes (after capture deadline) | N/A | N/A |
| Lifecycle auth model | Operator-only on capture/void | Operator + on-chain receiver consent entry | Settlement authority | Payer only |
| Open-source contract + runnable demo | Yes (MIT, extensive QA + standalone HTTP servers) | Spec PR open; TypeScript implementation on a public branch; contract repo private per PR #4124 | Yes (Apache-2.0) | Yes (upstream) |

Sources and dates checked: [docs/evidence/prior-art-check.md](docs/evidence/prior-art-check.md).

## Limitations
- The payer trusts the operator up to the signed maximum: the contract limits how much can be captured and who receives it, but cannot judge
  whether the goods or the job were delivered. Refunds need the operator or the receiver to act.
- A paid job takes about 15 s, because hold, capture and void are three transactions one ledger (about 5 s) apart. Several jobs run at the same time, one per sending account (`FACILITATOR_LANES`).
- Testnet only and unaudited. Stellar merchant demand is unproven; the commercial checkout precedent above is from EVM.
- The x402 binding is an unofficial draft. It follows the v1.0 `fee_bps` style. It accepts capture and void through `POST /settle` with `payload.type`, as upstream v1.1 and PR #4124 do, but HoldCapture's own format and contract are **not interoperable** with PR #4124:
  the contracts, `PaymentInfo` and consent rules differ. `x402/pr4124.mjs` therefore adds the proposal's format and contract next to ours (escrow flow only: no `charge`, no `refund`).
  It passes on testnet against their contract, but was not run against their TypeScript packages, and the proposal is not merged and may change.
  The standalone facilitator is local/self-hosted, not a hosted production service.
- Official testnet USDC requires a pre-funded `PAYER_SECRET` (Friendbot only mints XLM); `--token usdc --check-token` verifies SAC compatibility without one.
- The payer needs an XLM minimum balance and a token trustline even though the operator pays the fees.
- An issuer freeze, clawback or trustline removal can block payouts.
- The generated TypeScript bindings (`web/bindings/package.json`) depend on `@stellar/stellar-sdk` ^16.0.1, while the client and explorer use 17.5.0.
  The bindings build and the explorer work with this mix (web-build.txt, e2e-run-3.txt), but the versions were not aligned.
- The explorer's JavaScript bundle is about 680 kB (145 kB gzipped), mostly the Stellar SDK. Vite warns about this; it was not code-split.
- The explorer's content security policy is a `<meta>` tag, so `frame-ancestors` cannot be enforced there.
- `cargo audit` reports two advisories (crypto-bigint 0.5.5, curve25519-dalek 4.1.3) and two "unmaintained" warnings.
  All of them are in the local Soroban **test host** only, not in the deployed WASM's dependency tree.
  No fix is available yet: the newest `soroban-env-host` (30.0.1) still needs both versions.
  Triage: [docs/evidence/audit.md](docs/evidence/audit.md); [audit.yml](.github/workflows/audit.yml) fails on any other advisory. `npm audit` reports 0 vulnerabilities (24 Dec),
  with `axios` and `semver` pinned to patched versions through `overrides`, because the Stellar packages request older ones.

**Archived code restore:** a probe WASM left to expire was restored on testnet on 24 Dec, followed by a contract creation and
extension. This was checked on-chain afterwards; see [docs/VERIFICATION.md](docs/VERIFICATION.md) row D5.

### Not tested (stated plainly)
- **Varial (formerly Freighter).** The wallet path in demo mode passes with a stand-in wallet (`web/e2e/wallet.spec.ts`) but has not been run with the real browser extension. The manual script is
  [docs/freighter-manual-test.md](docs/freighter-manual-test.md).
- **Screen readers.** NVDA reads the page (automated run, 24 Dec, [docs/evidence/platforms-24dec.txt](docs/evidence/platforms-24dec.txt)). VoiceOver gave no result (on 25 Dec the automated run never reached the page), and no blind user has tried the page.
- **Safari.** Safari 27.2 on macOS completed a demo payment on the live page (25 Dec, [docs/evidence/platforms-25dec.txt](docs/evidence/platforms-25dec.txt)); the wallet path was not tried in it. The full browser suite runs in Playwright's WebKit and passes, except two keyboard tests that are skipped because WebKit does not move focus to links with Tab by default.
- **Other operating systems and machines.** Runs up to 19 Dec were on one Linux box, including the "clean clone" runs with only
  node, npm and git on PATH. On 23 Dec the Node tests, offline mode, `npm run x402:check` and `node demo.mjs --fast` passed on a
  Windows 11 laptop without Rust, and on 24 Dec from a clean clone too. On 24 Dec a clean clone also passed on a GitHub Windows machine, and on 25 Dec on a GitHub Mac (Intel, macOS 15).

## Optional checks (need Rust)
CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) passed on GitHub at commit `ed212f0` ([run](https://github.com/abhaystellargk/holdcapture/actions/runs/51637571682)): format,
clippy, 67 Rust tests, 61 Node tests, secret scan, offline demo, web build, and a WASM rebuild identical to `wasm/SHA256SUMS`.
The [v0.2.0 release](https://github.com/abhaystellargk/holdcapture/releases/tag/v0.2.0) carries a WASM rebuilt from its tag with the same hash.

```
npm run check            # cargo fmt --check, clippy (pedantic, -D warnings), cargo test, Node tests, secret scan
npm run wasm-check       # rebuild with stellar CLI 30.0.1 and compare with wasm/SHA256SUMS
npm run qa-long -- v4    # 600 s fuzz + cargo-mutants, exit codes recorded in docs/evidence/
npm run web:e2e          # Playwright against the built explorer (needs Playwright's Chromium and a finished demo run)
npm run web:e2e:all      # the same in Chromium, Firefox and WebKit
```
Toolchain used: Rust 1.100.1 (pinned by rust-toolchain.toml), target wasm32v1-none, stellar CLI 30.0.1, Node 24.

## What is here
| Path | What |
|---|---|
| `contracts/hold_capture/src/lib.rs` | the contract: `authorize`, `charge`, `capture`, `void_hold`, `reclaim`, `refund`, `payment_id`, `get_state` |
| `contracts/hold_capture/src/test*.rs` | unit, auth, invariant, adversarial-review and property tests |
| `wasm/` | prebuilt contract and its SHA256SUMS |
| `sdk/`, `examples/` | developer kit (`hold-capture`, `hold-capture/paid-api`) with types, and two runnable examples |
| `client/` | Node client: payer signs only its own auth entry, operator submits and pays; deploy (live/archived/missing code, spending cap); demo (with `--token usdc` option); Node tests |
| `x402/` | x402 headers and encoding, facilitator + metered API libraries and standalone HTTP servers (`npm run facilitator`, `npm run meter-api`), agent |
| `web/` | read-only explorer and demo mode (Vite + TS), Playwright e2e, generated TS bindings in `web/bindings/` |
| `fuzz/` | cargo-fuzz harness (nightly) asserting the conservation invariants |
| `scripts/` | check, wasm-check, bindings, qa-long, deploy-paths, archive-restore and parallel-payment checks, hosted-page snapshot, secret scan |
| `docs/` | VERIFICATION, x402 Stellar draft binding, Varial (formerly Freighter) manual test, evidence |

## Disclosure
- **AI assistance:** this entry was built with substantial help from AI coding assistants, directed and reviewed by Abhay R.
  Grok Bot wrote most of the code, tests and docs to his specification. From 23 Dec 2026, Claude (Claude Code, by Anthropic)
  also contributed: the x402 payment-rule fixes and their tests, CI and release workflows, Windows offline mode, and on 24 Dec an audit with its fixes, tests and doc updates. The evidence files record what was actually run.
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
  That is why the history is compressed: initial build commits landed on 16–17 Dec 2026 MUT,
  followed by the 30-minute fuzz run on 18 Dec 2026 and the x402 standalone servers, testnet USDC support and prior-art updates on 19 Dec 2026, then x402 payment-rule fixes, CI fixes and Windows offline mode on 23 Dec 2026,
  and the reproducible release and audit fixes on 24 Dec 2026.
- The commits were made as the work happened, with real timestamps. Nothing was backdated, amended or squashed.
- The dated evidence files in [docs/evidence/](docs/evidence/) (each records its run time in MUT) and
  [docs/evidence/commit-dates.txt](docs/evidence/commit-dates.txt) show when each check ran.

License: MIT (see LICENSE and NOTICE).
