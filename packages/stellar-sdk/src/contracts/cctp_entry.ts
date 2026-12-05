/**
 * ParallaxCctpClient & ParallaxRouterClient
 * Official @parallax/stellar-sdk Soroban clients for cross-chain stock execution
 * and on-chain Stellar asset -> USDC routing.
 */

import {
  Address,
  Contract,
  Memo,
  nativeToScVal,
  rpc,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_SOROBAN_TESTNET_RPC,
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
  /** Optional 32-byte user-signed destination recipient hash embedded in Stellar tx memo for trustless auto-settlement. */
  memoHash32?: Uint8Array;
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

  /** Prepares an unsigned Soroban transaction ready for Freighter or keypair signing. */
  public async prepareBuyStockCrossChainTx(params: BuyStockCrossChainParams) {
    const source = await this.server.getAccount(params.user);
    const builder = new TransactionBuilder(source, {
      fee: '200000',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.buildBuyStockCrossChainOp(params))
      .setTimeout(90);

    if (params.memoHash32) {
      if (params.memoHash32.length !== 32) {
        throw new Error('memoHash32 must be exactly 32 bytes');
      }
      builder.addMemo(Memo.hash(Buffer.from(params.memoHash32).toString('hex')));
    }

    const tx = builder.build();
    return this.server.prepareTransaction(tx);
  }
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
