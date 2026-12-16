# HoldCapture: VERIFICATION

Every quality layer from the QA plan, with the evidence that it ran **in this repo**. Pass bars follow SPEC §16.
Evidence files live in `docs/evidence/`. Times are Mauritius time (MUT, UTC+4). A blank or "pending" row has not
been run on this repo yet; nothing here is copied from the pre-window spike.

| # | Layer | Command | Pass bar | Result | Evidence | Run at (MUT) |
|---|---|---|---|---|---|---|
| 1 | Format | `cargo fmt --all --check` | exit 0 | PASS (exit 0) | docs/evidence/fmt.txt | 16 Dec 22:11 |
| 2 | Lint | `cargo clippy --all-targets -- -D warnings -W clippy::pedantic -A clippy::needless_pass_by_value` | exit 0; every other allow is justified in Cargo.toml [lints] | PASS: pedantic command exit 0 (also with --features wasm-budget, and default -D warnings). Allows are justified in source: doc_markdown, missing_errors_doc (lib.rs), many_single_char_names (test.rs) | docs/evidence/clippy.txt | 16 Dec 22:11 |
| 3 | Unit + snapshot tests | `cargo test --workspace` | all pass; ≥ 30 tests; test_snapshots/ committed with no unexpected diff | PASS: 67 tests, 0 failed (incl. r1–r9, A1–A8 + A1-control, T1–T2); test_snapshots/ committed | docs/evidence/test.txt | 16 Dec 22:12 |
| 4 | Precise auth tests | part of #3 | payer tree must include the token `transfer` sub-invocation; each role's missing auth fails | PASS: t25–t29 + t26b (payer tree must contain token transfer; exact env.auths() trees for authorize and charge) | docs/evidence/test.txt | 16 Dec 22:12 |
| 5 | Property tests | `PROPTEST_CASES=256 cargo test props` | no failure; I1–I3 checked after every op | PASS: 1,024 cases (also 256 in the main run); 4 payments incl. self-address party, 2nd token, payer == operator; I1–I3 + I7 after every op | docs/evidence/proptest.txt | 16 Dec 22:16 |
| 6 | Fuzzing | `cargo +nightly fuzz run ops -- -max_total_time=600` per QA run; one 1,800 s run on Day 12 | `cargo +nightly fuzz build` succeeds (catches a stale harness, re-review N2); 0 crashes; harness asserts I1–I3 and varies receiver/fee_receiver (incl. the contract) and fee bps | PASS (600 s run): fuzz build ok; 33,986 runs in 601 s, 0 crashes, 0 artifacts. 1,800 s run still pending (Day 12) | docs/evidence/fuzz.txt | 16 Dec 21:59–22:09 |
| 7 | Coverage | `cargo llvm-cov --fail-under-lines 95 --summary-only` | ≥ 95% lines on contract src | PASS: lib.rs 98.33% lines (95.77% regions); total 98.77% lines | docs/evidence/coverage.txt, docs/evidence/triage.md | 16 Dec 22:17 |
| 8 | Mutation testing | `cargo mutants --timeout 120 -j 3` (the budget test is behind `--features wasm-budget` so mutants can build) | 0 missed, except equivalents listed in docs/MUTANTS_TRIAGE.md | PASS: 34 mutants, 27 caught, 7 unviable, 0 missed, 0 timeouts | docs/evidence/mutants.txt | 16 Dec 22:11–22:18 |
| 9 | Static analysis | `SCOUT_OFFLINE=1 cargo scout-audit --output-format md` | 0 critical/medium unfixed; every remaining finding triaged below | PASS: 0 critical, 0 medium, 0 minor, 6 enhancement (false positives, triaged). Dependency CVE step did not run (advisory DB parse error) | docs/evidence/scout.txt, scout-report.md, triage.md | 16 Dec 22:17 |
| 10 | WASM budget | `stellar contract build && cargo test --features wasm-budget --test budget -- --nocapture` | each op < 2,000,000 CPU instructions and < 4 MB memory | PASS: max charge 1,744,794 CPU insns / 1.59 MB; authorize 949,321 / 1.44 MB (limit 2,000,000 / 4 MB) | docs/evidence/budget.txt | 16 Dec 22:17 |
| 11 | WASM size | `stellar contract build` | "Wasm Size" < 32 KB (network limit 131,072) | PASS: 13,968 bytes; sha256 3cc31b2a66265acb90e7ca4d6497d7b5e9d1997b7c7dfe35defebf8786e5e402 (same hash as deployed in D1) | docs/evidence/build.txt | 16 Dec 22:17 |
| 12 | Testnet integration (one command) | `./demo.sh` | exit 0; expected = actual for every balance; every attack fails with its named error | pending |  |  |
| 13 | Testnet fees | part of #12 | authorize < 0.1 XLM, others < 0.01 XLM | PARTIAL (authorize only, Day 1 gate): steady-state 0.0116 XLM, first on a new deployment 0.0714 XLM; one-off code-TTL extension ≈ 14.6 XLM (explained). Full measurement on Day 6 | docs/evidence/fee-investigation.md, day1-auth-gate.txt | 16 Dec 21:44–21:46 |
| 14 | TS bindings | `stellar contract bindings typescript --wasm … --output-dir web/bindings --overwrite && (cd web/bindings && npm ci && npm run build)` | exit 0 | pending |  |  |
| 15 | Frontend build | `cd web && npm ci && npx vite build` | exit 0 | pending |  |  |
| 16 | Frontend e2e | `cd web && npx playwright test` (read-only explorer against a demo deployment) | all pass; timeline and typed error text shown | pending |  |  |
| 17 | Wallet (Freighter) | manual | all steps match | pending |  |  |
| 18 | Accessibility | part of #16 + checklist | every control reachable by keyboard and has an accessible name; status in aria-live | pending |  |  |
| 19 | CI | push → `.github/workflows/ci.yml` runs #1–3, 7, 11, 14, 15 | green on main | pending |  |  |
| 20 | Reproducible build | tag → release workflow | release WASM sha256 = deployed hash | pending |  |  |
| 21 | Independent review | as a user with **only Node ≥ 22.12** (no Rust, no stellar CLI): clone, `node demo.mjs`, `DEMO_OFFLINE=1 node demo.mjs` (also try on Windows if available) | all pass with no edits | pending |  |  |
| 22 | Secret scan | — | 0 hits | PASS (grep form; gitleaks not installed): 0 hits in history and working tree | docs/evidence/secrets.txt | 16 Dec 22:10 |
| 23 | Commit dates | `git log --format='%H %aI %cI'` | every author and committer date ≥ 2026-12-14T16:00:00Z | PASS so far: all commits dated 16 Dec 2026 (+04:00), after 2026-12-14T16:00:00Z. Re-run at freeze | docs/evidence/commit-dates.txt | 16 Dec 22:22 |
| 24 | Dependency advisories | `cargo audit` | no unignored advisories | pending |  |  |
| 25 | Prebuilt WASM hash | demo.sh preflight | hash equals wasm/SHA256SUMS | pending |  |  |
| — | Local network | — | — | pending |  |  |
| — | Formal verification | — | — | pending |  |  |

