# Dependency audit (QA #21, part), 16 Dec 2026 22:34 MUT

Raw output: `audit-raw.txt` (cargo audit 0.23.0, advisory DB of 1,651 advisories fetched at run time) and `npm-audit.txt`.

| Lockfile | Tool | Result |
|---|---|---|
| Cargo.lock (workspace) | cargo audit | 2 vulnerabilities, 2 "unmaintained" warnings, all in test-only host crates (below) |
| fuzz/Cargo.lock | cargo audit | the same 2 + 2 (exit 1) |
| package-lock.json | npm audit | 0 vulnerabilities |
| web/bindings/package-lock.json | npm audit | 0 vulnerabilities |

## Triage
| Advisory | Crate | Pulled in by | In the deployed WASM? | Assessment |
|---|---|---|---|---|
| RUSTSEC-2026-0387 timing variability | crypto-bigint 0.5.5 | elliptic-curve → k256/p256 → soroban-env-host 30.0.1 | **No.** `cargo tree -i crypto-bigint@0.5.5 -e normal --target wasm32v1-none` prints nothing | soroban-env-host is the local test host (soroban-sdk `testutils`, dev-dependency). On chain, the validator's own host runs; our contract does not ship this code. No action; upstream bump expected in soroban-env-host. |
| RUSTSEC-2026-0620 AVX-512 scalar mult bug | curve25519-dalek 4.1.3 | ed25519-dalek 2.2.0 → soroban-env-host 30.0.1 | **No** (same check) | Same as above: test-host only. |
| RUSTSEC-2026-0543 unmaintained | chrono 0.4.46 | host/test tooling | No | Informational. |
| RUSTSEC-2024-0436 unmaintained | paste 1.0.15 | soroban-sdk macros (build time) | No runtime code | Informational. |

## 24 Dec 2026: can they be fixed?
Not yet. Checked on crates.io: soroban-env-host 30.0.1 is the newest release and still pulls in both crates.
- crypto-bigint is fixed from 0.7.6; elliptic-curve 0.13 (used by k256 and p256) needs 0.5.
- curve25519-dalek is fixed from 5.1.0; ed25519-dalek 2.2.0 needs 4.x. The advisory says 4.1.3 is affected only when built with a nightly
  compiler on a CPU with AVX-512. This project builds with stable 1.100.1, so the bug cannot occur here.

`.cargo/audit.toml` ignores exactly these two, and `.github/workflows/audit.yml` fails on any other vulnerability or if either crate
version enters the contract's dependency tree.

The contract's WASM dependency tree (`--target wasm32v1-none -e normal`) contains none of the flagged crates.
Earlier note: cargo-scout-audit's bundled advisory parser fails on RUSTSEC-2026-0323 (see scout.txt); cargo audit 0.23.0 parses the current DB fine.
