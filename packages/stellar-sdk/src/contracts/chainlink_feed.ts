/**
 * ChainlinkStellarFeedClient
 *
 * Read-only Soroban RPC client for Chainlink's live Stellar Mainnet Data Feeds shared proxy
 * (`CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ`).
 *
 * Verified live Mainnet interface:
 *   - `latest_round(data_id: BytesN<32>, decimals: u32) -> Round { answer: I256, round_id: u64, timestamp: u64 }`
 *   - `decimals(data_id: BytesN<32>) -> u32`
 *   - `description(data_id: BytesN<32>) -> String`
 */

import {
  Account,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  AGENT_VAULT_SIMULATION_SOURCE,
  DEFAULT_SOROBAN_MAINNET_RPC,
  STELLAR_MAINNET_PASSPHRASE,
} from '../constants.js';

const chainlinkDataId = (prefix16Hex: string): string => `0x${prefix16Hex.padEnd(64, '0')}`;

export const CHAINLINK_STELLAR_MAINNET_PROXY =
  'CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ';

export const CHAINLINK_STELLAR_MAINNET_FEEDS = {
  BTC_USD: chainlinkDataId('01a0b4d920000332'),
  ETH_USD: chainlinkDataId('01d585327c000332'),
} as const;

export interface ChainlinkRound {
  dataId: string;
  answer: bigint;
  decimals: number;
  roundId: bigint;
  timestamp: bigint;
}

export interface ChainlinkFeedClientConfig {
  proxyContractId?: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}

/** Validates and decodes a 32-byte Chainlink `data_id` hex string (`0x` + 64 hex chars). */
export function parseChainlinkDataId(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error(`Invalid Chainlink data_id (expected 32-byte hex): "${hex}"`);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Fail-closed freshness check matching ParallaxOracle staleness bounds. */
export function isChainlinkRoundFresh(
  round: Pick<ChainlinkRound, 'answer' | 'timestamp'>,
  maxAgeSecs: number,
  nowSec = Math.floor(Date.now() / 1000)
): boolean {
  if (round.answer <= 0n) return false;
  if (!Number.isFinite(maxAgeSecs) || maxAgeSecs <= 0) return false;
  const age = Math.abs(nowSec - Number(round.timestamp));
  return age <= maxAgeSecs;
}

/** Formats a scaled integer Chainlink answer to a fixed decimal string without float loss. */
export function formatChainlinkPrice(answer: bigint, decimals: number): string {
  if (decimals < 0 || decimals > 18) {
    throw new Error(`Unsupported Chainlink decimals: ${decimals}`);
  }
  const neg = answer < 0n;
  const abs = neg ? -answer : answer;
  if (decimals === 0) return `${neg ? '-' : ''}${abs.toString()}`;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(decimals, '0');
  return `${neg ? '-' : ''}${whole.toString()}.${frac}`;
}

export class ChainlinkStellarFeedClient {
  public readonly proxyContractId: string;
  public readonly rpcUrl: string;
  public readonly networkPassphrase: string;
  private readonly server: rpc.Server;
  private readonly contract: Contract;

  constructor(cfg: ChainlinkFeedClientConfig = {}) {
    this.proxyContractId = cfg.proxyContractId ?? CHAINLINK_STELLAR_MAINNET_PROXY;
    this.rpcUrl = cfg.rpcUrl ?? DEFAULT_SOROBAN_MAINNET_RPC;
    this.networkPassphrase = cfg.networkPassphrase ?? STELLAR_MAINNET_PASSPHRASE;
    this.server = new rpc.Server(this.rpcUrl, {
      allowHttp: this.rpcUrl.startsWith('http://'),
    });
    this.contract = new Contract(this.proxyContractId);
  }

  private async simulateRead(fn: string, args: xdr.ScVal[]): Promise<unknown> {
    const dummy = new Account(AGENT_VAULT_SIMULATION_SOURCE, '0');
    const tx = new TransactionBuilder(dummy, {
      fee: '100',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.contract.call(fn, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      const msg = rpc.Api.isSimulationError(sim) ? sim.error : 'no return value';
      throw new Error(`Chainlink proxy ${fn} simulation failed: ${msg}`);
    }
    return scValToNative(sim.result.retval);
  }

  /** Reads `decimals(data_id)` from the shared Chainlink proxy. */
  public async decimals(dataIdHex: string): Promise<number> {
    const bytes = parseChainlinkDataId(dataIdHex);
    const val = await this.simulateRead('decimals', [
      nativeToScVal(bytes, { type: 'bytes' }),
    ]);
    return Number(val);
  }

  /** Reads `description(data_id)` from the shared Chainlink proxy. */
  public async description(dataIdHex: string): Promise<string> {
    const bytes = parseChainlinkDataId(dataIdHex);
    const val = await this.simulateRead('description', [
      nativeToScVal(bytes, { type: 'bytes' }),
    ]);
    return String(val);
  }

  /**
   * Reads `latest_round(data_id, decimals)` from Chainlink's shared Stellar proxy.
   * Defaults to 8 decimals (standard USD feed precision) if `decimals` is omitted.
   */
  public async latestRound(dataIdHex: string, decimals = 8): Promise<ChainlinkRound> {
    const bytes = parseChainlinkDataId(dataIdHex);
    const raw = (await this.simulateRead('latest_round', [
      nativeToScVal(bytes, { type: 'bytes' }),
      nativeToScVal(decimals, { type: 'u32' }),
    ])) as {
      answer: bigint | number | string;
      round_id: bigint | number | string;
      timestamp: bigint | number | string;
    };

    return {
      dataId: dataIdHex.toLowerCase(),
      answer: BigInt(raw.answer),
      decimals,
      roundId: BigInt(raw.round_id),
      timestamp: BigInt(raw.timestamp),
    };
  }
}
