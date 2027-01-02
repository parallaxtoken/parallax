/**
 * DTCC Tokenization Service (DTS) Stellar Catalog & Dual-Lane Execution Router.
 *
 * Prepares Parallax for DTCC + Stellar Development Foundation's H1 2027 public-chain
 * rollout covering Russell 1000 equities, major index ETFs (SPY/QQQ), and U.S. Treasuries
 * (24/7 collateral mobility & atomic Delivery-vs-Payment).
 *
 * Config-Flip Design:
 * - Today every DTS entry has `stellarSacAddress: ''` and `status: 'PENDING_H1_2027_DTS'`.
 * - `selectExecutionLane()` routes to Lane 2 (`STELLAR_DTS_DVP`) ONLY when:
 *     1) `dtsFeatureEnabled === true` (`NEXT_PUBLIC_ENABLE_STELLAR_DTS=true`),
 *     2) the asset has a live non-empty Stellar SAC contract ID, AND
 *     3) the user's wallet is DTC-authorized (`walletDtcAuthorized === true`).
 * - Otherwise it falls back cleanly to Lane 1 (`CROSS_CHAIN_CCTP`) with zero KYC friction.
 */

import type {
  AssetBackingModel,
  JurisdictionScope,
  StellarComplianceMode,
} from './stellar';
import { venuesFor, type OrderVenue } from './listings';

export type DtsAssetClass = 'EQUITY' | 'ETF' | 'TREASURY';

export type ExecutionLane = 'STELLAR_DTS_DVP' | 'CROSS_CHAIN_CCTP';

export type DtsAssetStatus = 'PENDING_H1_2027_DTS' | 'TESTNET_PILOT' | 'LIVE_MAINNET';

export interface DtsAssetEntry {
  ticker: string;
  name: string;
  assetClass: DtsAssetClass;
  cusip: string;
  /** Empty until DTCC publishes live Stellar SAC IDs in H1 2027. */
  stellarSacAddress: string;
  /** Empty until DTCC/participant publishes the Stellar issuer G-address. */
  issuerAddress: string;
  backingModel: AssetBackingModel;
  complianceMode: StellarComplianceMode;
  jurisdictionScope: JurisdictionScope;
  /** Optional 32-byte Chainlink Stellar Data Feeds / Smart NAV `data_id` hex. */
  chainlinkDataId: string | null;
  status: DtsAssetStatus;
}

