import { describe, expect, it } from 'vitest'
import {
  insecureOriginFinding,
  isInsecureOrigin,
  isLocalhostHostname,
  normalizeOrigin,
  parseOriginParts,
  withOriginFindings,
} from './origin'
import type { AggregatedReview } from './model'

const BASE_REVIEW: AggregatedReview = {
  severity: 'info',
  evidence: [],
  findings: [],
  review: {
    schemaVersion: 1,
    policyVersion: 1,
    networkPassphrase: 'Test SDF Network ; September 2015',
    xdrDigest: 'a'.repeat(64),
    envelope: { type: 'transaction', source: 'GSOURCE', operationCount: 1 },
    operations: [],
    findings: [],
  },
}

describe('origin helpers', () => {
  it('normalizes URLs to scheme + host + non-default port only', () => {
    expect(normalizeOrigin('https://user:pass@app.stellar.example:8443/sign?x=1#top')).toBe(
      'https://app.stellar.example:8443',
    )
    expect(normalizeOrigin('https://app.stellar.example:443/path')).toBe(
      'https://app.stellar.example',
    )
    expect(normalizeOrigin('http://127.0.0.1:5174/demo')).toBe('http://127.0.0.1:5174')
    expect(normalizeOrigin('about:blank')).toBeNull()
    expect(normalizeOrigin('null')).toBeNull()
    expect(normalizeOrigin('not a url')).toBeNull()
    expect(normalizeOrigin(undefined)).toBeNull()
  })

  it('preserves punycode for IDN hosts', () => {
    const parts = parseOriginParts('https://sub.bücher.example/tx')
    expect(parts).toEqual({
      origin: 'https://sub.xn--bcher-kva.example',
      scheme: 'https://',
      prefix: 'sub.',
      registrable: 'xn--bcher-kva.example',
      port: '',
      isPunycode: true,
      isInsecure: false,
    })
  })

  it('splits registrable domains including common multi-label public suffixes', () => {
    expect(parseOriginParts('https://wallet.stellar-airdrop.example')).toMatchObject({
      prefix: 'wallet.',
      registrable: 'stellar-airdrop.example',
      isPunycode: false,
      isInsecure: false,
    })
    expect(parseOriginParts('https://app.dapp.co.uk:9000')).toMatchObject({
      prefix: 'app.',
      registrable: 'dapp.co.uk',
      port: ':9000',
    })
    expect(parseOriginParts('http://127.0.0.1:5174')).toMatchObject({
      prefix: '',
      registrable: '127.0.0.1',
      port: ':5174',
      isInsecure: false,
    })
    expect(parseOriginParts('http://[::1]:5174')).toMatchObject({
      prefix: '',
      registrable: '[::1]',
      port: ':5174',
      isInsecure: false,
    })
  })

  it('treats only non-HTTPS non-localhost origins as insecure', () => {
    expect(isLocalhostHostname('localhost')).toBe(true)
    expect(isLocalhostHostname('127.0.0.1')).toBe(true)
    expect(isLocalhostHostname('[::1]')).toBe(true)
    expect(isLocalhostHostname('app.localhost')).toBe(true)
    expect(isLocalhostHostname('localhost.evil.example')).toBe(false)

    expect(isInsecureOrigin('https://dapp.example')).toBe(false)
    expect(isInsecureOrigin('http://localhost:5174')).toBe(false)
    expect(isInsecureOrigin('http://127.0.0.1:5174')).toBe(false)
    expect(isInsecureOrigin('http://[::1]:5174')).toBe(false)
    expect(isInsecureOrigin('http://phish.example')).toBe(true)
    expect(isInsecureOrigin('http://localhost.evil.example')).toBe(true)
  })

  it('adds an insecure-origin warning finding and escalates severity once', () => {
    expect(insecureOriginFinding('https://dapp.example')).toBeNull()
    expect(insecureOriginFinding('http://127.0.0.1:5174')).toBeNull()

    const updated = withOriginFindings(BASE_REVIEW, 'http://phish.example/claim')
    expect(updated.severity).toBe('warning')
    expect(updated.findings).toEqual([
      expect.objectContaining({
        code: 'insecure-origin',
        severity: 'warning',
        title: 'Insecure connection',
      }),
    ])

    const again = withOriginFindings(updated, 'http://phish.example/claim')
    expect(again.findings).toHaveLength(1)
  })
})
