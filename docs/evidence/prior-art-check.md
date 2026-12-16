# Prior-art and upstream checks (16 Dec 2026, about 23:40 MUT, UTC+4)

These checks were made with web searches and HTTP requests from the build box. The status codes are the responses seen at that time.

## x402 (upstream spec, x402-foundation/x402, branch main)
| URL | HTTP | Meaning |
|---|---|---|
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture.md | 200 | An upstream `auth-capture` scheme exists. Its "Network binding" section links only an EVM binding. |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture_evm.md | 200 | EVM binding |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture_stellar.md | 404 | no Stellar binding of auth-capture upstream |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/auth-capture/scheme_auth_capture_svm.md | 404 | (no Solana binding either) |
| https://raw.githubusercontent.com/x402-foundation/x402/main/specs/schemes/upto/scheme_upto_stellar.md | 404 | no Stellar binding of `upto` |
| https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_stellar.md | (search result) | x402 **does** support Stellar today with the `exact` scheme (fixed amount, no hold, void or refund) |

Other pages: the x402 v2 spec (https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md);
x402 on Stellar (https://developers.stellar.org/docs/build/agentic-payments/x402);
and the auth-capture v1.1 spec update (https://github.com/x402-foundation/x402/pull/3197).
Our draft (docs/x402-auth-capture-stellar.md) follows the older v1.0 fee style. It has not been checked line by line against v1.1.

## Auth-capture on EVM
- Base Commerce Payments Protocol, AuthCaptureEscrow: https://github.com/base/commerce-payments (authorize / capture / charge / void / reclaim / refund).
- Base engineering post, "the Commerce Payments Protocol powering Shopify": https://www.base.org/blog/commerce-payments-protocol
- Coinbase and Shopify, USDC on Base: https://www.coinbase.com/blog/coinbase-and-shopify-bring-usdc-payments-on-base-to-millions-of-merchants-worldwide and https://www.shopify.com/news/stablecoins-on-shopify
- Circle Refund Protocol (EVM; refunds, lockups, arbiter disputes): https://github.com/circlefin/refund-protocol

## Stellar escrows (nearest prior art)
- Trustless Work, a Soroban escrow platform with single- and multi-release escrows, milestones and disputes: https://docs.trustlesswork.com/trustless-work
- Other Stellar escrow projects are listed in the pre-window research: LumoraPay, Timi16/Hodl, SafeTrust, SecureFlow, FacilPay, FluxaPay and FranklinIV94 reserve_credit/capture.
  They were **not** re-checked on 16 Dec, and no links are given for them here.
