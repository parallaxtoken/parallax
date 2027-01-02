/**
 * Swappable Custody & Conversion Adapter interface (Phase B — DTCC Ecosystem Readiness).
 *
 * Mirrors the DTCC Tokenization Service / Way-2 regulated partner lifecycle behind a single
 * interface so Parallax can test against Dinari Sandbox today and later plug in Dinari
 * Production (Base Mainnet) or Alpaca ITN / DTCC DTS (Stellar H1 2027) without rewriting
 * Shelf, Buy/Sell, or ParallaxAgentVault.
 *
 * IMPORTANT: KYC onboarding is intentionally DEFERRED (`kycMode: 'DEFERRED'`). Existing
 * instant Stellar -> Base/Solana/Robinhood/BSC routes remain untouched and ungated.
 */

import type { AssetBackingModel, JurisdictionScope } from '@parallax/registry';

export type CustodyProviderId = 'dinari-sandbox' | 'alpaca-itn' | 'dtcc-dts';
export type CustodyEnvironment = 'sandbox' | 'production';
export type CustodyKycMode = 'DEFERRED' | 'MANAGED_PARTNER' | 'BYO_KYC';

export type CustodyErrorCode =
  | 'NOT_CONFIGURED'
  | 'SANDBOX_ONLY'
  | 'UPSTREAM_ERROR'
  | 'INVALID_PARAMS';

export type CustodyResult<T> =
  | {
      ok: true;
      provider: CustodyProviderId;
      environment: CustodyEnvironment;
      fetchedAt: string;
      data: T;
    }
  | {
      ok: false;
      provider: CustodyProviderId;
      environment: CustodyEnvironment;
      code: CustodyErrorCode;
      message: string;
      httpStatus?: number;
    };

export interface CustodyAdapterStatus {
  provider: CustodyProviderId;
  environment: CustodyEnvironment;
  configured: boolean;
  baseUrl: string;
  targetMarket: JurisdictionScope;
  kycMode: CustodyKycMode;
  backingModel: AssetBackingModel;
  supportedChains: ReadonlyArray<{
    name: string;
    chainId: number;
    role: 'settlement' | 'sandbox';
  }>;
  note: string;
}

export interface CustodyStockInfo {
  id: string;
  ticker: string;
  name: string;
  cusip: string | null;
  isFractionable: boolean;
  isActive: boolean;
  tokens: Array<{
    chainId: number;
    symbol: string;
    address: string;
  }>;
}

export interface CustodyCorporateAction {
  id: string;
  stockId: string;
  ticker: string;
  kind: 'SPLIT' | 'REVERSE_SPLIT' | 'DIVIDEND' | 'TICKER_CHANGE';
  ratioFrom?: string;
  ratioTo?: string;
  effectiveDate: string;
  status: string;
}

export interface CustodyDividend {
  stockId: string;
  exDate: string;
  payDate: string;
  rateUsd: string;
  currency: string;
}

export interface CustodyMarketHours {
  isMarketOpen: boolean;
  nextSessionOpen: string | null;
  nextSessionClose: string | null;
  currentSession: string;
}

export interface SandboxOrderRequest {
  /** Pre-existing sandbox account ID (KYC/entity creation is intentionally deferred). */
  accountId: string;
  stockId: string;
  ticker: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  paymentTokenAddress: string;
  paymentAmountUsd: string;
  limitPriceUsd?: string;
  chainId: number;
}

export interface SandboxOrderReceipt {
  orderId: string;
  status: string;
  ticker: string;
  side: 'BUY' | 'SELL';
  chainId: number;
  createdAt: string;
  raw?: Record<string, unknown>;
}

export interface CustodyConversionAdapter {
  readonly provider: CustodyProviderId;
  readonly environment: CustodyEnvironment;
  readonly targetMarket: JurisdictionScope;
  readonly kycMode: CustodyKycMode;

  getStatus(): CustodyAdapterStatus;
  listStocks(tickers?: string[]): Promise<CustodyResult<CustodyStockInfo[]>>;
  listSplits(ticker?: string): Promise<CustodyResult<CustodyCorporateAction[]>>;
  listDividends(stockId: string): Promise<CustodyResult<CustodyDividend[]>>;
  getMarketHours(): Promise<CustodyResult<CustodyMarketHours>>;
  submitSandboxOrder(req: SandboxOrderRequest): Promise<CustodyResult<SandboxOrderReceipt>>;
}
