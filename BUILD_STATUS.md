# Build status (stage 1 done, 16 Dec 2026 ~22:25 MUT)

Done: scaffold, Day 1 testnet auth gate (passed), full contract per SPEC §5, 67 Rust tests, and the stage-1 quality gates
(fmt, pedantic clippy, coverage, 600 s fuzz, mutants, Scout, budget, size). See docs/VERIFICATION.md.

Next step (Day 5 per SPEC §15): build client/sign.mjs + client/ops.mjs + client/deploy.mjs. Reuse the proven pattern in
client/day1-auth-gate.mjs (JS-SDK uploadContractWasm + createCustomContract already worked on testnet). Add Node tests,
then commit wasm/hold_capture.wasm + wasm/SHA256SUMS (sha256 3cc31b2a66265acb90e7ca4d6497d7b5e9d1997b7c7dfe35defebf8786e5e402).

Open decision before Day 6: the one-off code-TTL rent (≈ 14.6 XLM per 15 days per WASM hash). See docs/evidence/fee-investigation.md.
