# Varial (formerly Freighter) manual test (8 steps)

Status: **not yet run.** The automated e2e suite covers the explorer and demo mode with throwaway keys, but it
cannot drive the real Varial (formerly Freighter) browser extension; `web/e2e/wallet.spec.ts` uses a stand-in wallet instead. This script is for Abhay to run by hand once,
in a desktop browser with Varial installed. Use a testnet account that holds **no real funds**.

> Note: Freighter was rebranded to **Varial** in 2026. Existing `@stellar/freighter-api` integrations continue to
> work unchanged with the Varial extension ([Varial Developer Docs](https://docs.varialwallet.com/)).

Prerequisites: Node 24, the repo cloned, `npm ci` done in the repo root and in `web/`, and at least one `npm run demo`
so that `deployments/latest.json` exists.

| # | Step | Expected result | Pass/fail |
|---|---|---|---|
| 1 | In Varial (formerly Freighter), open Settings → Network and select **Testnet**. Create or pick an account used only for testing. | Varial shows "Testnet" and the account address (G…). | |
| 2 | In a terminal: `cd web && npm run build && npm run preview`, then open http://localhost:4173 in the same browser. | The page loads; under "Run a live payment" it detects the wallet ("Varial (formerly Freighter) detected. Set it to Testnet before ticking the box."). | |
| 3 | Wait for the latest demo run to load (or click **Load latest demo run**). | The status line says "Loaded N payments…"; scene cards A–E are listed; "Run demo payment" becomes enabled. | |
| 4 | Tick **Use Varial (formerly Freighter) as the payer (optional)** and click **Run demo payment**. | Varial asks to connect this site. Approve. The demo log shows the throwaway operator and receiver and your wallet address, then "Funded with Friendbot" (or "Friendbot skipped…" if your account is already funded). | |
| 5 | Varial asks you to sign a transaction (the test-token trustline). Check that it is a ChangeTrust on Testnet, then sign. | Log: "Varial: trustline signed" with a tx link, then "Minted 10 TUSDC to the Varial account". | |
| 6 | Varial asks you to sign an **authorization entry** (not a transaction). Check that it names the HoldCapture contract's `authorize` call, then sign. | Log: "Payer authorized a 5.00 hold (payer signed only its own auth entry; the operator paid the fee)". Your account pays **no** XLM fee for this step. | |
| 7 | Wait for the operator steps. | Log: "Operator captured 2.00 to the receiver", then "Operator voided the remaining 3.00 back to the payer", then "Done. Reloading". A new card at the bottom shows Held 5.00, Captured 2.00, Voided to payer 3.00, status "captured, rest voided". | |
| 8 | In Varial, check the account's balances; open one tx link from the card in stellar.expert. Then click **Run demo payment** once more and **reject** the auth-entry request in Varial. | TUSDC balance is 8.00 (10 minted − 2 captured). The link opens the matching testnet transaction. On rejection the log shows "Demo stopped: Varial did not sign the auth entry: …" and no new hold is created. | |

Record the browser and Varial extension versions and the result of each row here, or in docs/VERIFICATION.md.