export const DTS_TARGET_CATALOG: readonly DtsAssetEntry[] = [
  // Equities (Russell 1000 flagships)
  {
    ticker: 'NVDA',
    name: 'NVIDIA Corporation (DTC Target)',
    assetClass: 'EQUITY',
    cusip: '67066G104',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'AAPL',
    name: 'Apple Inc. (DTC Target)',
    assetClass: 'EQUITY',
    cusip: '037833100',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'MSFT',
    name: 'Microsoft Corporation (DTC Target)',
    assetClass: 'EQUITY',
    cusip: '594918104',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'TSLA',
    name: 'Tesla, Inc. (DTC Target)',
    assetClass: 'EQUITY',
    cusip: '88160R101',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'AMZN',
    name: 'Amazon.com, Inc. (DTC Target)',
    assetClass: 'EQUITY',
    cusip: '023135106',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'GOOGL',
    name: 'Alphabet Inc. Class A (DTC Target)',
    assetClass: 'EQUITY',
    cusip: '02079K305',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'META',
    name: 'Meta Platforms, Inc. (DTC Target)',
    assetClass: 'EQUITY',
    cusip: '30303M102',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  // Major Index ETFs
  {
    ticker: 'SPY',
    name: 'SPDR S&P 500 ETF Trust (DTC Target)',
    assetClass: 'ETF',
    cusip: '78462F103',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'QQQ',
    name: 'Invesco QQQ Trust (DTC Target)',
    assetClass: 'ETF',
    cusip: '46090E103',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  // U.S. Treasuries (24/7 Collateral Mobility & Repo)
  {
    ticker: 'UST3M',
    name: 'U.S. Treasury 3-Month T-Bill (DTC Target)',
    assetClass: 'TREASURY',
    cusip: '912797000',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
  {
    ticker: 'UST2Y',
    name: 'U.S. Treasury 2-Year Note (DTC Target)',
    assetClass: 'TREASURY',
    cusip: '912828000',
    stellarSacAddress: '',
    issuerAddress: '',
    backingModel: 'DTC_1_TO_1',
    complianceMode: 'STELLAR_AUTH_REQUIRED',
    jurisdictionScope: 'US_AND_GLOBAL',
    chainlinkDataId: null,
    status: 'PENDING_H1_2027_DTS',
  },
] as const;

export function dtsAssetFor(ticker: string, catalog: readonly DtsAssetEntry[] = DTS_TARGET_CATALOG): DtsAssetEntry | null {
  const key = ticker.toUpperCase();
  return catalog.find((a) => a.ticker === key) ?? null;
}

export function dtsAssetsByClass(
  assetClass: DtsAssetClass,
  catalog: readonly DtsAssetEntry[] = DTS_TARGET_CATALOG
): DtsAssetEntry[] {
  return catalog.filter((a) => a.assetClass === assetClass);
}

export interface LaneSelectionInput {
  ticker: string;
  dtsFeatureEnabled: boolean;
  walletDtcAuthorized: boolean;
  /** Optional custom catalog (used by tests or future dynamic overrides). */
  catalog?: readonly DtsAssetEntry[];
}

export interface LaneSelectionResult {
  lane: ExecutionLane;
  ticker: string;
  assetClass: DtsAssetClass | null;
  cusip: string | null;
  stellarSacAddress: string | null;
  fallbackVenues: OrderVenue[];
  reason: string;
}

/**
 * Deterministic Dual-Lane Router:
 * Selects 0-hop Stellar DTS DvP (Lane 2) when the feature flag is enabled, the asset has a
 * live Stellar SAC address, and the wallet is DTC-authorized; otherwise routes cleanly to
 * Lane 1 (`CROSS_CHAIN_CCTP`) so non-whitelisted users never hit a dead end.
 */
export function selectExecutionLane(input: LaneSelectionInput): LaneSelectionResult {
  const ticker = input.ticker.toUpperCase();
  const entry = dtsAssetFor(ticker, input.catalog ?? DTS_TARGET_CATALOG);
  const fallbackVenues = venuesFor(ticker);

  if (
    input.dtsFeatureEnabled &&
    entry &&
    entry.stellarSacAddress.length === 56 &&
    entry.status !== 'PENDING_H1_2027_DTS' &&
    input.walletDtcAuthorized
  ) {
    return {
      lane: 'STELLAR_DTS_DVP',
      ticker,
      assetClass: entry.assetClass,
      cusip: entry.cusip,
      stellarSacAddress: entry.stellarSacAddress,
      fallbackVenues,
      reason: '0-hop Stellar atomic DvP available: DTS feature enabled, live Stellar SAC configured, and wallet is DTC-authorized.',
    };
  }

  let reason = 'Using open cross-chain CCTP lane (Lane 1).';
  if (!input.dtsFeatureEnabled) {
    reason = 'Stellar DTS feature flag is off (NEXT_PUBLIC_ENABLE_STELLAR_DTS=false); routing via live Lane 1 cross-chain CCTP.';
  } else if (!entry) {
    reason = `${ticker} is not in the Stellar DTS catalog; routing via Lane 1 cross-chain CCTP.`;
  } else if (entry.stellarSacAddress.length !== 56 || entry.status === 'PENDING_H1_2027_DTS') {
    reason = `${ticker} DTS Stellar SAC is pending H1 2027 launch; routing via Lane 1 cross-chain CCTP.`;
  } else if (!input.walletDtcAuthorized) {
    reason = `Wallet is not DTC-authorized for ${ticker}; routing via open Lane 1 cross-chain CCTP (no KYC required).`;
  }

  return {
    lane: 'CROSS_CHAIN_CCTP',
    ticker,
    assetClass: entry?.assetClass ?? null,
    cusip: entry?.cusip ?? null,
    stellarSacAddress: entry?.stellarSacAddress || null,
    fallbackVenues,
    reason,
  };
}
