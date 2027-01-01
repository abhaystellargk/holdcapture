# Security notes and limitations

Stellar **testnet only, unaudited**.

## Attacks the demo runs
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

## Limitations
- The payer trusts the operator up to the signed maximum: the contract limits how much can be captured and who receives it, but cannot judge
  whether the goods or the job were delivered. Refunds need the operator or the receiver to act.
- The customer's own limit in `signHold` is read with the customer's own token decimals (7 unless given). Until 1 Jan 2027 it used the decimals sent in the request; fixed, with a test in `client/sdk.test.mjs`.
- A hold stays locked until its capture deadline unless the operator releases it. The x402 agent refuses locks over a day; `signHold` leaves this to the customer, who sees `captureBy` in `describeRequest`.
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
- The explorer's JavaScript bundle is about 690 kB (149 kB gzipped), mostly the Stellar SDK. Vite warns about this; it was not code-split.
- The explorer's content security policy is a `<meta>` tag, so `frame-ancestors` cannot be enforced there.
- `cargo audit` reports two advisories (crypto-bigint 0.5.5, curve25519-dalek 4.1.3) and two "unmaintained" warnings.
  All of them are in the local Soroban **test host** only, not in the deployed WASM's dependency tree.
  No fix is available yet: the newest `soroban-env-host` (30.0.1) still needs both versions.
  Triage: [docs/evidence/audit.md](evidence/audit.md); [audit.yml](../.github/workflows/audit.yml) fails on any other advisory. `npm audit` reports 0 vulnerabilities (24 Dec),
  with `axios` and `semver` pinned to patched versions through `overrides`, because the Stellar packages request older ones.

**Archived code restore:** a probe WASM left to expire was restored on testnet on 24 Dec, followed by a contract creation and
extension. This was checked on-chain afterwards; see [docs/VERIFICATION.md](VERIFICATION.md) row D5.

### Not tested or only partly tested (stated plainly)
- **Varial (formerly Freighter).** The wallet path in demo mode passes with a stand-in wallet (`web/e2e/wallet.spec.ts`) and, on 29 Dec, with the real extension by hand (Varial 5.55.0, Edge, Windows 11;
  [docs/freighter-manual-test.md](freighter-manual-test.md)). Other browsers with the real extension were not tried.
- **Screen readers.** NVDA reads the page (automated run, 24 Dec, [docs/evidence/platforms-24dec.txt](evidence/platforms-24dec.txt)). VoiceOver gave no result (on 25 Dec the automated run never reached the page), and no blind user has tried the page.
- **Safari.** Safari 27.2 on macOS completed a demo payment on the live page (25 Dec, [docs/evidence/platforms-25dec.txt](evidence/platforms-25dec.txt)); the wallet path was not tried in it. The full browser suite runs in Playwright's WebKit and passes, except two keyboard tests that are skipped because WebKit does not move focus to links with Tab by default.
- **Other operating systems and machines.** Runs up to 19 Dec were on one Linux box, including the "clean clone" runs with only
  node, npm and git on PATH. On 23 Dec the Node tests, offline mode, `npm run x402:check` and `node demo.mjs --fast` passed on a
  Windows 11 laptop without Rust, and on 24 Dec from a clean clone too. On 24 Dec a clean clone also passed on a GitHub Windows machine, and on 25 Dec on a GitHub Mac (Intel, macOS 15).
