/**
 * End-to-end: built extension + local test dApp (demo/) + grydlock-testkit
 * testnet XDR. Verifies the warning tier the user actually sees for each
 * score source, and that Proceed forwards / Cancel rejects at the
 * Freighter postMessage boundary.
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { startDemoServer } from '../demo/server.mjs'
import { clickAndClose } from './clickAndClose'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const extensionPath = path.resolve(__dirname, '../dist')
const MAINNET = 'Public Global Stellar Network ; September 2015'

type Fixture =
  'change_trust' | 'clean_payment_xlm' | 'payment' | 'path_payment' | 'fee_bump_payment'
type Outcome =
  | { fixture: string; outcome: 'forwarded-to-wallet'; signedTransaction: string }
  | { fixture: string; outcome: 'rejected'; code: number }

let server: { url: string; close: () => Promise<void> }
let context: BrowserContext
let dapp: Page
let extensionOrigin: string

test.beforeEach(async () => {
  server = await startDemoServer({ port: 0 })
  const userDataDir = await mkdtemp(path.join(tmpdir(), 'grydlock-e2e-fixtures-'))
  context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: process.env.CHROMIUM_PATH,
    headless: process.env.HEADLESS === '1',
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-sandbox',
    ],
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const workerUrl = new URL(worker.url())
  // URL.origin is "null" for chrome-extension:// URLs.
  extensionOrigin = `${workerUrl.protocol}//${workerUrl.host}`
  dapp = context.pages()[0] ?? (await context.newPage())
  await dapp.goto(server.url)
})

test.afterEach(async () => {
  await context?.close()
  await server?.close()
})

/** Uses the real options page, exactly as a user would. */
async function chooseScoreSource(label: RegExp) {
  const options = await context.newPage()
  await options.goto(`${extensionOrigin}/src/history/index.html`)
  await options.getByLabel(label).check()
  await options.getByRole('button', { name: 'Save' }).click()
  await expect(options.getByRole('status').filter({ hasText: /saved/i })).toBeVisible()
  await options.close()
  await dapp.bringToFront()
}

function send(fixture: Fixture, networkPassphrase?: string) {
  const popup = context.waitForEvent('page')
  const outcome = dapp.evaluate(
    ([name, passphrase]) =>
      (
        window as unknown as {
          grydlockDemo: { submit: (f: string, p?: string) => Promise<unknown> }
        }
      ).grydlockDemo.submit(name, passphrase ?? undefined),
    [fixture, networkPassphrase ?? null] as const,
  ) as Promise<Outcome>
  return { popup, outcome }
}

test('default (score source off): testkit payment shows Unknown, never a fabricated tier', async () => {
  const { popup, outcome } = send('payment')
  const review = await popup

  await expect(review.getByRole('heading', { name: 'Unknown risk' })).toBeVisible()
  await expect(review.getByLabel('Destination assessment')).toContainText(
    'GCRNKXJJLZNDLK2EWPX25JISTORCXCF2HYUXMYKF7XWKHMEOHCXVGP4J',
  )
  await expect(review.getByLabel('Destination assessment')).toContainText(
    /destination scoring is off/i,
  )
  await expect(review.getByText(/^Score:/)).toHaveCount(0)

  await clickAndClose(review, review.getByRole('button', { name: 'Proceed' }))
  await expect(outcome).resolves.toEqual({
    fixture: 'payment',
    outcome: 'forwarded-to-wallet',
    signedTransaction: 'demo-wallet-would-sign-here',
  })
})

test.describe('testkit fixtures score source', () => {
  test.beforeEach(async () => {
    await chooseScoreSource(/testkit fixtures \(testnet only\)/i)
  })

  test('payment to suspicious_wallet_1 is High; Proceed requires confirmation then forwards', async () => {
    const { popup, outcome } = send('payment')
    const review = await popup

    await expect(review.getByRole('heading', { name: 'High risk' })).toBeVisible()
    await expect(review.getByLabel('Destination assessment')).toContainText(
      'Score 55 / 100 (testkit fixtures)',
    )
    const proceed = review.getByRole('button', { name: 'Proceed' })
    await expect(proceed).toBeDisabled()
    await review.getByLabel(/strong risk signals/i).check()
    await clickAndClose(review, proceed)

    await expect(outcome).resolves.toMatchObject({ outcome: 'forwarded-to-wallet' })
    await expect(dapp.locator('#result')).toContainText('forwarded-to-wallet')
  })

  test('path payment to malicious_wallet_1 is Critical; Cancel rejects without reaching the wallet', async () => {
    const { popup, outcome } = send('path_payment')
    const review = await popup

    await expect(review.getByRole('heading', { name: 'Critical risk' })).toBeVisible()
    await expect(review.getByLabel('Destination assessment')).toContainText(
      'Score 92 / 100 (testkit fixtures)',
    )
    await expect(review.getByRole('button', { name: 'Proceed' })).toBeDisabled()
    await clickAndClose(review, review.getByRole('button', { name: 'Cancel' }))

    // -4 is Freighter's user-rejection code; the stand-in wallet never saw the request.
    await expect(outcome).resolves.toEqual({
      fixture: 'path_payment',
      outcome: 'rejected',
      code: -4,
    })
  })

  test('fee-bump envelope is scored on the inner payment destination', async () => {
    const { popup, outcome } = send('fee_bump_payment')
    const review = await popup
    await expect(review.getByRole('heading', { name: 'High risk' })).toBeVisible()
    await clickAndClose(review, review.getByRole('button', { name: 'Cancel' }))
    await expect(outcome).resolves.toMatchObject({ outcome: 'rejected' })
  })

  test('fixture scores are refused for a mainnet passphrase', async () => {
    const { popup, outcome } = send('payment', MAINNET)
    const review = await popup

    await expect(review.getByRole('heading', { name: 'Unknown risk' })).toBeVisible()
    await expect(review.getByText(MAINNET).first()).toBeVisible()
    await expect(review.getByRole('alert', { name: 'Transaction review findings' })).toContainText(
      'Testkit fixtures not used on this network',
    )
    await expect(review.getByText(/Score 55/)).toHaveCount(0)
    await clickAndClose(review, review.getByRole('button', { name: 'Cancel' }))
    await expect(outcome).resolves.toMatchObject({ outcome: 'rejected' })
  })
})