## Extra rows (stage 1)
| # | Layer | Command | Pass bar | Result | Evidence | Run at (MUT) |
|---|---|---|---|---|---|---|
| D1 | Day 1 auth gate (testnet) | `node client/day1-auth-gate.mjs` | payer signs only its own address-credential entry; that entry's tree is authorize → token transfer; operator is tx source and pays the fee | PASS: 16/16 checks. Contract CDIHKZMB…55TQ4 (run A), authorize tx 795598ef91af568e5fe2ee3b26320b2aaf831ab7431d95a3b8d2b5278af1067a; run B authorize d3440d2c…75ebd. Negatives: stripped transfer sub-invocation, wrong signer, literal replay all rejected | docs/evidence/day1-auth-gate.txt | 16 Dec 21:44–21:46 |
| D2 | Network settings snapshot | `stellar network settings --network testnet` | min_persistent_ttl / max_entry_ttl match .cargo/config.toml | PASS: min_persistent_ttl 120,960, max_entry_ttl 3,110,400, close 5,000 ms (= .cargo/config.toml) | docs/evidence/network-settings.json | 16 Dec 21:46 |

## Notes
- Evidence lives in `docs/evidence/` (the QA plan said `evidence/`; the stage-1 brief put it under docs/).
- Fuzz was run on commit 1ed5c43. Later commits only added `#[must_use]` and clippy allow attributes; the release WASM hash is unchanged (3cc31b2a…e402).
- Rows still marked pending need later stages (client, demo, bindings, web, CI on GitHub, independent clean-machine run, cargo audit).
