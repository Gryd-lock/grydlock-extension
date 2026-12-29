// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { Account, Asset, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk'
import { buildAggregatedReview } from '../intercept/resolveOutcome'
import { displayTier } from '../review/policy'
import { directoryFlags } from './directory'

const id = 'GCRNKXJJLZNDLK2EWPX25JISTORCXCF2HYUXMYKF7XWKHMEOHCXVGP4J'
const source = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
function review(network: string = Networks.PUBLIC) {
  const tx = new TransactionBuilder(new Account(source, '0'), {
    networkPassphrase: network,
    fee: '100',
  })
    .addOperation(Operation.changeTrust({ asset: new Asset('USD', id) }))
    .addOperation(Operation.payment({ destination: id, asset: Asset.native(), amount: '1' }))
    .setTimeout(30)
    .build()
  return buildAggregatedReview(tx.toXDR(), { oracleSource: 'directory' }, network)
}
afterEach(() => {
  vi.unstubAllGlobals()
})
it.each([
  ['malicious', 'critical'],
  ['unsafe', 'high'],
])('checks an issuer and recipient once for %s', async (tag, tier) => {
  const get = vi
    .fn()
    .mockResolvedValue(Response.json({ _embedded: { records: [{ address: id, tags: [tag] }] } }))
  vi.stubGlobal('fetch', get)
  const result = await review()
  expect(displayTier(result!)).toBe(tier)
  expect(get).toHaveBeenCalledTimes(1)
  const [url, options] = get.mock.calls[0]
  expect(url.searchParams.getAll('address[]')).toEqual([id])
  expect(url.href).not.toContain(source)
  expect(options.credentials).toBe('omit')
  expect(options.redirect).toBe('error')
})
it('avoids the directory on testnet', async () => {
  const get = vi.fn()
  vi.stubGlobal('fetch', get)
  await review(Networks.TESTNET)
  expect(get).not.toHaveBeenCalled()
})
it('rejects unrelated records and incomplete responses', () => {
  for (const records of [
    null,
    [{ address: source, tags: ['malicious'] }],
    [{ address: id, tags: 'unsafe' }],
  ]) {
    expect(() => directoryFlags({ _embedded: { records } }, [id])).toThrow()
  }
})
it('never assigns a numeric score to a miss', () => {
  expect(directoryFlags({ _embedded: { records: [] } }, [id])[0].code).toBe('directory-no-match')
})
it('shows interrupted checks and backs off on rate limits', async () => {
  const get = vi.fn().mockResolvedValue(new Response('', { status: 429 }))
  vi.stubGlobal('fetch', get)
  for (let i = 0; i < 2; i++)
    expect((await review())?.findings.some((f) => f.code === 'directory-unavailable')).toBe(true)
  expect(get).toHaveBeenCalledTimes(1)
})
