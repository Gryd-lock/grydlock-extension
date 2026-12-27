import type { AggregatedReview, ReviewFinding } from './model'
import { mostSevere } from './model'

const TWO_LABEL_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.jp',
  'co.nz',
  'com.br',
  'co.in',
  'co.za',
])

export interface OriginParts {
  origin: string
  scheme: string
  prefix: string
  registrable: string
  port: string
  isPunycode: boolean
  isInsecure: boolean
}

/**
 * Normalizes a candidate URL or origin string to scheme + host + non-default
 * port only. Returns null for missing, malformed, or opaque ('null') origins.
 * Standard URL serialization also keeps IDN hosts in ASCII punycode form.
 */
export function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    return parsed.origin === 'null' ? null : parsed.origin
  } catch {
    return null
  }
}

export function isLocalhostHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '[::1]' ||
    normalized.endsWith('.localhost')
  )
}

export function isInsecureOrigin(origin: string): boolean {
  const normalized = normalizeOrigin(origin)
  if (!normalized) return false
  const parsed = new URL(normalized)
  if (parsed.protocol === 'https:') return false
  if (parsed.protocol === 'http:' && isLocalhostHostname(parsed.hostname)) return false
  return true
}

function splitRegistrableDomain(hostname: string): { prefix: string; registrable: string } {
  if (!hostname.includes('.') || hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return { prefix: '', registrable: hostname }
  }
  const labels = hostname.split('.')
  if (labels.length <= 2) {
    return { prefix: '', registrable: hostname }
  }
  const lastTwo = labels.slice(-2).join('.').toLowerCase()
  const registrableLabelCount = TWO_LABEL_PUBLIC_SUFFIXES.has(lastTwo) && labels.length >= 3 ? 3 : 2
  const splitIndex = labels.length - registrableLabelCount
  if (splitIndex <= 0) {
    return { prefix: '', registrable: hostname }
  }
  return {
    prefix: `${labels.slice(0, splitIndex).join('.')}.`,
    registrable: labels.slice(splitIndex).join('.'),
  }
}

export function parseOriginParts(raw: string | null | undefined): OriginParts | null {
  const origin = normalizeOrigin(raw)
  if (!origin) return null
  const parsed = new URL(origin)
  const { prefix, registrable } = splitRegistrableDomain(parsed.hostname)
  const isPunycode = parsed.hostname
    .split('.')
    .some((label) => label.toLowerCase().startsWith('xn--'))
  return {
    origin,
    scheme: `${parsed.protocol}//`,
    prefix,
    registrable,
    port: parsed.port ? `:${parsed.port}` : '',
    isPunycode,
    isInsecure: isInsecureOrigin(origin),
  }
}

export function insecureOriginFinding(origin: string | null | undefined): ReviewFinding | null {
  const normalized = normalizeOrigin(origin)
  if (!normalized || !isInsecureOrigin(normalized)) return null
  return {
    code: 'insecure-origin',
    severity: 'warning',
    title: 'Insecure connection',
    detail: `This request came from ${normalized}, which does not use HTTPS.`,
  }
}

/**
 * Adds a warning finding when the requesting origin is non-HTTPS and not
 * localhost, recomputing aggregated severity so it cannot display as low risk.
 */
export function withOriginFindings(
  aggregated: AggregatedReview,
  origin: string | null | undefined,
): AggregatedReview {
  const finding = insecureOriginFinding(origin)
  if (!finding) return aggregated
  if (aggregated.findings.some((item) => item.code === finding.code)) return aggregated
  const findings = [...aggregated.findings, finding]
  return {
    ...aggregated,
    findings,
    severity: mostSevere(findings),
  }
}
