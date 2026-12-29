import {
  GRYDLOCK_TESTNET,
  createSorobanOracle,
  type StellarRpcClient,
  type RiskOracle,
} from 'grydlock-oracle-adapter'
import { ORACLE_TIMEOUT_MS } from './config'

/** Use the contract's ledger stamp, never the RPC node's latest close time. */
export function reviewOracle(
  target: { rpcUrl: string; contractId: string; networkPassphrase: string },
  client?: StellarRpcClient,
): RiskOracle {
  const demo = target.contractId === GRYDLOCK_TESTNET.contractId
  const oracle = createSorobanOracle({
    ...target,
    client,
    environment: 'production',
    allowHttp: ['localhost', '127.0.0.1', '[::1]'].includes(new URL(target.rpcUrl).hostname),
    requestBudgetMs: ORACLE_TIMEOUT_MS,
  })
  return {
    async getScore(destination, options) {
      if (demo && target.networkPassphrase !== GRYDLOCK_TESTNET.networkPassphrase) {
        throw new Error('Synthetic reference data is testnet only')
      }
      const result = await oracle.getScoreDetailed(destination, options)
      if (
        (!demo && result.cacheStatus !== 'live') ||
        result.ledgerCloseTimeUnixMs > Date.now() + 30_000
      ) {
        throw new Error('Score outside the accepted freshness window')
      }
      return result.score
    },
  }
}
