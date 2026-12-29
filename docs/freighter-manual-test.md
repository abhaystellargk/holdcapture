# Varial (formerly Freighter) manual test (8 steps)

Status: **PASS, 8 of 8** on 29 Dec 2026, with Varial 5.55.0 in Microsoft Edge 159.0.4402.78 on Windows 11. Transactions and details:
[evidence/varial-29dec.txt](evidence/varial-29dec.txt).

The automated e2e suite covers the explorer and demo mode with throwaway keys, but it
cannot drive the real Varial (formerly Freighter) browser extension; `web/e2e/wallet.spec.ts` uses a stand-in wallet instead. This script is run by hand,
in a desktop browser with Varial installed. Use a testnet account that holds **no real funds**.

> Note: Freighter was rebranded to **Varial** in 2026. Existing `@stellar/freighter-api` integrations continue to
> work unchanged with the Varial extension ([Varial Developer Docs](https://docs.varialwallet.com/)).

Prerequisites: a desktop browser with the Varial extension. Reload the page if it was open before the extension was installed. Nothing to clone or build: the test uses the published page.

| # | Step | Expected result | Pass/fail |
|---|---|---|---|
| 1 | In Varial (formerly Freighter), open Settings → Network and select **Testnet**. Create or pick an account used only for testing. | Varial shows "Testnet" and the account address (G…). | Pass |
| 2 | Open https://abhaystellargk.github.io/holdcapture/ in the same browser. | The page loads; under "Run a live payment" it detects the wallet ("Varial (formerly Freighter) detected. Set it to Testnet before ticking the box."). | Pass |
| 3 | Scroll to **Payments on testnet**. | The status line says "Loaded N payments…"; scene cards A–E are listed first. "Run demo payment" is enabled. | Pass |
| 4 | Tick **Use Varial (formerly Freighter) as the payer (optional)** and click **Run demo payment**. | Varial asks to connect this site. Approve. The demo log shows the throwaway operator and receiver and your wallet address, then "Funded with Friendbot" (or "Friendbot skipped…" if your account is already funded). | Pass |
| 5 | Varial asks you to sign a transaction (the test-token trustline). Check that it is a ChangeTrust on Testnet, then sign. | Log: "Varial: trustline signed" with a tx link, then "Minted 10 TUSDC to the Varial account". | Pass |
| 6 | Varial asks you to sign an **authorization entry** (not a transaction). Check that it names the HoldCapture contract's `authorize` call, then sign. | Log: "The guest signed once: 5.00 is held (the hotel paid the network fee)". Your account pays **no** XLM fee for this step. | Pass |
| 7 | Wait for the operator steps. | Log: "The hotel charged 2.00", then "The remaining 3.00 went back to the guest", then "Done. Reloading". The first card under Payments is "Your payment" and shows "Held 5.00, charged 2.00, returned 3.00", status "captured, rest voided". | Pass |
| 8 | In Varial, check the account's balances; open **Details and transactions** on the card and follow one tx link to stellar.expert. Then click **Run demo payment** once more, sign the new trustline (each run makes a new test token) and **reject** the auth-entry request in Varial. | TUSDC balance is 8.00 (10 minted − 2 captured). The link opens the matching testnet transaction. On rejection the log shows "Demo stopped: Varial did not sign the auth entry: …" and no new hold is created. | Pass |

Record the browser and Varial extension versions and the result of each row here, or in docs/VERIFICATION.md.
