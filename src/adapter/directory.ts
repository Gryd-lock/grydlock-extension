import { Networks, StrKey } from '@stellar/stellar-sdk'
import type { TransactionReview, ReviewFinding } from '../review/model'

const endpoint = 'https://api.stellar.expert/explorer/directory'
const maxAddresses = 20
let retryAfter = 0

function canonical(value: string): string | undefined {
  if (StrKey.isValidEd25519PublicKey(value) || StrKey.isValidContract(value)) return value
  if (StrKey.isValidMed25519PublicKey(value)) {
    return StrKey.encodeEd25519PublicKey(StrKey.decodeMed25519PublicKey(value).subarray(0, 32))
  }
}

/** Only collect typed targets. Never use memos, arbitrary contract arguments or display strings. */
export function directoryTargets(review: TransactionReview) {
  const addresses = new Set<string>()
  for (const operation of review.operations) {
    for (const target of operation.targets) {
      const candidate =
        target.type === 'asset'
          ? target.value.split(':')[1]
          : target.type === 'contract' || target.type === 'account'
            ? target.value
            : undefined
      const id = candidate && canonical(candidate)
      if (id) addresses.add(id)
      const issuer = target.asset?.split(':')[1]
      if (issuer && StrKey.isValidEd25519PublicKey(issuer)) addresses.add(issuer)
    }
  }
  return [...addresses]
}

export function directoryFlags(data: unknown, requested: string[]): ReviewFinding[] {
  const records = (data as { _embedded?: { records?: unknown } } | null)?._embedded?.records
  if (!Array.isArray(records) || records.length > requested.length)
    throw Error('Invalid directory response')
  const seen = new Set<string>()
  const findings: ReviewFinding[] = []
  for (const row of records) {
    if (
      !row ||
      !requested.includes(row.address) ||
      seen.has(row.address) ||
      !Array.isArray(row.tags) ||
      !row.tags.every((tag: unknown) => typeof tag === 'string')
    ) {
      throw Error('Invalid directory record')
    }
    seen.add(row.address)
    const malicious = row.tags.includes('malicious')
    if (!malicious && !row.tags.includes('unsafe')) continue
    findings.push({
      code: 'directory-' + row.address,
      severity: malicious ? 'critical' : 'high',
      title: malicious ? 'StellarExpert tag: malicious' : 'StellarExpert tag: unsafe',
      detail:
        row.address +
        ' is flagged in the public directory. Cancel and independently verify the recipient, contract or issuer. Tags can be disputed or outdated.',
    })
  }
  if (!findings.length)
    findings.push({
      code: 'directory-no-match',
      severity: 'info',
      title: 'No matching risk tags',
      detail:
        'StellarExpert returned no malicious or unsafe tag for the checked addresses. This does not establish safety.',
    })
  return findings
}

export async function checkDirectory(review: TransactionReview): Promise<ReviewFinding[]> {
  if (review.networkPassphrase !== Networks.PUBLIC) return []
  const addresses = directoryTargets(review)
  if (addresses.length === 0)
    return [
      {
        code: 'directory-empty',
        severity: 'info',
        title: 'No eligible directory targets',
        detail: 'No account, contract or issuer was checked.',
      },
    ]
  try {
    if (addresses.length > maxAddresses || Date.now() < retryAfter) throw Error('Directory limit')
    const url = new URL(endpoint)
    url.searchParams.set('limit', String(maxAddresses))
    for (const id of addresses) url.searchParams.append('address[]', id)
    const response = await fetch(url, {
      signal: AbortSignal.timeout(4000),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    if (response.status === 429) retryAfter = Date.now() + 60000
    if (!response.ok) throw Error('Directory unavailable')
    return directoryFlags(await response.json(), addresses)
  } catch {
    return [
      {
        code: 'directory-unavailable',
        severity: 'warning',
        title: 'Directory check unavailable',
        detail:
          addresses.length > maxAddresses
            ? 'More than 20 addresses. No identifiers were sent.'
            : 'StellarExpert could not be verified. Treat the risk as unknown.',
      },
    ]
  }
}
