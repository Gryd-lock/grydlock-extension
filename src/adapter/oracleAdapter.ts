import scores from 'grydlock-testkit/scores.json'
import { CircuitBreakerOracle, OracleError, type RiskOracle } from 'grydlock-oracle-adapter'
import { ORACLE_BREAKER_COOLDOWN_MS, ORACLE_BREAKER_FAILURE_THRESHOLD } from './config'
import { reviewOracle } from './sorobanRpcTransport'

/**
 * Which score source the extension consults for destination risk. `off` is
 * the default: the extension then shows its local transaction review only
 * and never fabricates a destination score.
 */
export type OracleSourceConfig =
  | { kind: 'off' }
  | { kind: 'testkit-fixtures' }
  | { kind: 'soroban'; contractId: string; rpcUrl: string; networkPassphrase: string }

export const DEFAULT_ORACLE_SOURCE: OracleSourceConfig = { kind: 'off' }

/** Typed outcome of asking the configured oracle about one destination. */
export type ScoreLookup =
  | { status: 'available'; score: number }
  /** The oracle answered, but has no score for this destination. */
  | { status: 'unscored' }
  /** The oracle was configured but could not answer (timeout, network, breaker open, bad response). */
  | { status: 'unavailable' }

class UnscoredDestination extends Error {
  constructor() {
    super('Destination not present in the configured score source.')
    this.name = 'UnscoredDestination'
  }
}

class TestkitFixtureOracle implements RiskOracle {
  async getScore(destination: string): Promise<number> {
    if (!Object.prototype.hasOwnProperty.call(scores, destination)) throw new UnscoredDestination()
    return scores[destination as keyof typeof scores]
  }
}

function buildOracle(source: Exclude<OracleSourceConfig, { kind: 'off' }>): RiskOracle {
  switch (source.kind) {
    case 'testkit-fixtures':
      return new TestkitFixtureOracle()
    case 'soroban':
      // Recheck ledger freshness on every signing request.
      return new CircuitBreakerOracle(reviewOracle(source), {
        failureThreshold: ORACLE_BREAKER_FAILURE_THRESHOLD,
        cooldownWindow: ORACLE_BREAKER_COOLDOWN_MS,
      })
  }
}

// One instance per distinct configuration, so breaker state
// persist across requests and never leak between sources or networks.
const oracles = new Map<string, RiskOracle>()

/** Builds (or reuses) the oracle for a source, or `null` when scoring is switched off. */
export function createRiskOracle(source: OracleSourceConfig): RiskOracle | null {
  if (source.kind === 'off') return null
  const key = JSON.stringify(source)
  let oracle = oracles.get(key)
  if (!oracle) {
    oracle = buildOracle(source)
    oracles.set(key, oracle)
  }
  return oracle
}

function isUnscoredError(error: unknown): boolean {
  return (
    error instanceof UnscoredDestination ||
    (error instanceof OracleError &&
      (error.code === 'UNRECOGNIZED_DESTINATION' || error.code === 'SCORE_NOT_YET_COMPUTED'))
  )
}

/** Asks `oracle` for one destination's score, classifying every failure instead of inventing a number. */
export async function lookupScore(oracle: RiskOracle, destination: string): Promise<ScoreLookup> {
  try {
    const score = await oracle.getScore(destination)
    return Number.isInteger(score) && score >= 0 && score <= 100
      ? { status: 'available', score }
      : { status: 'unavailable' }
  } catch (error) {
    return isUnscoredError(error) ? { status: 'unscored' } : { status: 'unavailable' }
  }
}
