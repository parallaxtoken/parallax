/**
 * ParallaxCctpClient & ParallaxRouterClient
 * Official @parallax/stellar-sdk Soroban clients for cross-chain stock execution
 * and on-chain Stellar asset -> USDC routing.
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
  AQUARIUS_SIMULATION_SOURCE,
  DEFAULT_SOROBAN_MAINNET_RPC,
  DEFAULT_SOROBAN_TESTNET_RPC,
  STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL,
  STELLAR_MAINNET_PASSPHRASE,
  STELLAR_TESTNET_PASSPHRASE,
} from '../constants.js';

export interface ParallaxCctpClientConfig {
  contractId: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}

export interface BuyStockCrossChainParams {
  user: string;
  amountStroops: bigint;
  destinationDomain: number;
  routeMode: number;
  mintRecipient32: Uint8Array;
  ticker: string;
  minSharesWad: bigint;
  maxFeeStroops: bigint;
  maxWrapperFeeStroops: bigint;
  minFinalityThreshold?: number;
  approvalExpirationLedger: number;
  deadlineSec: bigint;
}

export interface BuyStockCrossChainV2Params extends BuyStockCrossChainParams {
  deliveryRecipient32: Uint8Array;
}

export interface BuyStockCrossChainWithXlmParams {
  user: string;
  xlmAmountStroops: bigint;
  minUsdcOutStroops: bigint;
  destinationDomain: number;
  routeMode: number;
  mintRecipient32: Uint8Array;
  deliveryRecipient32: Uint8Array;
  ticker: string;
  minSharesWad: bigint;
  maxFeeStroops: bigint;
  maxWrapperFeeStroops: bigint;
  minFinalityThreshold?: number;
  approvalExpirationLedger: number;
  deadlineSec: bigint;
  useContractSwap: boolean;
}

function assertBytes32(bytes: Uint8Array, fieldName: string): Buffer {
  if (bytes.length !== 32) {
    throw new Error(`${fieldName} must be exactly 32 bytes`);
  }
  return Buffer.from(bytes);
}

function scMapEntry(key: string, val: xdr.ScVal): xdr.ScMapEntry {
  return new xdr.ScMapEntry({
    key: xdr.ScVal.scvSymbol(key),
    val,
  });
}

export interface SwapAssetToUsdcParams {
  user: string;
  assetInContractId: string;
  amountInStroops: bigint;
  minUsdcOutStroops: bigint;
}

export class ParallaxCctpClient {
  public readonly contractId: string;
  public readonly rpcUrl: string;
  public readonly networkPassphrase: string;
  public readonly contract: Contract;
  public readonly server: rpc.Server;

  constructor(config: ParallaxCctpClientConfig) {
    this.contractId = config.contractId;
    this.rpcUrl = config.rpcUrl ?? DEFAULT_SOROBAN_TESTNET_RPC;
    this.networkPassphrase = config.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;
    this.contract = new Contract(this.contractId);
    this.server = new rpc.Server(this.rpcUrl, {
      allowHttp: this.rpcUrl.startsWith('http://'),
    });
  }

  /**
   * Builds the Soroban `buy_stock_cross_chain` operation with keys sorted lexicographically
   * to match Rust `#[contracttype] CrossChainStockRequest`.
   */
  public buildBuyStockCrossChainOp(params: BuyStockCrossChainParams): xdr.Operation {
    if (params.mintRecipient32.length !== 32) {
      throw new Error('mintRecipient32 must be exactly 32 bytes');
    }

    const reqScVal = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('amount'),
        val: nativeToScVal(params.amountStroops, { type: 'i128' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('approval_expiration_ledger'),
        val: nativeToScVal(params.approvalExpirationLedger, { type: 'u32' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('deadline'),
        val: nativeToScVal(params.deadlineSec, { type: 'u64' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('destination_domain'),
        val: nativeToScVal(params.destinationDomain, { type: 'u32' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('max_fee'),
        val: nativeToScVal(params.maxFeeStroops, { type: 'i128' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('max_wrapper_fee'),
        val: nativeToScVal(params.maxWrapperFeeStroops, { type: 'i128' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('min_finality_threshold'),
        val: nativeToScVal(params.minFinalityThreshold ?? 1000, { type: 'u32' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('min_shares_wad'),
        val: nativeToScVal(params.minSharesWad, { type: 'i128' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('mint_recipient'),
        val: xdr.ScVal.scvBytes(Buffer.from(params.mintRecipient32)),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('route_mode'),
        val: xdr.ScVal.scvU32(params.routeMode),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('ticker'),
        val: xdr.ScVal.scvSymbol(params.ticker.toUpperCase()),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('user'),
        val: new Address(params.user).toScVal(),
      }),
    ]);

    return this.contract.call('buy_stock_cross_chain', reqScVal);
  }

  /**
   * Builds the Soroban `buy_stock_cross_chain_v2` operation with 13 keys sorted lexicographically
   * to match Rust `#[contracttype] CrossChainStockRequestV2`.
   */
  public buildBuyStockCrossChainV2Op(params: BuyStockCrossChainV2Params): xdr.Operation {
    const mintRecipient = assertBytes32(params.mintRecipient32, 'mintRecipient32');
    const deliveryRecipient = assertBytes32(params.deliveryRecipient32, 'deliveryRecipient32');

    const reqScVal = xdr.ScVal.scvMap([
      scMapEntry('amount', nativeToScVal(params.amountStroops, { type: 'i128' })),
      scMapEntry(
        'approval_expiration_ledger',
        nativeToScVal(params.approvalExpirationLedger, { type: 'u32' })
      ),
      scMapEntry('deadline', nativeToScVal(params.deadlineSec, { type: 'u64' })),
      scMapEntry('delivery_recipient', xdr.ScVal.scvBytes(deliveryRecipient)),
      scMapEntry('destination_domain', nativeToScVal(params.destinationDomain, { type: 'u32' })),
      scMapEntry('max_fee', nativeToScVal(params.maxFeeStroops, { type: 'i128' })),
      scMapEntry('max_wrapper_fee', nativeToScVal(params.maxWrapperFeeStroops, { type: 'i128' })),
      scMapEntry(
        'min_finality_threshold',
        nativeToScVal(params.minFinalityThreshold ?? 1000, { type: 'u32' })
      ),
      scMapEntry('min_shares_wad', nativeToScVal(params.minSharesWad, { type: 'i128' })),
      scMapEntry('mint_recipient', xdr.ScVal.scvBytes(mintRecipient)),
      scMapEntry('route_mode', xdr.ScVal.scvU32(params.routeMode)),
      scMapEntry('ticker', xdr.ScVal.scvSymbol(params.ticker.toUpperCase())),
      scMapEntry('user', new Address(params.user).toScVal()),
    ]);

    return this.contract.call('buy_stock_cross_chain_v2', reqScVal);
  }

  /**
   * Builds the Soroban `buy_stock_cross_chain_with_xlm` operation with 15 keys sorted lexicographically
   * to match Rust `#[contracttype] CrossChainXlmStockRequest`.
   */
  public buildBuyStockCrossChainWithXlmOp(params: BuyStockCrossChainWithXlmParams): xdr.Operation {
    if (params.xlmAmountStroops <= 0n) {
      throw new Error('xlmAmountStroops must be positive');
    }
    if (params.minUsdcOutStroops <= 0n) {
      throw new Error('minUsdcOutStroops must be positive');
    }
    const mintRecipient = assertBytes32(params.mintRecipient32, 'mintRecipient32');
    const deliveryRecipient = assertBytes32(params.deliveryRecipient32, 'deliveryRecipient32');

    const reqScVal = xdr.ScVal.scvMap([
      scMapEntry(
        'approval_expiration_ledger',
        nativeToScVal(params.approvalExpirationLedger, { type: 'u32' })
      ),
      scMapEntry('deadline', nativeToScVal(params.deadlineSec, { type: 'u64' })),
      scMapEntry('delivery_recipient', xdr.ScVal.scvBytes(deliveryRecipient)),
      scMapEntry('destination_domain', nativeToScVal(params.destinationDomain, { type: 'u32' })),
      scMapEntry('max_fee', nativeToScVal(params.maxFeeStroops, { type: 'i128' })),
      scMapEntry('max_wrapper_fee', nativeToScVal(params.maxWrapperFeeStroops, { type: 'i128' })),
      scMapEntry(
        'min_finality_threshold',
        nativeToScVal(params.minFinalityThreshold ?? 1000, { type: 'u32' })
      ),
      scMapEntry('min_shares_wad', nativeToScVal(params.minSharesWad, { type: 'i128' })),
      scMapEntry('min_usdc_out', nativeToScVal(params.minUsdcOutStroops, { type: 'i128' })),
      scMapEntry('mint_recipient', xdr.ScVal.scvBytes(mintRecipient)),
      scMapEntry('route_mode', xdr.ScVal.scvU32(params.routeMode)),
      scMapEntry('ticker', xdr.ScVal.scvSymbol(params.ticker.toUpperCase())),
      scMapEntry('use_contract_swap', nativeToScVal(params.useContractSwap, { type: 'bool' })),
      scMapEntry('user', new Address(params.user).toScVal()),
      scMapEntry('xlm_amount', nativeToScVal(params.xlmAmountStroops, { type: 'i128' })),
    ]);

    return this.contract.call('buy_stock_cross_chain_with_xlm', reqScVal);
  }

  private async prepareOpTx(user: string, op: xdr.Operation, fee: string) {
    const source = await this.server.getAccount(user);
    const tx = new TransactionBuilder(source, {
      fee,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(90)
      .build();
    return this.server.prepareTransaction(tx);
  }

  /** Prepares an unsigned Soroban transaction ready for Freighter or keypair signing. */
  public async prepareBuyStockCrossChainTx(params: BuyStockCrossChainParams) {
    return this.prepareOpTx(params.user, this.buildBuyStockCrossChainOp(params), '200000');
  }

  /** Prepares an unsigned 1-signature v2 USDC CCTP Soroban transaction ready for signing. */
  public async prepareBuyStockCrossChainV2Tx(params: BuyStockCrossChainV2Params) {
    return this.prepareOpTx(params.user, this.buildBuyStockCrossChainV2Op(params), '500000');
  }

  /** Prepares an unsigned 1-signature XLM -> Aquarius -> CCTP Soroban transaction ready for signing. */
  public async prepareBuyStockCrossChainWithXlmTx(params: BuyStockCrossChainWithXlmParams) {
    return this.prepareOpTx(params.user, this.buildBuyStockCrossChainWithXlmOp(params), '500000');
  }
}

/**
 * Estimates the USDC output (in 7-decimal stroops) for swapping `xlmStroops` on the
 * Aquarius Constant-Product XLM/USDC pool (`estimate_swap(0, 1, xlmStroops)`).
 */
export async function estimateAquariusXlmToUsdc(params: {
  rpcUrl?: string;
  networkPassphrase?: string;
  poolContractId?: string;
  xlmStroops: bigint;
  sourceAccount?: string;
  server?: rpc.Server;
}): Promise<bigint> {
  if (params.xlmStroops <= 0n) {
    throw new Error('xlmStroops must be positive');
  }

  const rpcUrl = params.rpcUrl ?? DEFAULT_SOROBAN_MAINNET_RPC;
  const server =
    params.server ??
    new rpc.Server(rpcUrl, {
      allowHttp: rpcUrl.startsWith('http://'),
    });
  const pool = new Contract(params.poolContractId ?? STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL);
  const source = new Account(params.sourceAccount ?? AQUARIUS_SIMULATION_SOURCE, '0');

  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: params.networkPassphrase ?? STELLAR_MAINNET_PASSPHRASE,
  })
    .addOperation(
      pool.call(
        'estimate_swap',
        nativeToScVal(0, { type: 'u32' }),
        nativeToScVal(1, { type: 'u32' }),
        nativeToScVal(params.xlmStroops, { type: 'u128' })
      )
    )
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) {
    const err =
      'error' in sim && typeof sim.error === 'string'
        ? sim.error
        : 'Unknown Aquarius simulation error';
    throw new Error(`estimateAquariusXlmToUsdc simulation failed: ${err}`);
  }
  return BigInt(scValToNative(sim.result.retval));
}

export class ParallaxRouterClient {
  public readonly contractId: string;
  public readonly rpcUrl: string;
  public readonly networkPassphrase: string;
  public readonly contract: Contract;
  public readonly server: rpc.Server;

  constructor(config: ParallaxCctpClientConfig) {
    this.contractId = config.contractId;
    this.rpcUrl = config.rpcUrl ?? DEFAULT_SOROBAN_TESTNET_RPC;
    this.networkPassphrase = config.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;
    this.contract = new Contract(this.contractId);
    this.server = new rpc.Server(this.rpcUrl, {
      allowHttp: this.rpcUrl.startsWith('http://'),
    });
  }

  /** Builds the Soroban `swap_asset_to_usdc` operation (e.g. native XLM SAC -> settlement USDC). */
  public buildSwapAssetToUsdcOp(params: SwapAssetToUsdcParams): xdr.Operation {
    return this.contract.call(
      'swap_asset_to_usdc',
      new Address(params.user).toScVal(),
      new Address(params.assetInContractId).toScVal(),
      nativeToScVal(params.amountInStroops, { type: 'i128' }),
      nativeToScVal(params.minUsdcOutStroops, { type: 'i128' })
    );
  }

  /** Prepares an unsigned Soroban transaction for `swap_asset_to_usdc`. */
  public async prepareSwapAssetToUsdcTx(params: SwapAssetToUsdcParams) {
    const source = await this.server.getAccount(params.user);
    const tx = new TransactionBuilder(source, {
      fee: '200000',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.buildSwapAssetToUsdcOp(params))
      .setTimeout(90)
      .build();
    return this.server.prepareTransaction(tx);
  }
}
