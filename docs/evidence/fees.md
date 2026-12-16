# Testnet fees per operation (QA #13), measured 16 Dec 2026 22:48–22:58 MUT

Source: `node demo.mjs` runs 5–8 (`demo-run-5.txt` … `demo-run-8.txt`; records in `deployments/`), on WASM 7dbd2d5e…4624 (fee accumulator merged into the payment entry).
For each transaction, **total** is getTransaction `feeCharged`, **rent** is `rent_fee_charged` from the Soroban result meta, and **execution = total − rent**
(CPU, I/O, tx size, events and the 100-stroop inclusion fee). The operator pays all of it; the demo checks that the payer's XLM balance does not change.

## Bars (redefined 16 Dec 2026, QA_PLAN #13)
- **Execution fee:** authorize < 0.01 XLM, every other operation < 0.005 XLM. The demo checks this as a pass/fail and exits 1 if any operation is over.
- **Rent:** reported, not barred. Rent is set by the network. Each new ledger entry prepays at least 7 days (min_persistent_ttl 120,960 ledgers), and a hold is kept until its refund deadline + 1 day.
- **Total** = execution + rent, also reported.

## Per operation (4 runs; ranges are min..max, XLM)
| scene / operation | refund window | execution | rent | total | bar (execution) |
|---|---|---|---|---|---|
| A authorize 100.00 (first deposit into a new contract: also creates its token balance entry) | 30 days | 0.0016802 | 0.1178256..0.1179493 | 0.1195058..0.1196295 | < 0.01 ✔ |
| C / D authorize | 45 s / 1 day (7-day rent minimum applies) | 0.0015905 | 0.0135590..0.0135730 | 0.0151495..0.0151635 | < 0.01 ✔ |
| A / D capture (with 1% fee) | any | 0.0014109..0.0014113 | 0 | 0.0014109..0.0014113 | < 0.005 ✔ |
| A charge 1.00 (authorize + capture, new payment entry) | 30 days | 0.0022395..0.0022396 | 0.0733834..0.0734604 | 0.0756229..0.0756999 | < 0.005 ✔ |
| A / D void_hold | any | 0.0011001..0.0011003 | 0 | 0.0011001..0.0011003 | < 0.005 ✔ |
| B refund | 30 days | 0.0015286..0.0015287 | 0.0001376 | 0.0016662..0.0016663 | < 0.005 ✔ |
| C reclaim | short | 0.0014072..0.0014073 | 0.0001376 | 0.0015448..0.0015449 | < 0.005 ✔ |

## Effect of the fee-accumulator merge (same scenes, pre-merge runs 1–4 vs post-merge runs 5–8)
| operation | before (total) | after (total) | change |
|---|---|---|---|
| A capture, first with a fee, 30-day window | 0.0524 | 0.0014 | −0.0510 (no new entry) |
| D capture, short window | 0.0109 | 0.0014 | −0.0095 |
| A charge, 30-day window | 0.1082 | 0.0756 | −0.0326 |
| A authorize, 30-day window | 0.1010 | 0.1195 | **+0.0185** (the payment entry has two more i128 fields and pays rent on them for 31 days) |
| C/D authorize, short window | 0.0118 | 0.0152 | **+0.0034** |
| hold → capture → (void) flow, 30-day window | 0.153 + void | 0.121 + void | −0.032 |

The merge is cheaper for every flow that captures or charges. It costs slightly more for an authorize that is only voided or reclaimed.

## Deploy cost (one-off, paid by the deployer; shown separately in the demo)
| run | upload | create | extend code + instance to 31 days | total |
|---|---|---|---|---|
| 5 (first deploy of the new WASM hash) | 4.5700827 | 0.0052812 | 15.6702196 | **20.2455835** |
| 6, 7, 8 (same WASM, code entry already live) | 0.0036918 | 0.0052842..0.0052863 | 0.0178774..0.0179152 | **0.0268534..0.0268912** |

The code entry is keyed by WASM hash and shared by every deployment of that WASM. Its rent is about 368 stroops per ledger (see fee-investigation.md, addendum).
The **first** deploy of a new WASM therefore pays roughly 20 XLM on testnet: creating the code entry with 7 days of rent, plus extending it to 31 days.
Later deploys pay a top-up for the ledgers that passed since the previous deploy: about 0.027 XLM in back-to-back runs. The top-up grows by about 0.64 XLM for each day without a deploy (368 stroops × 17,280 ledgers = 6,359,040 stroops; corrected 16 Dec 2026 from an earlier "6.4 XLM", a factor-of-10 slip; the run-5 extend of 15.67 XLM over ~24 days, ≈ 0.65 XLM/day, agrees). A judge running the demo days later will see a deploy cost of up to about 20 test XLM (at most ~31 days × 0.64). If nobody deploys for more than 31 days the code entry is archived; that path (automatic restore on upload) has not been tested.
Friendbot funds the operator with 10,000 test XLM, so this never blocks the demo.