test('reference contract returns a synthetic High score over live RPC', async () => {
  test.skip(process.env.GRYDLOCK_LIVE_TESTNET !== '1', 'Requires Stellar testnet')
  const options = await context.newPage()
  await options.goto(`${extensionOrigin}/src/history/index.html`)
  await options.getByLabel(/Soroban oracle/i).check()
  await options.getByRole('button', { name: 'Use Stellar testnet demo' }).click()
  await options.getByRole('button', { name: 'Save' }).click()
  await expect(options.getByRole('status').filter({ hasText: /saved/i })).toBeVisible()
  await options.close()
  const { popup, outcome } = send('payment')
  const review = await popup
  await expect(review.getByRole('heading', { name: 'High risk' })).toBeVisible({ timeout: 10000 })
  await expect(review.getByLabel('Destination assessment')).toContainText(
    'Score 55 / 100 (Soroban oracle)',
  )
  await expect(review.getByText(/fixed synthetic scores/)).toBeVisible()
  if (process.env.REVIEW_SCREENSHOT)
    await review.screenshot({ path: process.env.REVIEW_SCREENSHOT, fullPage: true })
  await clickAndClose(review, review.getByRole('button', { name: 'Cancel' }))
  await expect(outcome).resolves.toMatchObject({ outcome: 'rejected' })
})

for (const [fixture, fixtures, tier] of [
  ['clean_payment_xlm', true, 'Low'],
  ['change_trust', false, 'Elevated'],
  ['change_trust', true, 'Critical'],
] as const) {
  test(`${fixture} with fixtures=${fixtures} shows ${tier}`, async () => {
    if (fixtures) await chooseScoreSource(/Testkit fixtures/i)
    const { popup, outcome } = send(fixture)
    const review = await popup
    await expect(review.getByRole('heading', { name: tier + ' risk' })).toBeVisible()
    if (fixtures && fixture === 'change_trust') {
      await expect(review.getByLabel('Destination assessment')).toContainText('Score 97 / 100')
    }
    await clickAndClose(review, review.getByRole('button', { name: 'Cancel' }))
    await expect(outcome).resolves.toMatchObject({ outcome: 'rejected' })
  })
}

test('mainnet directory warns for a public tagged account without signing', async () => {
  test.skip(
    !process.env.GRYDLOCK_FLAGGED_ACCOUNT,
    'Requires a current StellarExpert malicious-tagged public key',
  )
  const { Account, TransactionBuilder, Operation, Asset } = await import('@stellar/stellar-sdk')
  const tx = new TransactionBuilder(
    new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'),
    { networkPassphrase: MAINNET, fee: '100' },
  )
    .addOperation(
      Operation.payment({
        destination: process.env.GRYDLOCK_FLAGGED_ACCOUNT!,
        asset: Asset.native(),
        amount: '0.0000001',
      }),
    )
    .setTimeout(30)
    .build()
  await dapp.route('**/fixtures/payment.xdr', (route) => route.fulfill({ body: tx.toXDR() }))
  await chooseScoreSource(/StellarExpert directory/i)
  const { popup, outcome } = send('payment', MAINNET)
  const review = await popup
  await expect(review.getByRole('heading', { name: 'Critical risk' })).toBeVisible({
    timeout: 10000,
  })
  await expect(review.getByRole('alert')).toContainText('StellarExpert tag: malicious')
  await review.getByText('Why this tier?').click()
  if (process.env.DIRECTORY_SCREENSHOT)
    await review.screenshot({ path: process.env.DIRECTORY_SCREENSHOT, fullPage: true })
  await clickAndClose(review, review.getByRole('button', { name: 'Cancel' }))
  await expect(outcome).resolves.toMatchObject({ outcome: 'rejected' })
})
