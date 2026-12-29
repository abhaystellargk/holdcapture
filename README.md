# HoldCapture

**Hold up to $100, charge the $63.20 actually owed, and the other $36.80 goes back in seconds.**
Card-style holds for stablecoins on Stellar (Soroban), for hotels, fuel, deliveries and AI agents that pay for metered work.

### ▶ [Run a live payment in your browser](https://abhaystellargk.github.io/holdcapture/) (testnet, one click, about 45 seconds, nothing to install)

[<img src="docs/images/live-payment.png" width="640" alt="The live page after a payment: a hotel holds 5.00, charges 2.00 and the other 3.00 goes back to the guest, with balances read from the chain after each step">](https://abhaystellargk.github.io/holdcapture/)

Or [run every scenario and attack yourself](#how-to-run) with three commands; you need only Node.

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
- **Works for AI agents.** A runnable x402 `auth-capture` server holds 0.50, captures the 0.137 a job cost and voids the rest. Pick "An AI agent pays by use" on the live page.
- **Checkable.** The [v0.2.0 release](https://github.com/abhaystellargk/holdcapture/releases/tag/v0.2.0) WASM was rebuilt by CI with the same hash as the deployed one. Every claim is tracked in [docs/VERIFICATION.md](docs/VERIFICATION.md), including what failed or was not tested.

> **Status:** Stellar Hacks: Full Orbit entry. **Testnet only, unaudited.** Not the first or only auth-capture proposal for Stellar: see [prior art](#prior-art-no-claim-of-being-first).

## Who it is for
- **APIs billed by use, and the AI agents that call them.** The cost of a model or tool call is known only after it ran. The agent holds up to 0.50, the API does the job, charges 0.137 and returns 0.363. Nobody works unpaid and nobody overpays.
- **Hotels, rentals, fuel and deliveries.** They hold an amount on a card today. A plain stablecoin transfer on Stellar has no hold, partial charge or release.
- **Marketplaces and payment providers.** Terms and fee limits are signed by the payer, refunds have a window, and the payer can always get an abandoned hold back.

Demand on Stellar is unproven. The pattern is proven elsewhere: the same authorize and capture flow [powers Shopify's USDC checkout on Base](https://www.base.org/blog/commerce-payments-protocol).

## How it works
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

## How to run
You need **Node.js 22.12 or newer** and internet access to Stellar testnet. No Rust, accounts or keys: every run creates its own.

```
git clone https://github.com/abhaystellargk/holdcapture && cd holdcapture
npm ci
node demo.mjs
```

It runs five scenes on testnet: a hotel hold, a refund, an abandoned hold, attacks that must fail, and an AI agent paying a metered API over x402.
It ends with expected and actual balances and `RESULT: PASS`. Exit code **0** means every check passed, **1** a check failed, **2** a network or setup problem.

| Also | Command |
|---|---|
| Tests only, no network | `node demo.mjs --offline` |
| x402 agent, API and facilitator as separate servers | `npm run x402:check` |
| The same against the other Stellar proposal's contract | `npm run x402:pr4124` |
| Developer kit against testnet | `npm run sdk:check` |

Options, server settings, official testnet USDC, fees and Rust checks: [docs/RUNNING.md](docs/RUNNING.md).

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

## Judging criteria → evidence
| Criterion | What to look at | Evidence in this repo |
|---|---|---|
| Working product | `node demo.mjs` from a clean clone with only Node; standalone `npm run facilitator` + `npm run meter-api`; official testnet USDC SAC check; balances asserted; exit codes; explorer links; offline mode; explorer | VERIFICATION #12, #21; docs/evidence/demo-run-14.txt, x402-standalone-testnet.txt, testnet-usdc-check.txt, independent-run*.md; e2e-run-3.txt |
| Innovation | A Soroban auth-capture lifecycle where one payer signature covers both the intent and the token pull; runnable Stellar x402 `auth-capture` services (`paymentFlow: "escrow"`), contrasted transparently against upstream open PR #4124, Rail402 `upto`, and Stellar `exact` | docs/x402-auth-capture-stellar.md; Scene E + standalone HTTP servers; docs/evidence/prior-art-check.md, day1-auth-gate.txt |
| Market fit | Same authorize/capture pattern powering Shopify USDC checkout on Base; usage-billed AI APIs, travel/hospitality holds, marketplace escrow; verified official testnet USDC SAC compatibility; Varial (formerly Freighter) integration via `@stellar/freighter-api` | docs/evidence/prior-art-check.md, testnet-usdc-check.txt |
| Code quality | Immutable intent, typed errors 1–21, 67 Rust tests + 62 Node tests, property tests, 30-min fuzzing (47,668 runs / 0 crashes), 98.71% coverage, 0 missed mutants, Scout clean, WASM budget | VERIFICATION #1–11, #22–25; docs/evidence/test-v2.txt, proptest.txt, fuzz-1800s.txt, coverage-v2.txt, mutants-v4.txt, scout-report-v2.md, budget-v2.txt, check-v5.txt |

## Limitations
- **Testnet only and unaudited.** Do not use it with real money.
- The payer trusts the operator up to the signed maximum. The contract limits how much is taken and who gets it, but cannot judge whether the room or the job was delivered.
- The x402 binding is an unofficial draft. HoldCapture's own format is **not interoperable** with the open upstream proposal; an adapter supports that proposal's escrow flow only.
- A paid job takes about 15 s: hold, charge and return are three transactions.
- The payer needs a small XLM balance and a token trustline. A token issuer can freeze or claw back funds.
- The real Varial (formerly Freighter) extension passed a [manual test](docs/freighter-manual-test.md) in Edge on Windows only.
- **Not tested:** VoiceOver, and use by a blind person.

The full list, the attack table and the security checks: [docs/SECURITY.md](docs/SECURITY.md).

## Prior art (no claim of being first)
The lifecycle follows Base's [Commerce Payments Protocol](https://github.com/base/commerce-payments) and Circle's [Refund Protocol](https://github.com/circlefin/refund-protocol), both on EVM.
On Stellar, an open upstream proposal by another developer, [x402 PR #4124](https://github.com/x402-foundation/x402/pull/4124) (unmerged on 26 Dec 2026), also brings `auth-capture` to Soroban, with its own contract on testnet.

| Capability | HoldCapture (this repo) | Upstream x402 PR #4124 (open) | Rail402 Stellar `upto` | Stellar x402 `exact` |
|---|---|---|---|---|
| Holds funds in escrow | Yes | Yes | No (stateless, charges once) | No (single transfer) |
| Partial / split captures | Yes (cumulative-floor fees) | Yes (per-call `feeAmount`) | No | No |
| Void remaining hold | Yes | Yes (`void` / `voidRemainder`) | No | No |
| Post-capture refund window | Yes (operator or receiver) | Yes (separate `funder`) | No | No |
| Unilateral payer `reclaim` | Yes (after capture deadline) | Yes (after capture deadline) | N/A | N/A |
| Lifecycle auth model | Operator-only on capture/void | Operator + on-chain receiver consent entry | Settlement authority | Payer only |
| Open-source contract + runnable demo | Yes (MIT, extensive QA + standalone HTTP servers) | Spec PR open; TypeScript implementation on a public branch; contract repo private per PR #4124 | Yes (Apache-2.0) | Yes (upstream) |

Sources, dates and other projects: [docs/PRIOR-ART.md](docs/PRIOR-ART.md).

## What is here
| Path | What |
|---|---|
| `contracts/hold_capture/src/lib.rs` | the contract: `authorize`, `charge`, `capture`, `void_hold`, `reclaim`, `refund`, `payment_id`, `get_state` |
| `contracts/hold_capture/src/test*.rs` | unit, auth, invariant, adversarial-review and property tests |
| `wasm/` | prebuilt contract and its SHA256SUMS |
| `sdk/`, `examples/` | developer kit (`hold-capture`, `hold-capture/paid-api`) with types, and two runnable examples |
| `client/` | Node client: payer signs only its own auth entry, operator submits and pays; deploy (live/archived/missing code, spending cap); demo (with `--token usdc` option); Node tests |
| `x402/` | x402 headers and encoding, facilitator + metered API libraries and standalone HTTP servers (`npm run facilitator`, `npm run meter-api`), agent |
| `web/` | the live page: four demo stories and a read-only explorer (Vite + TS), Playwright e2e, generated TS bindings in `web/bindings/` |
| `fuzz/` | cargo-fuzz harness (nightly) asserting the conservation invariants |
| `scripts/` | check, wasm-check, bindings, qa-long, deploy-paths, archive-restore and parallel-payment checks, hosted-page snapshot, secret scan |
| `docs/` | quickstart, running, security, prior art, VERIFICATION, x402 Stellar draft binding, Varial (formerly Freighter) manual test, evidence |

## Disclosure
- **AI assistance:** this entry was built with substantial help from AI coding assistants, directed and reviewed by Abhay R.
  Grok Bot wrote most of the code, tests and docs to his specification. From 23 Dec 2026, Claude (Claude Code, by Anthropic)
  also contributed: the x402 payment-rule fixes and their tests, CI and release workflows, Windows offline mode, and on 24 Dec an audit with its fixes, tests and doc updates, and on 26 Dec the live page's redesign, its AI agent scenario and the shorter README. The evidence files record what was actually run.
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
  the reproducible release and audit fixes on 24 Dec 2026, and the live page's redesign and AI agent scenario on 26 Dec 2026.
- The commits were made as the work happened, with real timestamps. Nothing was backdated, amended or squashed.
- The dated evidence files in [docs/evidence/](docs/evidence/) (each records its run time in MUT) and
  [docs/evidence/commit-dates.txt](docs/evidence/commit-dates.txt) show when each check ran.

License: MIT (see LICENSE and NOTICE).
