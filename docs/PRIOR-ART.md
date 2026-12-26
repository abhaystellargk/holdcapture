# Prior art and comparison

HoldCapture does not claim to be first.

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

Sources and dates checked: [docs/evidence/prior-art-check.md](evidence/prior-art-check.md).
