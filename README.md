# HoldCapture

Card-style **holds** for stablecoins on Stellar (Soroban). A payer authorises up to X; the operator
(merchant, hotel, API provider or AI agent server) captures what was actually owed, in one or more
partial captures, and voids the rest back to the payer. Refunds are possible inside a window, and if the
operator disappears the payer reclaims the hold after a deadline. Held funds can only go to the payer,
the receiver and the fee receiver that the payer signed for.

> **Status: work in progress (stage 1 of the Stellar Hacks: Full Orbit build).** The contract and its
> test suite are in `contracts/hold_capture`. The Node demo (`node demo.mjs`), client library, x402
> binding and explorer are not built yet. Testnet only, unaudited.

## What is here now
| Path | What |
|---|---|
| `contracts/hold_capture/src/lib.rs` | the contract: `authorize`, `charge`, `capture`, `void_hold`, `reclaim`, `refund`, `payment_id`, `get_state` |
| `contracts/hold_capture/src/test*.rs` | unit, auth, invariant, adversarial-review and property tests |
| `fuzz/` | cargo-fuzz harness (nightly) asserting the conservation invariants |
| `client/day1-auth-gate.mjs` | testnet check that the payer signs only its own auth entry and the operator pays the fees |
| `docs/VERIFICATION.md` | every quality check with its evidence file (`docs/evidence/`) |

## Rust checks (optional for judges)
```
export RUSTUP_TOOLCHAIN=stable        # Rust 1.100.1, target wasm32v1-none
cargo fmt --all --check
cargo clippy --all-targets -- -D warnings
cargo test
stellar contract build                # stellar CLI 30.0.1
```

Design research and throwaway feasibility spikes were done before 14 Dec and are not part of this repo;
all repository code was written during the submission period.

License: MIT (see LICENSE and NOTICE).
