# Triage of tool findings (stage 1, 16 Dec 2026)

## Scout (cargo-scout-audit 0.3.19): 0 critical, 0 medium, 0 minor, 6 enhancement
| Finding | Severity | Verdict | Reason |
|---|---|---|---|
| "Consider emitting an event when storage is modified" ×6 (authorize, charge, capture, void_hold, reclaim, refund) | ENHANCEMENT | False positive | Each entry point delegates to hold / take / release or does the write itself, and those publish Authorized / Captured / Released / Refunded. Scout does not follow private helpers. Test t32 asserts the exact event XDR for every path. |
| "Failed to load vulnerability database … RUSTSEC-2026-0323 … TOML parse error" | tool warning | Tool issue | Scout's dependency-advisory step could not parse one advisory file, so **no dependency CVE scan ran**. QA row 24 (cargo audit) is still pending. |

## cargo-mutants 27.1.0: 34 mutants, 27 caught, 7 unviable, 0 missed, 0 timeouts
There were no missed mutants, so no equivalents needed triage. Unviable mutants (e.g. replacing `load` with `Ok(Default::default())`,
where PaymentState has no Default) do not compile and are not counted. cargo-mutants does not mutate the conditions
inside the `ensure!` macro. Those guards are covered by the one-test-per-error suite (e01–e21) and the validation-order test instead.

## Coverage (cargo-llvm-cov 0.9.4): lib.rs 98.33% lines (4 of 240 uncovered), 95.77% regions, 83.33% functions
The 4 uncovered lines (from `cargo llvm-cov report --show-missing-lines`) are lib.rs 24, 45, 56 and 64:
the `#[contracttype]` attribute lines of PaymentInfo, PaymentState, FeeAcc and DataKey. They are macro-generated
code, not contract logic. The 13 uncovered regions also include defensive `.ok_or(Error::Overflow)` arms that earlier guards make
unreachable (for example `capturable - amount` after `amount <= capturable`). They are kept as checked maths on purpose (SPEC §5, Scout).

## About the raw Scout reports
scout-report.md and scout-report-v2.md are the tool's output, left as it was written. Their links to source files are written from the
repository root, so they do not open from this folder.
