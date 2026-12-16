# x402 "auth-capture" scheme: Stellar (Soroban) binding (DRAFT)

> **Status: unofficial draft.** It has not been reviewed by the x402 maintainers and has not been interop-tested with any other implementation.
> There is **no standalone server or CLI**: the modules in `x402/` are libraries, started and exercised only inside Scene E of `node demo.mjs`.
> It mirrors the EVM auth-capture binding's flow. The reference code in this repo is `x402/` (facilitator, meter API, agent), and it is exercised by Scene E of `node demo.mjs` on testnet.

## 1. Flow
```
agent ──GET /job──────────────────────────────▶ resource server (meter API)
agent ◀─402 + PAYMENT-REQUIRED (accepts[auth-capture])──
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
    "paymentFlow": "authorization",    // or "escrow"-style charge (authorize + capture in one call)
    "contractId": "C...HoldCapture",
    "operator": "G...facilitator operator",
    "preApprovalDeadline": "<unix s>", "captureDeadline": "<unix s>", "refundDeadline": "<unix s>",
    "minFeeBps": 0, "maxFeeBps": 100, "feeReceiver": "G...",
    "pricePerUnit": "137000"           // informational, resource-specific
  }
}
```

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
- **GET /supported** returns `{ kinds: [{ x402Version: 2, scheme: "auth-capture", network: "stellar:testnet", extra: { contractId, operator } }] }`.
- **POST /verify** `{ paymentPayload, paymentRequirements }` returns `{ isValid, invalidReason?, payer? }`. Checks, in order:
  1. version, scheme and network; `accepted` amount, asset and payTo equal the requirements; the contract and operator are this facilitator's;
  2. business terms: paymentInfo.operator, receiver = payTo, token = asset, hold ≤ amount and ≤ max_amount, fee bounds and fee receiver, capture and refund deadlines equal `extra`;
  3. the entry has address credentials for paymentInfo.payer, and its signature expiry ledger is in the future;
  4. **exact-invocation check:** the facilitator simulates `authorize(paymentInfo, amount)` in recording mode. The recorded payer invocation tree (authorize → token.transfer(payer, contract, amount)) must be byte-identical (XDR) to the signed entry's `rootInvocation`. Any change to paymentInfo or amount after signing fails here;
  5. enforce-mode simulation with the signed entry attached, which checks the signature, the nonce and the contract rules (e.g. `AlreadyCollected`).
- **POST /settle**: the same checks, then the facilitator submits the operator-source transaction carrying `[operator source-account entry, payer entry]`. It returns `{ success, transaction, network, payer, extensions: { paymentId, held, fee, rent } }`.
- **Extension, POST /capture** `{ paymentInfo, amount, feeBps }` and **POST /void** `{ paymentInfo }`: operator actions after settle. They are not part of the x402 core spec.

## 6. Fees: difference from the EVM binding
The EVM binding's v1.1 escrow passes an absolute `feeAmount` to charge/capture, bounded by min/max bps; its v1.0 escrow takes `uint16 feeBps`.
This binding follows the **v1.0 style**: the payer signs `min_fee_bps..max_fee_bps` and a fee receiver, and the operator picks `fee_bps` at capture.
Fees use a cumulative floor (total fee = floor(Σ amount×bps / 10,000)), so they never exceed the chosen bps over split captures.

## 7. Security properties (each one exercised in Scene E or Scene D)
| Attack | Outcome |
|---|---|
| change paymentInfo after signing (e.g. salt) | /verify: entry does not authorize exactly this call → 402 |
| swap the receiver | /verify: receiver differs from payTo → 402 |
| replay a settled PAYMENT-SIGNATURE | rejected on chain: `AlreadyCollected (1)`. A literal nonce replay is rejected by the host with `Error(Auth, ExistingValue)` (Scene D) |
| capture more than the hold | contract: `ExceedsCapturable (9)` |
| resource priced above the maximum hold | meter API refuses before any hold (400) |
| operator disappears | the payer reclaims after `captureDeadline` (Scene C) |

## 8. Known gaps
- No interop testing. No `exact`-scheme fallback. The facilitator has no persistence or rate limiting. Requirement matching in the meter API is in-memory.
- The agent must be able to simulate (it needs RPC access) to build its entry.
- Testnet only.
