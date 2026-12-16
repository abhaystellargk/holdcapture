# HoldCapture

Card-style **holds** for stablecoins on Stellar (Soroban). A payer authorises up to X; the operator
(merchant, hotel, API provider or AI agent server) captures what was actually owed, in one or more
partial captures, and voids the rest back to the payer. Refunds are possible inside a window, and if the
operator disappears the payer reclaims the hold after a deadline. Held funds can only go to the payer,
the receiver and the fee receiver that the payer signed for.

> **Status: work in progress (Stellar Hacks: Full Orbit).** Contract, Node client and the testnet demo
> (scenes A–D) work. The x402 binding and the explorer are not built yet. Testnet only, unaudited.

## How to run
You need **Node.js 22.12 or newer** and internet access to Stellar testnet. No Rust, no stellar CLI, no
accounts, no keys: every run makes new testnet accounts with Friendbot and deploys a new contract.

```
git clone <this repo> holdcapture && cd holdcapture
npm ci
node demo.mjs            # or ./demo.sh ; about 3-4 minutes
```

What you should see: setup (5 Friendbot accounts, a test dollar "TUSDC", deploy), then scenes
A (hotel hold: authorize 100, capture 63.20 at 1%, void the rest, plus a one-shot charge),
B (refund), C (abandoned hold: a 45-second countdown, late capture fails, payer reclaims) and
D (attacks, each must fail). Every transaction prints a stellar.expert link. The run ends with an
expected-vs-actual balance table, the attack table, the fees per operation and the one-off deploy cost,
and `RESULT: PASS`.

Exit code: **0** all checks passed, **1** a balance or attack check failed, **2** setup or network problem.

Options:
- `node demo.mjs --fast` uses a 20-second countdown in scene C.
- `DEMO_OFFLINE=1 node demo.mjs` runs without network: the Node tests, plus the Rust tests if `cargo` is installed.
- Other endpoints: `RPC_URL`, `HORIZON_URL`, `FRIENDBOT_URL` (defaults are the public testnet ones).

The demo uses the committed `wasm/hold_capture.wasm` and refuses to run if its sha256 differs from
`wasm/SHA256SUMS`. Keys exist only in memory for the length of the run. Public ids and tx hashes of the
last run go to `deployments/latest.json` (git-ignored).

## What is here
| Path | What |
|---|---|
| `contracts/hold_capture/src/lib.rs` | the contract: `authorize`, `charge`, `capture`, `void_hold`, `reclaim`, `refund`, `payment_id`, `get_state` |
| `contracts/hold_capture/src/test*.rs` | unit, auth, invariant, adversarial-review and property tests |
| `wasm/` | prebuilt contract and its SHA256SUMS |
| `client/` | Node client: payer signs only its own auth entry, operator submits and pays; deploy; demo; Node tests |
| `fuzz/` | cargo-fuzz harness (nightly) asserting the conservation invariants |
| `web/bindings/` | TypeScript bindings generated from the WASM (`stellar contract bindings typescript`) |
| `docs/VERIFICATION.md` | every quality check with its evidence file (`docs/evidence/`) |

## Fees in one paragraph
The operator pays every fee; the payer pays none (the demo checks the payer's XLM balance is unchanged).
A Soroban fee is execution plus **storage rent**. Rent keeps each hold record alive until its refund
deadline (plus one day), so an authorize with a 30-day refund window costs about 0.1 XLM on testnet and one
with a short window about 0.012 XLM; execution alone is about 0.002 XLM per operation. The deploy step also
pays, once, the rent to keep the contract code and instance alive for 31 days; the demo shows that
separately. Measured numbers: `docs/evidence/fees.md`.

## Optional checks (need Rust)
```
npm run check            # cargo fmt --check, clippy (pedantic, -D warnings), cargo test, Node tests, secret scan
npm run wasm-check       # rebuild with stellar CLI 30.0.1 and compare with wasm/SHA256SUMS
```
Toolchain used: Rust stable 1.100.1, target wasm32v1-none, stellar CLI 30.0.1, Node 24.

Design research and throwaway feasibility spikes were done before 14 Dec and are not part of this repo;
all repository code was written during the submission period.

License: MIT (see LICENSE and NOTICE).
