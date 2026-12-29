import { Asset, Networks, type OperationRecord } from '@stellar/stellar-sdk'
import type { ReviewFinding } from '../review/model'

// Public network only. Recheck https://centre.io/.well-known/stellar.toml on each release.
export const CIRCLE_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'

/** Inspect decoded SDK assets only. Never send asset choices to a third party. */
export function assetIdentityFindings(
  raw: OperationRecord,
  network: string,
  operationIndex: number,
) {
  const findings: ReviewFinding[] = []
  const seen = new Set<string>()
  for (const value of Object.values(raw).flat()) {
    if (!(value instanceof Asset) || value.isNative()) continue
    const code = value.getCode()
    const issuer = value.getIssuer()
    const key = code + ':' + issuer
    if (seen.has(key)) continue
    seen.add(key)
    const resemblesXlm = code.toUpperCase() === 'XLM'
    const otherUsdc =
      network === Networks.PUBLIC &&
      code.toUpperCase() === 'USDC' &&
      (issuer !== CIRCLE_USDC_ISSUER || code !== 'USDC')
    if (resemblesXlm || otherUsdc) {
      findings.push({
        operationIndex,
        code: 'asset-identity-mismatch',
        severity: 'high',
        title: resemblesXlm
          ? 'Issued asset resembles native XLM'
          : 'Asset differs from Circle USDC',
        detail:
          key +
          (resemblesXlm
            ? ' is an issued token. Native lumens have no issuer.'
            : ' differs from USDC:' +
              CIRCLE_USDC_ISSUER +
              '. Verify the code and issuer before signing.'),
      })
    }
  }
  return findings
}
