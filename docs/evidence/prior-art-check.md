# Prior-art and upstream checks

## Initial check (16 Dec 2026, about 23:40 MUT, UTC+4)

These checks were made with web searches and HTTP requests from the build box. The status codes are the responses seen at that time.

### x402 (upstream spec, x402-foundation/x402, branch main)
| URL | HTTP | Meaning |
|---|---|---|
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture.md | 200 | An upstream `auth-capture` scheme exists. Its "Network binding" section links only an EVM binding. |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture_evm.md | 200 | EVM binding |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture_stellar.md | 404 | no Stellar binding of auth-capture on `main` |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture_svm.md | 404 | (no Solana binding either) |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/upto/scheme_upto_stellar.md | 404 | no Stellar binding of `upto` on `main` |
| https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_stellar.md | (search result) | x402 **does** support Stellar today with the `exact` scheme (fixed amount, no hold, void or refund) |

Other pages: the x402 v2 spec (https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md);
x402 on Stellar (https://developers.stellar.org/docs/build/agentic-payments/x402);
and the auth-capture v1.1 spec update (https://github.com/x402-foundation/x402/pull/3197).

### Auth-capture on EVM
- Base Commerce Payments Protocol, AuthCaptureEscrow: https://github.com/base/commerce-payments (authorize / capture / charge / void / reclaim / refund).
- Base engineering post, "the Commerce Payments Protocol powering Shopify": https://www.base.org/blog/commerce-payments-protocol
- Coinbase and Shopify, USDC on Base: https://www.coinbase.com/blog/coinbase-and-shopify-bring-usdc-payments-on-base-to-millions-of-merchants-worldwide and https://www.shopify.com/news/stablecoins-on-shopify
- Circle Refund Protocol (EVM; refunds, lockups, arbiter disputes): https://github.com/circlefin/refund-protocol

### Stellar escrows (nearest prior art)
- Trustless Work, a Soroban escrow platform with single- and multi-release escrows, milestones and disputes: https://docs.trustlesswork.com/trustless-work
- Other Stellar escrow projects are listed in the pre-window research: LumoraPay, Timi16/Hodl, SafeTrust, SecureFlow, FacilPay, FluxaPay and FranklinIV94 reserve_credit/capture.
  They were **not** re-checked on 16 Dec, and no links are given for them here.

## Addendum (18–19 Dec 2026, MUT, UTC+4)

A deeper check of open issues and pull requests in `x402-foundation/x402` and the wider Stellar ecosystem found prior art that the `main`-branch 404 check missed:

- **Upstream x402 Stellar `auth-capture` proposal (open, unmerged):**
  - Issue #4122, "[Feature]: auth-capture binding for Stellar (Soroban escrow)" (opened 3 Nov 2026, still open): https://github.com/x402-foundation/x402/issues/4122
  - PR #4124, "docs(specs): add auth-capture binding for Stellar" by `@enliven17` (opened 3 Nov 2026, reviewed 17 Nov 2026, still open and unmerged; `scheme_auth_capture_stellar.md` on `main` still returns HTTP 404 as of 18 Dec 2026): https://github.com/x402-foundation/x402/pull/4124
  - Draft spec on the author's branch: https://github.com/enliven17/x402/blob/feat/stellar-auth-capture/specs/schemes/auth-capture/scheme_auth_capture_stellar.md
  - The PR describes a testnet escrow deployment at `CCB3W5542IQIVWT3ZDTSQIN2LPRMVYLZ2KKQOJT2CTIIDDTYIQVHHCCI`.
  - Architectural differences from HoldCapture are documented in [docs/x402-auth-capture-stellar.md](../x402-auth-capture-stellar.md) and the README comparison table (on-chain receiver consent entries and separate `funder` in PR #4124 vs operator-only auth on capture/void and operator/receiver-funded refunds in HoldCapture).
- **Re-check, 24 Dec 2026:** PR #4124 is still open and unmerged (updated the same day; spec branch now `docs/stellar-auth-capture-spec`), and the file on `main` still returns 404. The author also has a TypeScript client, server and facilitator on https://github.com/enliven17/x402/tree/feat/stellar-auth-capture; per the PR, the contract repository is private.
- **Re-check, 26 Dec 2026:** PR #4124 is still open and unmerged (newest commits 17 Nov) and the file on `main` still returns 404.
- **Rail402 Stellar `upto` settlement contract:** https://docs.rail402.dev/reference/upto-contract (payer signs a cap, settlement authority charges once up to that cap; stateless, never holds funds, no partial capture, void, refund or reclaim).
- **Varial (formerly Freighter):** Freighter was rebranded to Varial in 2026; existing `@stellar/freighter-api` integrations continue to work unchanged (https://stellar.org/blog/foundation-news/freighter-is-now-varial, https://docs.varialwallet.com/).
- **Official Stellar testnet USDC SAC:** `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, 7 decimals), verified on Stellar testnet via `node demo.mjs --token usdc --check-token` ([testnet-usdc-check.txt](testnet-usdc-check.txt)). Source: https://developers.stellar.org/docs/build/agentic-payments/x402
