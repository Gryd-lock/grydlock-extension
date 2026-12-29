// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { Networks, nativeToScVal, xdr, rpc } from '@stellar/stellar-sdk'
import {
  type StellarRpcClient,
  GRYDLOCK_TESTNET,
  UnrecognizedDestinationError,
  WrongNetworkError,
} from 'grydlock-oracle-adapter'
import { reviewOracle } from './sorobanRpcTransport'

const CONTRACT = 'CAEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQTD2L'
const DEST = 'GCRNKXJJLZNDLK2EWPX25JISTORCXCF2HYUXMYKF7XWKHMEOHCXVGP4J'

function fakeClient(retval: xdr.ScVal | undefined, overrides: Partial<StellarRpcClient> = {}) {
  const simulateTransaction = vi.fn(
    async () =>
      ({
        id: '1',
        latestLedger: 1000,
        events: [],
        _parsed: true,
        transactionData: undefined,
        minResourceFee: '0',
        result: retval ? { auth: [], retval } : undefined,
      }) as unknown as rpc.Api.SimulateTransactionResponse,
  )
  return {
    getNetwork: vi.fn(async () => ({ passphrase: Networks.TESTNET })),
    simulateTransaction,
    ...overrides,
  } satisfies StellarRpcClient
}

function oracleWith(client: StellarRpcClient, networkPassphrase = Networks.TESTNET) {
  return reviewOracle(
    { rpcUrl: 'https://rpc.example', contractId: CONTRACT, networkPassphrase },
    client,
  )
}

function tuple(score?: number, ageSeconds = 0) {
  const v = xdr.ScVal
  return v.scvVec([
    v.scvVec(
      score === undefined ? [v.scvSymbol('Unscored')] : [v.scvSymbol('Scored'), v.scvU32(score)],
    ),
    nativeToScVal(
      { sequence: 999, timestamp: BigInt(Math.floor(Date.now() / 1000) - ageSeconds) },
      { type: { sequence: ['symbol', 'u32'], timestamp: ['symbol', 'u64'] } },
    ),
    v.scvU32(1),
  ])
}

describe('SorobanRpcLiveTransport through SorobanOracle', () => {
  it('simulates get_score(Target) and reads the versioned tuple', async () => {
    const client = fakeClient(tuple(55))
    await expect(oracleWith(client).getScore(DEST)).resolves.toBe(55)

    const tx = vi.mocked(client.simulateTransaction).mock.calls[0][0] as unknown as {
      operations: Array<{ func: xdr.HostFunction }>
    }
    const invoke = tx.operations[0].func.invokeContract()
    expect(invoke.functionName().toString()).toBe('get_score')
    const target = invoke.args()[0].vec()!
    expect(target[0].sym().toString()).toBe('Address')
    expect(target[1].switch().name).toBe('scvAddress')
  })

  it.each([8 * 86400, -3600])('rejects invalid score age %s', async (age) => {
    await expect(oracleWith(fakeClient(tuple(1, age))).getScore(DEST)).rejects.toThrow()
  })

  it('rejects legacy bare scores', async () => {
    await expect(oracleWith(fakeClient(xdr.ScVal.scvU32(1))).getScore(DEST)).rejects.toThrow()
  })

  it('maps an Unscored enum variant to the package unrecognized-destination error', async () => {
    const client = fakeClient(tuple())
    await expect(oracleWith(client).getScore(DEST)).rejects.toBeInstanceOf(
      UnrecognizedDestinationError,
    )
  })

  it('rejects an RPC node on a different network than the request', async () => {
    const client = fakeClient(nativeToScVal(10, { type: 'u32' }), {
      getNetwork: vi.fn(async () => ({ passphrase: Networks.PUBLIC })),
    })
    await expect(oracleWith(client).getScore(DEST)).rejects.toBeInstanceOf(WrongNetworkError)
  })

  it('fails (never scores) when the contract returns an unexpected shape or simulation errors', async () => {
    await expect(oracleWith(fakeClient(nativeToScVal('hello'))).getScore(DEST)).rejects.toThrow()
    await expect(oracleWith(fakeClient(undefined)).getScore(DEST)).rejects.toThrow()
    const failing = fakeClient(undefined, {
      simulateTransaction: vi.fn(
        async () =>
          ({
            id: '1',
            latestLedger: 1,
            events: [],
            _parsed: true,
            error: 'HostError: contract not found',
          }) as unknown as rpc.Api.SimulateTransactionResponse,
      ),
    })
    await expect(oracleWith(failing).getScore(DEST)).rejects.toThrow()
  })
})

it('refuses the reference registry outside testnet before transmitting a target', async () => {
  const client = fakeClient(tuple(55))
  const oracle = reviewOracle({ ...GRYDLOCK_TESTNET, networkPassphrase: Networks.PUBLIC }, client)
  await expect(oracle.getScore(DEST)).rejects.toThrow(/testnet only/)
  expect(client.simulateTransaction).not.toHaveBeenCalled()
})
