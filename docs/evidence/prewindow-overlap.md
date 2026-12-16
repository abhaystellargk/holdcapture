# Overlap between this repo and the pre-window spike / review code (measured 17 Dec 2026, about 00:10 MUT, UTC+4)

**Why:** the README and NOTICE used to say "all repository code was written during the submission period". The stage-4
independent review found that some contract and test files share many identical lines with code written before the window
(14 Dec 2026, 20:00 MUT). This file measures that overlap so the disclosure can be exact.

**Compared against:** every `.rs`, `.mjs`, `.ts` and `.js` file under `/workspace/stellar-hack-prep/` (58 files), excluding
`target/`, `node_modules/` and the mutants output folders. That covers:
- the feasibility spike `spike-research/holdspike` (lib.rs, test.rs, review.rs, review2.rs, tests/budget.rs);
- the pre-window independent-review copies `spike-research/review/{holdspike,fz,fixproto,rerun}`;
- the fuzz harness `holdfuzz`;
- the generated spike bindings;
- the spike scripts `authspike.mjs`, `holdspike.mjs`, `feeagg2.mjs`.

No pre-window file is in this repo.

## Method
Lines are compared after stripping leading and trailing whitespace, using Python `difflib.SequenceMatcher` with
`autojunk=False`.
- **LCS:** the number of identical lines in the longest common subsequence (order-preserving) between the repo file and one pre-window file.
- **ratio:** `difflib`'s similarity ratio for that pair.
- **"occurs anywhere":** repo lines whose text appears anywhere in any pre-window Rust file, whatever the order.
  This counts common boilerplate such as `let s = setup();` or `env.mock_all_auths();`.
- **">= 12 chars":** the same count, ignoring short lines such as `}`, `let s = setup();` and `#[cfg(test)]`.

## Contract and test code (Rust)
| repo file | lines (non-blank) | closest pre-window file | LCS identical lines | ratio | non-blank lines whose text occurs anywhere in pre-window Rust |
|---|---|---|---|---|---|
| `contracts/hold_capture/src/lib.rs` | 468 (435) | spike-research/holdspike/src/lib.rs (258) | **106** | 0.29 | 159 (96 of them >= 12 chars) |
| `contracts/hold_capture/src/test/review.rs` (reviewer tests r1–r9) | 247 (236) | review/rerun/src/review.rs (148) | **95** | 0.48 | 104 (71) |
| `contracts/hold_capture/src/test/review2.rs` (reviewer tests A1–A8, T1–T2) | 444 (426) | review/fixproto/src/review2.rs (261) | **105** | 0.30 | 157 (94) |
| `contracts/hold_capture/src/test.rs` (main test suite) | 1,430 (1,363) | review/rerun/src/test.rs (351) | 63 | 0.07 | 346 (78) |
| `contracts/hold_capture/src/test/props.rs` | 108 (104) | review/rerun/src/test.rs | 13 | 0.06 | 20 (4) |
| `contracts/hold_capture/tests/wasm_budget.rs` | 71 (69) | review/rerun/tests/budget.rs (22) | 11 | 0.24 | 16 (8) |
| `fuzz/fuzz_targets/ops.rs` | 144 (140) | spike-research/holdspike/src/test.rs | 29 | 0.10 | 31 (6) |

With comments removed, the ratios are:
- review.rs 0.52;
- review2.rs 0.36;
- lib.rs 0.35.

The shared lines include more than boilerplate. For example:
- **review.rs:** the names and bodies of r1–r9, such as `fn r5_min_fee_not_evadable_by_tiny_captures()` and `fn r8_overflow_safe()`.
- **review2.rs:** A1–A7 and T1–T2, including the mock "evil token" and "sender pays" token contracts used by the adversarial tests.
- **lib.rs:** the error enum and its codes, the event definitions, `PaymentInfo`, the `pid`/`load`/`save` helpers, and checks such as
  `ensure!(amount <= st.refundable, Error::ExceedsRefundable)`.

The stage-4 review counted 48, 84 and 51 identical lines for review.rs, review2.rs and lib.rs. Those counts depend on the
comparison settings; the method above gives 95, 105 and 106.

## Everything else
For every other source file (client/, x402/, web/src, scripts/, demo.mjs), the LCS with the closest pre-window file is at most
22 lines, and the ratios are at most 0.15. Most of those shared lines are short boilerplate. `web/bindings/src/index.ts` is the
exception: it has an LCS of 147 lines (ratio 0.67) with the spike's generated bindings. Both are output of
`stellar contract bindings typescript`, so that overlap comes from the generator.

## Conclusion used in the disclosure
- **Ported or adapted from the pre-window spike and review work, then re-typed and adapted during the window:**
  - the contract skeleton in `lib.rs`;
  - the reviewer test files `test/review.rs` and `test/review2.rs`.
- **Largely new, with some shared test scaffolding:** `test.rs`, `props.rs`, `wasm_budget.rs` and the fuzz harness.
- **Wholly new in the window:**
  - the Node client and demo, the deploy logic, x402/, the explorer and e2e tests, the scripts and the docs;
  - the in-window contract changes, such as merging the fee accumulator into PaymentState (159ee7f).

The build rule was to re-type spike code rather than copy files, and no spike file was added to the repo.
Re-typing does not make the design or the text new, which is why this overlap is disclosed.
