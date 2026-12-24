// Wallet path of demo mode, driven by a stand-in for the Varial (formerly Freighter) extension: it answers the
// @stellar/freighter-api window messages and signs with a throwaway testnet key. This exercises the app's own wallet
// code. It does NOT test the real extension; docs/freighter-manual-test.md covers that.
import { test, expect, type Page } from '@playwright/test';
import { Keypair, Networks, TransactionBuilder, hash } from '@stellar/stellar-sdk';

async function installWallet(page: Page, { network = Networks.TESTNET as string, rejectAuth = false } = {}) {
  const kp = Keypair.random();
  const asked: string[] = [];
  await page.exposeFunction('__wallet', (m: any) => {
    asked.push(m.type);
    const no = { apiError: { code: -4, message: 'The user rejected this request.' } };
    if (m.type === 'REQUEST_CONNECTION_STATUS') return { isConnected: true };
    if (m.type === 'REQUEST_ALLOWED_STATUS') return { isAllowed: true };
    if (m.type === 'REQUEST_ACCESS' || m.type === 'REQUEST_PUBLIC_KEY') return { publicKey: kp.publicKey() };
    if (m.type === 'REQUEST_NETWORK_DETAILS') return { networkDetails: { network: network === Networks.TESTNET ? 'TESTNET' : 'PUBLIC', networkPassphrase: network } };
    if (m.type === 'SUBMIT_TRANSACTION') {
      const tx = TransactionBuilder.fromXDR(m.transactionXdr, m.networkPassphrase);
      tx.sign(kp);
      return { signedTransaction: tx.toXDR(), signerAddress: kp.publicKey() };
    }
    if (m.type === 'SUBMIT_AUTH_ENTRY') {
      if (rejectAuth) return no;
      return { signedAuthEntry: Buffer.from(kp.sign(hash(Buffer.from(m.entryXdr, 'base64')))).toString('base64'), signerAddress: kp.publicKey() };
    }
    return no;
  });
  await page.addInitScript(() => {
    window.addEventListener('message', async (e) => {
      if (e.source !== window || e.data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
      const reply = await (window as any).__wallet(JSON.parse(JSON.stringify(e.data)));
      window.postMessage({ source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: e.data.messageId, ...reply }, window.location.origin);
    });
  });
  return { address: kp.publicKey(), asked };
}

async function startWalletDemo(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Load latest demo run' }).click();
  await expect(page.getByRole('status')).toContainText(/Loaded/);
  await page.locator('#use-freighter').check();
  await page.getByRole('button', { name: 'Run demo payment' }).click();
  return page.getByRole('list', { name: 'Demo progress' });
}

test('wallet payer: signs a trustline and its own auth entry, then capture and void succeed', async ({ page }) => {
  const w = await installWallet(page);
  const log = await startWalletDemo(page);
  await expect(log).toContainText(/Done\. Reloading|Demo stopped/, { timeout: 120_000 });
  await expect(log).not.toContainText('Demo stopped');
  await expect(log).toContainText('The guest signed once: 5.00 is held');
  await expect(log).toContainText('guest ' + w.address.slice(0, 8));
  expect(w.asked.filter((t) => t.startsWith('SUBMIT_'))).toEqual(['SUBMIT_TRANSACTION', 'SUBMIT_AUTH_ENTRY']);
});

test('wallet payer: a rejected signature is reported in words', async ({ page }) => {
  await installWallet(page, { rejectAuth: true });
  const log = await startWalletDemo(page);
  await expect(log).toContainText('Demo stopped', { timeout: 120_000 });
  await expect(log).toContainText('The user rejected this request.');
  await expect(log).not.toContainText('[object Object]');
  await expect(log).not.toContainText('The guest signed');
});

test('wallet payer: a wallet on another network is stopped before anything is signed', async ({ page }) => {
  const w = await installWallet(page, { network: Networks.PUBLIC });
  const log = await startWalletDemo(page);
  await expect(log).toContainText(/Demo stopped.*Testnet/, { timeout: 60_000 });
  expect(w.asked.filter((t) => t.startsWith('SUBMIT_'))).toEqual([]);
});
