# Why the first Day 1 authorize cost 14.6 XLM (investigated 16 Dec 2026, ~22:05 MUT)

**Cause: one-off state-archival rent for extending the shared contract *code* entry, not the client fee settings.**

## Breakdown of the three authorize transactions (testnet, from getTransaction result + meta)
| tx | when | fee charged (stroops) | non-refundable resource | refundable (of which rent) | inclusion | TTL entries extended |
|---|---|---|---|---|---|---|
| 795598ef…1067a (run A, authorize #1) | 21:44:40 MUT | **146,192,106** (14.62 XLM) | 13,465 | 146,178,541 (rent 146,177,662) | 100 | contract **code** 3e77a86428: 6,404,830 → 6,802,289; instance 5666552267: 6,404,847 → 6,802,289; new payment entry |
| d3440d2c…75ebd (run B, authorize #1) | ~21:46 MUT | 714,176 (0.0714 XLM) | — | rent 699,732 | 100 | instance only (1443510cca → +518,400); code already live past the 15-day threshold |
| 391cb991…fdcff (run B, authorize #2) | ~21:46 MUT | **115,947 (0.0116 XLM)** | — | rent 101,492 | 100 | new payment entry only |

Key hash 3e77a86428 was confirmed to be `sha256(LedgerKey::ContractCode(3cc31b2a…e402))`, i.e. the WASM code entry.
The total was checked: 13,465 + 146,178,541 + 100 = 146,192,106.

## What it is not
- **Inclusion fee.** The client bids 1,000,000 stroops max per op, but only 100 stroops were charged. There was no surge.
- **Padded or unsimulated resource fee.** Every tx went through `prepareTransaction` (simulation), and the refundable part is charged at actual use.
- **Fee bump.** None was used. The envelope is a plain v1 tx signed by the operator.
- **Testnet repricing.** Run B, 6 minutes later on the same network, paid 0.0714 and 0.0116 XLM.

## Mechanism
SPEC §5 extends the instance TTL (threshold 15 days, extend to 30 days) in hold/take/release/refund. On Soroban,
extending a contract instance also extends its WASM code entry. All runs upload the same WASM, so they share one code entry.
That entry started at the network minimum TTL (120,960 ledgers ≈ 7 days), below the 15-day threshold. The first authorize
that ran after it existed (run A) therefore paid to extend the code from ~7 to 30 days. This one extension (397,459 ledgers ≈ 23 days) cost ≈ 14.6 XLM at current
testnet rent rates. The meta shows the rent went to the code entry. Why code rent is this high per byte is not proven here.
A likely reason is that protocol rent for contract code is sized on the module's in-memory cost rather than the 13,968-byte file. That is an inference, not a measurement. Later authorizes on any deployment of the same WASM skip the code extension until its TTL drops below 15 days.

## Corrected measured fees (current WASM, testnet, 16 Dec 2026)
- Steady-state authorize: **0.0116 XLM** (115,947 stroops). This is inside the QA bar (< 0.1 XLM).
- First authorize on a new deployment (instance extension only): **0.0714 XLM**. Also inside the bar.
- Roughly once every 15 days per WASM hash, the call that crosses the threshold also pays the code extension: **≈ 14.6 XLM** (measured once).

## Open point for Day 5–6 (not changed in stage 1; SPEC not redesigned)
The demo deploys fresh each run with the same committed WASM, so this cost lands on whichever demo run crosses the
15-day threshold. Options to decide later: have deploy.mjs pay an explicit ExtendFootprintTTL for the code at deploy
time so the cost shows up as a deploy cost rather than inside a payment; or lower the instance extend-to value. Either
would change SPEC §5 or §8, so it is left for review. The 12 Dec spike figure (~0.026 XLM) was measured on a pre-review WASM
that was already past the threshold. It is consistent with the steady-state numbers above.

Evidence: docs/evidence/day1-auth-gate.txt (run A and run B logs).
