# x402 "auth-capture" scheme: Stellar (Soroban) binding (DRAFT)

> **Status: unofficial draft.** It has not been reviewed by the x402 maintainers and HoldCapture's own format has not been interop-tested with any other implementation (for the PR #4124 format, see §6).
> **Upstream context:** `specs/schemes/auth-capture/scheme_auth_capture_stellar.md` on `x402-foundation/x402` `main` still returns 404 (checked 1 Jan 2027),
> but an open, unmerged upstream proposal exists: [issue #4122](https://github.com/x402-foundation/x402/issues/4122) and
> [PR #4124](https://github.com/x402-foundation/x402/pull/4124) (opened 3 Nov 2026, reviewed 17 Nov 2026). See §6 below for the exact differences.
>
> **Runnable services:** `npm run facilitator` (`x402/facilitator-server.mjs`) and `npm run meter-api` (`x402/meter-api-server.mjs`) run as standalone HTTP servers on Stellar testnet,
> and the same library modules are exercised end-to-end inside Scene E of `node demo.mjs`.

## 1. Flow
```
agent ──GET /job──────────────────────────────▶ resource server (meter API)
agent ◀─402 + PAYMENT-REQUIRED (accepts[auth-capture, paymentFlow="escrow"])──
agent: build PaymentInfo, simulate authorize(info, hold), sign ONLY its own SorobanAuthorizationEntry
agent ──GET /job + PAYMENT-SIGNATURE (payload)─▶ resource server ──/verify, /settle──▶ facilitator ──authorize tx──▶ Soroban
                                                 resource server runs the job, then ──/capture(actual)── and ──/void── ▶ facilitator
agent ◀─200 + PAYMENT-RESPONSE (settle tx, capture tx, void tx)──
```
The facilitator holds the **operator** key. It is the transaction source and pays every fee. The payer's single signature covers both the contract call and the token pull into escrow, because the SAC `transfer` is a sub-invocation of `authorize` in the payer's auth tree.

## 2. Transport (x402 v2 HTTP)
| Header | Direction | Content |
|---|---|---|
| `PAYMENT-REQUIRED` | 402 response | base64(JSON PaymentRequired) |
| `PAYMENT-SIGNATURE` | client retry | base64(JSON PaymentPayload) |
| `PAYMENT-RESPONSE` | success response | base64(JSON SettlementResponse) |

The legacy `X-PAYMENT` header (v1) is not used.

## 3. PaymentRequirements (`accepts[]` entry)
```json
{
  "scheme": "auth-capture",
  "network": "stellar:testnet",
  "amount": "5000000",                 // maximum hold, token base units (7 decimals: 0.50)
  "asset": "C...token contract id",
  "payTo": "G...receiver",
  "maxTimeoutSeconds": 300,
  "extra": {
    "paymentFlow": "escrow",           // "escrow" = authorize hold -> capture/void; ("authorization" = one-shot charge, not used by this facilitator)
    "contractId": "C...HoldCapture",
    "operator": "G...facilitator operator",
    "preApprovalDeadline": "<unix s>", "captureDeadline": "<unix s>", "refundDeadline": "<unix s>",
    "minFeeBps": 0, "maxFeeBps": 100, "feeReceiver": "G...",
    "pricePerUnit": "137000"           // informational, resource-specific
  }
}
```
Per upstream x402 `auth-capture` v1.1 (`scheme_auth_capture.md`), `paymentFlow: "escrow"` means `settle (authorize) → resource → settle (capture/void)`, whereas `"authorization"` means `verify → resource → settle (charge)` with no hold. This facilitator only settles `"escrow"` holds and rejects `"authorization"`, or a missing `paymentFlow`, at `/verify`.

## 4. PaymentPayload (`PAYMENT-SIGNATURE`)
```json
{
  "x402Version": 2,
  "accepted": { ...the PaymentRequirements chosen... },
  "payload": {
    "paymentInfo": { "operator": "G..", "payer": "G..", "receiver": "G..", "token": "C..",
                     "max_amount": "5000000", "pre_approval_expiry": "..", "authorization_expiry": "..",
                     "refund_expiry": "..", "min_fee_bps": 0, "max_fee_bps": 100, "fee_receiver": "G..", "salt": ".." },
    "amount": "5000000",
    "authorizationEntry": "<base64 XDR SorobanAuthorizationEntry, address credentials of the payer, signed>"
  }
}
```
Integers are decimal strings. `paymentInfo` is exactly the contract's `PaymentInfo` struct, and every field feeds the on-chain payment id.

## 5. Facilitator
- **GET /health** returns `{ ok: true, scheme, network, contractId, operator }`.
- **GET /supported** returns `{ kinds: [{ x402Version: 2, scheme: "auth-capture", network: "stellar:testnet", extra: { contractId, operator, paymentFlow: "escrow" } }] }`.
- **POST /verify** `{ paymentPayload, paymentRequirements }` returns `{ isValid, invalidReason?, payer? }`. Checks, in order:
  1. version, scheme, network and `paymentFlow`; this facilitator requires `paymentFlow: "escrow"` in both the requirements and `accepted.extra`, and rejects a missing or different value (upstream v1.1 defaults an omitted `paymentFlow` to `"escrow"`; this facilitator is stricter, and its own meter API always sends `"escrow"`); `accepted` amount, asset and payTo equal the requirements; the contract and operator are this facilitator's;
  2. business terms: paymentInfo.operator, receiver = payTo, token = asset, hold = amount (the full required amount) and ≤ max_amount, fee bounds and fee receiver, pre-approval, capture and refund deadlines equal `extra`;
  3. the entry has address credentials for paymentInfo.payer, and its signature expiry ledger is in the future;
  4. **exact-invocation check:** the facilitator simulates `authorize(paymentInfo, amount)` in recording mode. The recorded payer invocation tree (authorize → token.transfer(payer, contract, amount)) must be byte-identical (XDR) to the signed entry's `rootInvocation`. Any change to paymentInfo or amount after signing fails here;
  5. enforce-mode simulation with the signed entry attached, which checks the signature, the nonce and the contract rules (e.g. `AlreadyCollected`).
- **POST /settle**: the same checks, then the facilitator submits the operator-source transaction carrying `[operator source-account entry, payer entry]`. It returns `{ success, transaction, network, payer, extensions: { paymentId, held, fee, rent } }`.
- **Extension, POST /capture** `{ paymentInfo, amount, feeBps }` and **POST /void** `{ paymentInfo }`: operator actions after settle. They are not part of the x402 core spec. When `FACILITATOR_TOKEN` is set, both require `Authorization: Bearer <token>` (401 otherwise), and the meter API sends it when it has the same variable. The standalone facilitator refuses to start on a non-loopback `HOST` without a token.
- **Several payments at a time:** an account can have one transaction in flight, so the facilitator can send from several accounts (`client/lanes.mjs`, `FACILITATOR_LANES`). The operator signs its own auth entry for each action, so the contract's rules are unchanged; the extra accounts only pay network fees. Calls for the same payment stay in order. If the outcome of a settle is unknown (for example a timeout), the answer carries `uncertain: true` and the meter API tries to void the hold.
- **Agent limits:** `x402/agent.mjs` refuses to sign unless the caller sets `{ asset, maxAmount }`. It also checks the contract, how long the hold can stay locked (`maxLockSeconds`, default one day), can keep a total across payments (`budget`, optional, client side only), and checks that the auth entry is exactly `authorize` → `token.transfer`.
- **Lifecycle through `POST /settle`:** `{ paymentPayload: { x402Version: 2, payload: { type: "capture", paymentInfo, amount, feeBps, voidRemainder } }, paymentRequirements }`, or `type: "void"`. Same token rule as `/capture` and `/void`. Scene E voids its second hold this way.
- **Meter API delivery rule:** the job result is returned only if the capture succeeded. If capture fails, the response is HTTP 500 without the result and the server still voids the hold.

## 6. Differences from upstream EVM v1.1 and open Stellar PR #4124
- **Fees:** Upstream EVM v1.1 and PR #4124 pass an absolute `feeAmount` to `charge`/`capture`, bounded by min/max bps. HoldCapture follows the v1.0 style: the payer signs `min_fee_bps..max_fee_bps` and `fee_receiver`, and the operator picks `fee_bps` at capture. Fees use a cumulative floor (`total fee = floor(Σ amount×bps / 10,000)`) stored in `PaymentState`, so split captures never exceed the chosen bps.
- **Server consent on lifecycle ops:** PR #4124 requires an on-chain `receiver_authorizer` (or `payTo`) Soroban auth entry on every `charge`, `capture`, `void` and `refund`, and uses a separate `funder` address for refunds. HoldCapture requires only `operator.require_auth()` on `capture` and `void_hold` (no second receiver auth entry), and allows either `operator` or `receiver` to fund and authorize `refund`.
- **Lifecycle transport:** Upstream v1.1 and PR #4124 route `capture`, `void` and `refund` through `POST /settle` with `payload.type`, and support sync capture-and-void via `voidRemainder`. HoldCapture accepts `payload.type` `"capture"` (with `voidRemainder`) and `"void"` on `POST /settle` as well, and keeps `POST /capture` and `POST /void` as plain calls. Only the call shape matches: our payload carries `feeBps`, not `feeAmount`; there is no `consentEntry`; `voidRemainder` sends a second transaction; and `refund` is not relayed. The two formats are **not interoperable**.
- **Support for the PR #4124 format:** `x402/pr4124.mjs` implements that proposal's escrow flow next to ours, for the agent, the resource server and the facilitator, against its own testnet contract `CCB3W554…HCCI` (WASM hash pinned). The meter API then lists both formats in `accepts`, and the consent entry is signed by the receiver. `npm run x402:pr4124` checks it on testnet. Not covered: `paymentFlow: "authorization"` (`charge`), `refund`, and the spec's check of simulated balance changes; it was not run against the proposal's TypeScript packages.

## 7. Security properties (exercised in Scene E, Scene D or, where noted, unit tests)
| Attack | Outcome |
|---|---|
| change paymentInfo after signing (e.g. salt) | /verify: entry does not authorize exactly this call → 402 |
| swap the receiver | /verify: receiver differs from payTo → 402 |
| sign a hold smaller than the required amount | /verify: hold amount must equal the required amount → 402 (unit test, `client/x402-security.test.mjs`) |
| sign a later pre-approval deadline, to place the hold too late to capture | /verify: deadlines differ from the requirements → 402 (unit test) |
| capture fails after the hold is placed | meter API withholds the result (unit test) |
| replay a settled PAYMENT-SIGNATURE | rejected on chain: `AlreadyCollected (1)`. A literal nonce replay is rejected by the host with `Error(Auth, ExistingValue)` (Scene D) |
| server asks the agent for more than its limit, another token or a long lock | agent refuses to sign (unit test, `client/x402-robustness.test.mjs`) |
| request body over 64 kB | 413 (unit test) |
| capture more than the hold | contract: `ExceedsCapturable (9)` |
| resource priced above the maximum hold | meter API refuses before any hold (400) |
| operator disappears | the payer reclaims after `captureDeadline` (Scene C) |

## 8. Known gaps
- Interop with PR #4124 is tested against its contract, not against its TypeScript packages. No `exact`-scheme fallback. The facilitator has no persistence or rate limiting. Without `FACILITATOR_TOKEN` (the loopback default), any local process can call `/capture` and `/void`; `/verify` and `/settle` are always open, so an exposed facilitator can be made to spend operator fees. Requirement matching in the meter API is in-memory.
- The agent must be able to simulate (it needs RPC access) to build its entry.
- Testnet only.
