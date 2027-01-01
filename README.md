# HoldCapture

**An AI agent signs for at most $0.50, the job costs $0.137, and the other $0.363 comes back in seconds.**
Card-style holds for stablecoins on Stellar: a customer approves a maximum, pays only what is owed and gets the rest back. The money waits in escrow in a smart contract, with partial charges, refunds and a way out for the payer.

### ▶ [Run a live payment in your browser](https://abhaystellargk.github.io/holdcapture/) (testnet, one click, about 45 seconds, nothing to install)
The page opens on a hotel story. To see the agent payment above, choose **An AI agent pays by use**, then **Run demo payment**.

[<img src="docs/images/live-payment.png" width="640" alt="The live page after a payment: an AI agent's hold of 0.50, of which 0.137 is paid to the API and 0.363 is back with the agent, with balances read from the chain after each step">](https://abhaystellargk.github.io/holdcapture/)

Or [run every scenario and attack yourself](#how-to-run) with three commands; you need only Node.

**What is different from a plain transfer**
- **One signature** covers both the hold and the token pull. The operator sends the hold, the charges and the return, and pays their network fees.
- **No admin key** and no upgrade. Held money can go only to the payer, the receiver and the fee receiver the payer signed for.
- **The payer gets out alone.** If the operator disappears, the payer takes the hold back after a deadline.
- **Payments for APIs over x402** (a standard for paying over the web), in its hold-first, charge-later form (`auth-capture`). You can run the agent, the metered API and the payment service (facilitator).
- **An adapter for the other Stellar proposal**, [x402 PR #4124](https://github.com/x402-foundation/x402/pull/4124) (escrow flow only).

> **Status:** Stellar Hacks: Full Orbit entry. **Testnet only, unaudited.** Not the first or only auth-capture proposal for Stellar: see [prior art](#prior-art-no-claim-of-being-first).
> Every claim is tracked in [docs/VERIFICATION.md](docs/VERIFICATION.md), including what failed or was not tested. CI rebuilt the [v0.2.0 release](https://github.com/abhaystellargk/holdcapture/releases/tag/v0.2.0) WASM with the same hash as the deployed one.

## Who it is for
| Buyer | Problem today | With a hold |
|---|---|---|
| **API seller**, billing agents by use | The cost is known only after the job ran, so someone takes the risk | Hold 0.50, do the job, charge 0.137, return 0.363 ([paid API in the quickstart](docs/QUICKSTART.md#bill-any-api-by-usage-x402)) |
| **Hotel**, rental or fuel | A plain stablecoin transfer has no hold, partial charge or release | Hold 100, charge 63.20 at checkout, return 36.80 |
| **Marketplace** or payment provider | The buyer has to trust the platform with the money | Seller and fee limit are signed by the buyer, refunds have a window, one hold per seller |

Demand on Stellar is unproven. The pattern is proven elsewhere: the same authorize and capture flow [powers Shopify's USDC checkout on Base](https://www.base.org/blog/commerce-payments-protocol).

## Risk and cost
**What an agent risks.** The contract enforces what the agent signed: the maximum, the receiver, the token, the fee limit and the deadlines. Before signing, the agent code also refuses a hold that is above its own limit, in another token, on another contract or locked for too long. The contract applies its limits to each hold and has no total budget across holds; the agent code can keep one itself (`createBudget`), which binds only an agent that uses it. The live page's agent story shows both: the contract refuses a charge above the hold, and the agent refuses to sign a bigger one.

**Toward pay per token.** A hold can be captured in parts, so an API can charge in steps while it works. Each charge is a transaction (about 5 s and 0.0014 XLM), so it suits batches of tokens, not single ones, and no token meter is included.

**Fees.** Hold, charge and return cost 0.06 to 0.12 XLM together with a 30-day refund window, measured on testnet ([16 Dec](docs/evidence/fees.md), [1 Jan](docs/evidence/demo-run-17-cleanclone.txt); storage rent varies). That is about one US cent or less at $0.11 per XLM (30 Dec 2026), whatever the amount. A US card payment at [Stripe's list price](https://stripe.com/pricing), 2.9% + $0.30, costs $2.13 on $63.20. That price also covers processing and disputes, which HoldCapture does not.

## Build with it
`npm install github:abhaystellargk/holdcapture` ([quickstart](docs/QUICKSTART.md))
```js
const holds = await connectHolds({ operator, token });              // shared testnet contract, nothing to deploy
const request = await holds.request({ payer, receiver, amount: '100' });
const authorization = await signHold(request, wallet, { token, maxAmount: '100' });   // on the customer's device
const hold = await holds.place(request, authorization);
await holds.settle(hold, '63.20');                                  // charge 63.20, return 36.80
```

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
node demo.mjs        # 3 to 4 minutes
```

It runs five scenes on testnet: a hotel hold, a refund, an abandoned hold, attacks that must fail, and an AI agent paying a metered API over x402.
It ends with expected and actual balances and `RESULT: PASS`. Exit code **0** means every check passed, **1** a check failed, **2** a network or setup problem.

| Also | Command |
|---|---|
| Tests only, no network. Runs the Rust tests too if you have Rust; they need `cargo fetch` once first | `node demo.mjs --offline` |
| x402 agent, API and facilitator as separate servers | `npm run x402:check` |
| The same against the other Stellar proposal's contract | `npm run x402:pr4124` |
| Developer kit against testnet | `npm run sdk:check` |

`package.json` overrides `axios` to 1.22.0 because Stellar SDK 17.5.0 pins 1.20.0, which `npm audit` flags as a high-severity risk.

Options, server settings, official testnet USDC, fees and Rust checks: [docs/RUNNING.md](docs/RUNNING.md).

### Verify on testnet
**Shared contract**, used by the live page and the developer kit: [`CCZI6U6XRTBA5PE4N64EDEQ5JWMWROWGFALOQ5S3DIPKPUUUBZ5LTBLV`](https://stellar.expert/explorer/testnet/contract/CCZI6U6XRTBA5PE4N64EDEQ5JWMWROWGFALOQ5S3DIPKPUUUBZ5LTBLV).
It runs the same WASM; the kit checks the hash before using it.

**With Circle's testnet EURC** on the shared contract (1 Jan 2027, `node scripts/eurc-payment.mjs`, [evidence](docs/evidence/eurc-01jan.txt)): [5.00 held](https://stellar.expert/explorer/testnet/tx/e4a50e5ec5cb5eaf078bee147beb31886f229f0653e6df252949245c4eecdafe), [3.00 charged](https://stellar.expert/explorer/testnet/tx/def9374dfae9f8f6a5c810c318e387026315755ded3abaa1b775d9f55cf09c66), [2.00 returned](https://stellar.expert/explorer/testnet/tx/f77cbec8ef68478a37a98364eb9730cc241e964bcc4310a69f3b4e66cb64c9df).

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
| Code quality | Immutable intent, typed errors 1–21, 67 Rust tests + 64 Node tests, property tests, 30-min fuzzing (47,668 runs / 0 crashes), 98.71% coverage, 0 missed mutants, Scout clean, WASM budget | VERIFICATION #1–11, #22–25; docs/evidence/test-v2.txt, proptest.txt, fuzz-1800s.txt, coverage-v2.txt, mutants-v4.txt, scout-report-v2.md, budget-v2.txt, check-v5.txt |

## Limitations
- **Testnet only and unaudited.** Do not use it with real money.
- The payer trusts the operator up to the signed maximum. The contract limits how much is taken and who gets it, but cannot judge whether the room or the job was delivered.
- The x402 binding is an unofficial draft. HoldCapture's own format is **not interoperable** with the open upstream proposal; an adapter supports that proposal's escrow flow only.
- A paid job takes about 15 s: hold, charge and return are three transactions.
- The payer needs a small XLM balance and a token trustline. A token issuer can freeze or claw back funds.
- The generated TypeScript bindings in `web/bindings` pin `@stellar/stellar-sdk` ^16.0.1, while the client and the live page use 17.5.0.
- The real Varial (formerly Freighter) extension passed a [manual test](docs/freighter-manual-test.md) in Edge on Windows only.
- **Not tested:** VoiceOver, and use by a blind person.

The full list, the attack table and the security checks: [docs/SECURITY.md](docs/SECURITY.md).

## Prior art (no claim of being first)
The lifecycle follows Base's [Commerce Payments Protocol](https://github.com/base/commerce-payments) and Circle's [Refund Protocol](https://github.com/circlefin/refund-protocol), both on EVM.
On Stellar, an open upstream proposal by another developer, [x402 PR #4124](https://github.com/x402-foundation/x402/pull/4124) (unmerged on 1 Jan 2027), also brings `auth-capture` to Soroban, with its own contract on testnet.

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
| `scripts/` | check, wasm-check, bindings, qa-long, deploy-paths, archive-restore and parallel-payment checks, hosted-page snapshot, EURC payment, secret scan |
| `docs/` | quickstart, running, security, prior art, VERIFICATION, x402 Stellar draft binding, Varial (formerly Freighter) manual test, evidence |

## Disclosure
- **AI assistance:** this entry was built with substantial help from AI coding assistants, directed and reviewed by Abhay R.
  Grok Bot wrote most of the code, tests and docs to his specification. From 23 Dec 2026, Claude (Claude Code, by Anthropic)
  also contributed: the x402 payment-rule fixes and their tests, CI and release workflows, Windows offline mode, and on 24 Dec an audit with its fixes, tests and doc updates, and on 26 Dec the live page's redesign, its AI agent scenario and the shorter README, and on 30 Dec the retries on a busy network, the live page's result view and the README's opening, and on 1 Jan the live page's over-limit tries for the agent, the EURC payment script, a review that fixed how the developer kit reads the customer's limit, the customer's lock-time limit, the optional agent budget, the live page's dark design, drawing and logo, and README wording. The evidence files record what was actually run.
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
  the reproducible release and audit fixes on 24 Dec 2026, the live page's redesign and AI agent scenario on 26 Dec 2026, retries on a busy network on 30 Dec 2026, and the agent's over-limit tries, an EURC payment, the lock-time limit, the agent budget and the dark design on 1 Jan 2027.
- The commits were made as the work happened, with real timestamps. Nothing was backdated, amended or squashed.
- The dated evidence files in [docs/evidence/](docs/evidence/) (each records its run time in MUT) and
  [docs/evidence/commit-dates.txt](docs/evidence/commit-dates.txt) show when each check ran.

License: MIT (see LICENSE and NOTICE).
