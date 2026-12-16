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


## Addendum, 16 Dec 2026 ~22:55 MUT: why Day 1 paid 14.6 XLM and the first stage-2 deploy paid 0.67 XLM
Both transactions extended the **same** code entry (WASM 3cc31b2a…e402, code-entry key hash 3e77a86428). Their meta was pulled with
getTransaction. The probe script is kept outside the repo as stellar-hack-prep/ttl-probe.mjs.

| tx | ledger | code entry TTL (live-until) | code ledgers added | instance ledgers added | other entries | rent charged (stroops) |
|---|---|---|---|---|---|---|
| 795598ef…1067a (Day 1 authorize #1, 21:44 MUT) | 6,283,889 | 6,404,830 → 6,802,289 | **397,459** | 397,442 | new payment entry (to 6,802,289), new token balance entry (min TTL), temporary nonce | 146,177,662 |
| 838bcbea…d92a (stage-2 deploy extend, ~22:28 MUT) | 6,284,408 | 6,802,289 → 6,820,088 | **17,799** | 414,722 | none | 6,723,013 |
| d4e722ba…, 2d811cbc…, 339aab02…, 0725559c… (deploys of runs 1–4) | 6,284,443–6,284,582 | +35, +26, +48, +26 | 26–48 | 414,722 each | none | 176,410–184,747 |

**Rent rates were the same; the extension length was different.**
- Runs 1–4 give two equations each with the same instance extension. Run 2 vs run 1 (+9 code ledgers, +3,316 stroops) and run 3 vs run 4 (+22 ledgers, +8,117 stroops) give **≈ 368 stroops per ledger** for the code entry. The instance entry costs ≈ 0.40 stroops per ledger (166,842 stroops for 414,722 ledgers).
- Check against the stage-2 deploy: 17,799 × 368 + 414,722 × 0.40 ≈ 6,716,700 stroops. The measured value is 6,723,013 (0.1% off).
- Check against Day 1: 397,459 × 368 + 397,442 × 0.40 ≈ 146.42 M stroops. The measured value is 146.18 M including the new entries (0.2% off). Testnet rent rates drift slightly with state size; the margin is within that.

**Finding:** Day 1 paid to take the code entry from about 7 days to 30 days. That extension had already been paid when the stage-2 deploy ran, so the deploy only topped it up from 30 to 31 days (17,799 ledgers). The ~22x price gap is the ~22x gap in ledgers extended (397,459 vs 17,799).

**Consequence:** a **new** WASM hash pays the full code extension once, on its first deploy: about 368 × (535,680 − 120,960) ≈ 152.6 M stroops ≈ **15.3 XLM** for this WASM's size. Every later deploy of the same WASM inside the 31-day window pays only the top-up, ≈ 0.018 XLM. The FeeAcc merge changed the WASM (7dbd2d5e…4624), so the first stage-2 run after the merge pays this again (see fees.md).

**Not explained here:** why the code entry costs ≈ 368 stroops per ledger while the instance costs ≈ 0.40. That is ~900x for a ~14 KB code entry. The likely reason is that protocol rent sizes code entries on their in-memory module cost rather than on file bytes. That has not been measured here.

