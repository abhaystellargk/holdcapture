# HoldCapture: VERIFICATION

Every quality layer from the QA plan, with the evidence that it ran **in this repo**. Pass bars follow SPEC §16.
Evidence files live in `docs/evidence/`. Times are Mauritius time (MUT, UTC+4). A blank or "pending" row has not
been run on this repo yet; nothing here is copied from the pre-window spike.

| # | Layer | Command | Pass bar | Result | Evidence | Run at (MUT) |
|---|---|---|---|---|---|---|
| 1 | Format | `cargo fmt --all --check` | exit 0 | pending |  |  |
| 2 | Lint | `cargo clippy --all-targets -- -D warnings -W clippy::pedantic -A clippy::needless_pass_by_value` | exit 0; every other allow is justified in Cargo.toml [lints] | pending |  |  |
| 3 | Unit + snapshot tests | `cargo test --workspace` | all pass; ≥ 30 tests; test_snapshots/ committed with no unexpected diff | pending |  |  |
| 4 | Precise auth tests | part of #3 | payer tree must include the token `transfer` sub-invocation; each role's missing auth fails | pending |  |  |
| 5 | Property tests | `PROPTEST_CASES=256 cargo test props` | no failure; I1–I3 checked after every op | pending |  |  |
| 6 | Fuzzing | `cargo +nightly fuzz run ops -- -max_total_time=600` per QA run; one 1,800 s run on Day 12 | `cargo +nightly fuzz build` succeeds (catches a stale harness, re-review N2); 0 crashes; harness asserts I1–I3 and varies receiver/fee_receiver (incl. the contract) and fee bps | pending |  |  |
| 7 | Coverage | `cargo llvm-cov --fail-under-lines 95 --summary-only` | ≥ 95% lines on contract src | pending |  |  |
| 8 | Mutation testing | `cargo mutants --timeout 120 -j 3` (the budget test is behind `--features wasm-budget` so mutants can build) | 0 missed, except equivalents listed in docs/MUTANTS_TRIAGE.md | pending |  |  |
| 9 | Static analysis | `SCOUT_OFFLINE=1 cargo scout-audit --output-format md` | 0 critical/medium unfixed; every remaining finding triaged below | pending |  |  |
| 10 | WASM budget | `stellar contract build && cargo test --features wasm-budget --test budget -- --nocapture` | each op < 2,000,000 CPU instructions and < 4 MB memory | pending |  |  |
| 11 | WASM size | `stellar contract build` | "Wasm Size" < 32 KB (network limit 131,072) | pending |  |  |
| 12 | Testnet integration (one command) | `./demo.sh` | exit 0; expected = actual for every balance; every attack fails with its named error | pending |  |  |
| 13 | Testnet fees | part of #12 | authorize < 0.1 XLM, others < 0.01 XLM | pending |  |  |
| 14 | TS bindings | `stellar contract bindings typescript --wasm … --output-dir web/bindings --overwrite && (cd web/bindings && npm ci && npm run build)` | exit 0 | pending |  |  |
| 15 | Frontend build | `cd web && npm ci && npx vite build` | exit 0 | pending |  |  |
| 16 | Frontend e2e | `cd web && npx playwright test` (read-only explorer against a demo deployment) | all pass; timeline and typed error text shown | pending |  |  |
| 17 | Wallet (Freighter) | manual | all steps match | pending |  |  |
| 18 | Accessibility | part of #16 + checklist | every control reachable by keyboard and has an accessible name; status in aria-live | pending |  |  |
| 19 | CI | push → `.github/workflows/ci.yml` runs #1–3, 7, 11, 14, 15 | green on main | pending |  |  |
| 20 | Reproducible build | tag → release workflow | release WASM sha256 = deployed hash | pending |  |  |
| 21 | Independent review | as a user with **only Node ≥ 22.12** (no Rust, no stellar CLI): clone, `node demo.mjs`, `DEMO_OFFLINE=1 node demo.mjs` (also try on Windows if available) | all pass with no edits | pending |  |  |
| 22 | Secret scan | — | 0 hits | pending |  |  |
| 23 | Commit dates | `git log --format='%H %aI %cI'` | every author and committer date ≥ 2026-12-14T16:00:00Z | pending |  |  |
| 24 | Dependency advisories | `cargo audit` | no unignored advisories | pending |  |  |
| 25 | Prebuilt WASM hash | demo.sh preflight | hash equals wasm/SHA256SUMS | pending |  |  |
| — | Local network | — | — | pending |  |  |
| — | Formal verification | — | — | pending |  |  |

## Extra rows (stage 1)
| # | Layer | Command | Pass bar | Result | Evidence | Run at (MUT) |
|---|---|---|---|---|---|---|
| D1 | Day 1 auth gate (testnet) | `node client/day1-auth-gate.mjs` | payer signs only its own address-credential entry; that entry's tree is authorize → token transfer; operator is tx source and pays the fee | pending |  |  |
| D2 | Network settings snapshot | `stellar network settings --network testnet` | min_persistent_ttl / max_entry_ttl match .cargo/config.toml | pending |  |  |
