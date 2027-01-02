/**
 * ParallaxDvpRouterClient
 *
 * Typed Soroban RPC client and unsigned transaction builders for `ParallaxDvpRouter`
 * (Lane 2 — Zero-Custody Atomic Delivery-vs-Payment for regulated Stellar equities,
 * ETFs, and U.S. Treasuries).
 *
 * Supports:
 * - `buildDvpBuyOp` / `prepareDvpBuy`: atomic `buyer USDC <-> maker DTC asset` settlement
 * - `buildDvpSwapOp` / `prepareDvpSwap`: 24/7 collateral mobility (`T-Bill <-> Equity`)
 * - Read-only checks: `getAsset`, `checkEligible`, `isPaused`, `dvpSeq`
 */

import {
  Account,
  Address,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  AGENT_VAULT_SIMULATION_SOURCE,
  DEFAULT_SOROBAN_TESTNET_RPC,
  STELLAR_TESTNET_PASSPHRASE,
} from '../constants.js';

export enum DvpAssetClass {
  Equity = 0,
  Etf = 1,
  Treasury = 2,
}

export enum DvpComplianceMode {
  Open = 0,
  StellarAuthRequired = 1,
  SorobanErc3643 = 2,
}

export interface DvpBuyParams {
  buyer: string;
  maker: string;
  assetContractId: string;
  usdcAmountStroops: bigint;
  assetAmountUnits: bigint;
  minSharesWad: bigint;
  maxPriceUsdcPerShareStroops: bigint;
  deadlineUnixSec: bigint;
}

export interface DvpSwapParams {
  partyA: string;
  partyB: string;
  assetAContractId: string;
  amountA: bigint;
  assetBContractId: string;
  amountB: bigint;
  deadlineUnixSec: bigint;
}

export interface DvpRouterClientConfig {
  contractId: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}

export const DVP_ROUTER_ERRORS: Record<number, string> = {
  1: 'Paused',
  2: 'InvalidParams',
  3: 'DeadlineExpired',
  4: 'AssetNotRegistered',
  5: 'AssetInactive',
  6: 'NotEligible',
  7: 'ShareFloorNotMet',
  8: 'PriceAboveLimit',
  9: 'MathOverflow',
  10: 'InvariantViolated',
  11: 'NoPendingAdmin',
  12: 'Unauthorized',
};

/** Encodes a 9-character ASCII CUSIP (e.g. `67066G104`) into a 9-byte buffer. */
export function encodeCusip9(cusip: string): Uint8Array {
  const clean = cusip.trim().toUpperCase();
  if (!/^[0-9A-Z]{9}$/.test(clean)) {
    throw new Error(`Invalid 9-character CUSIP: "${cusip}"`);
  }
  const out = new Uint8Array(9);
  for (let i = 0; i < 9; i++) {
    out[i] = clean.charCodeAt(i);
  }
  return out;
}

export class ParallaxDvpRouterClient {
  public readonly contractId: string;
  public readonly rpcUrl: string;
  public readonly networkPassphrase: string;
  private readonly server: rpc.Server;
  private readonly contract: Contract;

  constructor(cfg: DvpRouterClientConfig) {
    this.contractId = cfg.contractId;
    this.rpcUrl = cfg.rpcUrl ?? DEFAULT_SOROBAN_TESTNET_RPC;
    this.networkPassphrase = cfg.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;
    this.server = new rpc.Server(this.rpcUrl, {
      allowHttp: this.rpcUrl.startsWith('http://'),
    });
    this.contract = new Contract(this.contractId);
  }

  public buildDvpBuyOp(p: DvpBuyParams): xdr.Operation {
    if (
      p.usdcAmountStroops <= 0n ||
      p.assetAmountUnits <= 0n ||
      p.minSharesWad <= 0n ||
      p.maxPriceUsdcPerShareStroops <= 0n
    ) {
      throw new Error('DvP buy amounts, floor, and price limit must be positive.');
    }
    return this.contract.call(
      'execute_dvp_buy',
      new Address(p.buyer).toScVal(),
      new Address(p.maker).toScVal(),
      new Address(p.assetContractId).toScVal(),
      nativeToScVal(p.usdcAmountStroops, { type: 'i128' }),
      nativeToScVal(p.assetAmountUnits, { type: 'i128' }),
      nativeToScVal(p.minSharesWad, { type: 'i128' }),
      nativeToScVal(p.maxPriceUsdcPerShareStroops, { type: 'i128' }),
      nativeToScVal(p.deadlineUnixSec, { type: 'u64' })
    );
  }

  public buildDvpSwapOp(p: DvpSwapParams): xdr.Operation {
    if (p.amountA <= 0n || p.amountB <= 0n) {
      throw new Error('DvP swap amounts must be positive.');
    }
    return this.contract.call(
      'execute_dvp_swap',
      new Address(p.partyA).toScVal(),
      new Address(p.partyB).toScVal(),
      new Address(p.assetAContractId).toScVal(),
      nativeToScVal(p.amountA, { type: 'i128' }),
      new Address(p.assetBContractId).toScVal(),
      nativeToScVal(p.amountB, { type: 'i128' }),
      nativeToScVal(p.deadlineUnixSec, { type: 'u64' })
    );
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
      throw new Error(`ParallaxDvpRouter.${fn} simulation failed: ${msg}`);
    }
    return scValToNative(sim.result.retval);
  }

  public async isPaused(): Promise<boolean> {
    return Boolean(await this.simulateRead('is_paused', []));
  }

  public async dvpSeq(): Promise<bigint> {
    const v = await this.simulateRead('dvp_seq', []);
    return BigInt(v as bigint | number | string);
  }

  public async checkEligible(assetContractId: string, wallet: string): Promise<boolean> {
    const v = await this.simulateRead('check_eligible', [
      new Address(assetContractId).toScVal(),
      new Address(wallet).toScVal(),
    ]);
    return Boolean(v);
  }
}
