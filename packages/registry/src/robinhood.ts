import { parseAbi } from 'viem';
import type { FlagshipStockTicker } from './cctp';

/**
 * Robinhood Chain Mainnet (Arbitrum Orbit L2, Chain ID 4663) & RHJ Stock Token Registry.
 * Stock Tokens are standard 18-decimal ERC-20 debt securities issued by Robinhood Assets
 * (Jersey) Limited ("RHJ", reg #162428) implementing ERC-8056 (Scaled UI Amount Extension).
 */
export const ROBINHOOD_CHAIN_SPEC = {
  id: 4663,
  hexId: '0x1237' as const,
  name: 'Robinhood Chain',
  rpcUrl: 'https://rpc.mainnet.chain.robinhood.com',
  explorerUrl: 'https://robinhoodchain.blockscout.com',
  etherscanUrl: 'https://robin.etherscan.io',
  multicall3: '0xcA11bde05977b3631167028862bE2a173976CA11' as `0x${string}`,
  lifiDiamond: '0xB477751B76CF82d00a686A1232f5fCD772414Af3' as `0x${string}`,
  usdgAddress: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168' as `0x${string}`,
  wethAddress: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73' as `0x${string}`,
  apiBase: 'https://api.robinhood.com/rhj',
  prospectusUrl: 'http://docs.robinhood.com/rhj',
} as const;

export interface VerifiedRobinhoodStock {
  ticker: FlagshipStockTicker;
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
  chainId: 4663;
}

/**
 * Verified live active Stock Tokens on Robinhood Chain (Chain ID 4663),
 * sourced directly from `GET https://api.robinhood.com/rhj/assets`.
 */
export const ROBINHOOD_VERIFIED_STOCKS: Record<FlagshipStockTicker, VerifiedRobinhoodStock> = {
  NVDA: {
    ticker: 'NVDA',
    symbol: 'NVDA',
    name: 'NVIDIA • Robinhood Stock Token',
    address: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC',
    decimals: 18,
    chainId: 4663,
  },
  TSLA: {
    ticker: 'TSLA',
    symbol: 'TSLA',
    name: 'Tesla • Robinhood Stock Token',
    address: '0x322F0929c4625eD5bAd873c95208D54E1c003b2d',
    decimals: 18,
    chainId: 4663,
  },
  GOOGL: {
    ticker: 'GOOGL',
    symbol: 'GOOGL',
    name: 'Alphabet • Robinhood Stock Token',
    address: '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3',
    decimals: 18,
    chainId: 4663,
  },
  QQQ: {
    ticker: 'QQQ',
    symbol: 'QQQ',
    name: 'Invesco QQQ • Robinhood Stock Token',
    address: '0xD5f3879160bc7c32ebb4dC785F8a4F505888de68',
    decimals: 18,
    chainId: 4663,
  },
  AAPL: {
    ticker: 'AAPL',
    symbol: 'AAPL',
    name: 'Apple • Robinhood Stock Token',
    address: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
    decimals: 18,
    chainId: 4663,
  },
  MSFT: {
    ticker: 'MSFT',
    symbol: 'MSFT',
    name: 'Microsoft • Robinhood Stock Token',
    address: '0xe93237C50D904957Cf27E7B1133b510C669c2e74',
    decimals: 18,
    chainId: 4663,
  },
  SPY: {
    ticker: 'SPY',
    symbol: 'SPY',
    name: 'SPDR S&P 500 • Robinhood Stock Token',
    address: '0x117cc2133c37B721F49dE2A7a74833232B3B4C0C',
    decimals: 18,
    chainId: 4663,
  },
  AMZN: {
    ticker: 'AMZN',
    symbol: 'AMZN',
    name: 'Amazon • Robinhood Stock Token',
    address: '0x12f190a9F9d7D37a250758b26824B97CE941bF54',
    decimals: 18,
    chainId: 4663,
  },
  META: {
    ticker: 'META',
    symbol: 'META',
    name: 'Meta Platforms • Robinhood Stock Token',
    address: '0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35',
    decimals: 18,
    chainId: 4663,
  },
};

/** ERC-8056 Scaled UI Amount Extension ABI implemented by every Robinhood Stock Token. */
export const ERC8056_ABI = parseAbi([
  'function uiMultiplier() view returns (uint256)',
  'function newUIMultiplier() view returns (uint256)',
  'function effectiveAt() view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function balanceOfUI(address account) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function totalSupplyUI() view returns (uint256)',
]);

/** Chainlink AggregatorV3Interface ABI for per-asset multiplier-adjusted on-chain price feeds. */
export const CHAINLINK_FEED_ABI = parseAbi([
  'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

/**
 * ISO-3166-1 alpha-2 country codes restricted from Robinhood Stock Token offers/sales
 * per Robinhood Assets (Jersey) Limited Reg S / FSMA Section 21 / sanctions disclosures.
 * Read-only price comparison remains visible globally; execution is gated in these regions.
 */
export const ROBINHOOD_RESTRICTED_COUNTRIES = new Set<string>([
  'US', // United States (Regulation S)
  'GB', // United Kingdom (FSMA Section 21)
  'CA', // Canada
  'CH', // Switzerland
  'AE', // United Arab Emirates
  'CU', // Cuba
  'IR', // Iran
  'KP', // North Korea
  'SY', // Syria
  'RU', // Russia
]);

export function isRobinhoodJurisdictionRestricted(countryCode: string | null | undefined): boolean {
  if (!countryCode) return false;
  return ROBINHOOD_RESTRICTED_COUNTRIES.has(countryCode.trim().toUpperCase());
}

/**
 * ERC-8056 conversion: `underlying shares = raw token amount * uiMultiplier / 1e18`.
 * Keeps exact fixed-point bigint precision (both arguments 18-decimal WAD).
 */
export function robinhoodRawToUnderlyingSharesWad(
  rawTokenAmountWad: bigint,
  uiMultiplierWad: bigint
): bigint {
  if (rawTokenAmountWad <= 0n || uiMultiplierWad <= 0n) return 0n;
  return (rawTokenAmountWad * uiMultiplierWad) / 10n ** 18n;
}

export const ROBINHOOD_RHJ_DISCLOSURE =
  'Robinhood Stock Tokens are tokenized debt securities issued by Robinhood Assets (Jersey) Limited (reg #162428). They provide economic exposure to underlying equities without shareholder voting rights, and are not offered or sold in the US, UK, Canada, Switzerland, or other restricted jurisdictions.';
