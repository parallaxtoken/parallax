/**
 * Parallax Cross-Chain Stock Buying (Xebra-Style Circle CCTP V2) Registry
 *
 * Mainnet Circle CCTP V2 constants are verified live against Stellar Mainnet
 * (domain 27) and destination chains. Testnet IDs point to the live Testnet
 * ParallaxCctpEntry + MockCctpMessenger deployed in `.deployments/testnet.json`.
 */

export const CCTP_DOMAIN = {
  ethereum: 0,
  avalanche: 1,
  optimism: 2,
  arbitrum: 3,
  solana: 5,
  base: 6,
  polygon: 7,
  arc: 26,
  stellar: 27,
  xlayer: 37,
} as const;

export type DestinationNetworkId = 'solana' | 'base' | 'robinhood' | 'xlayer' | 'bsc' | 'stellar';

export type CrossChainRouteMode =
  | 'DirectBase'
  | 'DirectSolana'
  | 'DirectXLayer'
  | 'BaseToBscIntent'
  | 'BaseToRobinhoodIntent'
  | 'StellarNative';

/**
 * The 9 Flagship Zero-Issue Mainnet Launch Tickers (Magnificent 7 + SPY + QQQ).
 * Verified live with >$214K-$6.22M BSC bStocks liquidity AND >$343K-$2.55M Solana xStocks liquidity.
 */
export const FLAGSHIP_STOCK_TICKERS = [
  'NVDA',
  'TSLA',
  'GOOGL',
  'QQQ',
  'AAPL',
  'MSFT',
  'SPY',
  'AMZN',
  'META',
] as const;

export type FlagshipStockTicker = (typeof FLAGSHIP_STOCK_TICKERS)[number];

export interface VerifiedSolanaXStock {
  ticker: FlagshipStockTicker;
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
}

/** Verified live on Solana Mainnet via Jupiter Token API (Token-2022, isVerified: true). */
export const SOLANA_VERIFIED_XSTOCKS: Record<FlagshipStockTicker, VerifiedSolanaXStock> = {
  NVDA: { ticker: 'NVDA', symbol: 'NVDAx', name: 'NVIDIA xStock', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', decimals: 8 },
  TSLA: { ticker: 'TSLA', symbol: 'TSLAx', name: 'Tesla xStock', mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', decimals: 8 },
  GOOGL: { ticker: 'GOOGL', symbol: 'GOOGLx', name: 'Alphabet xStock', mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', decimals: 8 },
  QQQ: { ticker: 'QQQ', symbol: 'QQQx', name: 'Nasdaq xStock', mint: 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ', decimals: 8 },
  AAPL: { ticker: 'AAPL', symbol: 'AAPLx', name: 'Apple xStock', mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', decimals: 8 },
  MSFT: { ticker: 'MSFT', symbol: 'MSFTx', name: 'Microsoft xStock', mint: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX', decimals: 8 },
  SPY: { ticker: 'SPY', symbol: 'SPYx', name: 'S&P 500 xStock', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', decimals: 8 },
  AMZN: { ticker: 'AMZN', symbol: 'AMZNx', name: 'Amazon xStock', mint: 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg', decimals: 8 },
  META: { ticker: 'META', symbol: 'METAx', name: 'Meta xStock', mint: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu', decimals: 8 },
};

export const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export interface VerifiedBaseStock {
  ticker: FlagshipStockTicker;
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
}

/**
 * Verified live liquid tokenized stocks on Base Mainnet (Chain ID 8453).
 * Confirmed executable on Base Mainnet via both KyberSwap and LI.FI.
 */
export const BASE_VERIFIED_STOCKS: Record<FlagshipStockTicker, VerifiedBaseStock> = {
  NVDA: { ticker: 'NVDA', symbol: 'NVDAc', name: 'NVIDIA Corporation (Base)', address: '0xb20000000000000000000078ee7ce2fE4908108C', decimals: 8 },
  TSLA: { ticker: 'TSLA', symbol: 'TSLAc', name: 'Tesla Inc. (Base)', address: '0xb2000000000000000000001e800a7f5189430cD0', decimals: 8 },
  GOOGL: { ticker: 'GOOGL', symbol: 'GOOGLc', name: 'Alphabet Inc. (Base)', address: '0xb2000000000000000000002D0BA3164cc74f58B7', decimals: 8 },
  AAPL: { ticker: 'AAPL', symbol: 'AAPLc', name: 'Apple Inc. (Base)', address: '0xb200000000000000000000C2e324d24d7eEcd1fb', decimals: 8 },
  MSFT: { ticker: 'MSFT', symbol: 'MSFTc', name: 'Microsoft Corporation (Base)', address: '0xB200000000000000000000Ab99cFa739E253872B', decimals: 8 },
  AMZN: { ticker: 'AMZN', symbol: 'AMZNc', name: 'Amazon.com Inc. (Base)', address: '0xb200000000000000000000d9192b6B456483C2E8', decimals: 8 },
  META: { ticker: 'META', symbol: 'METAc', name: 'Meta Platforms Inc. (Base)', address: '0xb2000000000000000000008bC8786B856E61707C', decimals: 8 },
  SPY: { ticker: 'SPY', symbol: 'wtSPYM', name: 'Wrapped SPDR S&P 500 ETF (Base)', address: '0x31C2C14134e6E3B7ef9478297F199331133Fc2d8', decimals: 18 },
  QQQ: { ticker: 'QQQ', symbol: 'wtQQQM', name: 'Wrapped Invesco NASDAQ 100 ETF (Base)', address: '0x823FF7Bbde2869aAe73A6CD53e7f614442836757', decimals: 18 },
};

export interface DestinationNetworkSpec {
  id: DestinationNetworkId;
  label: string;
  shortLabel: string;
  cctpDomain: number;
  routeMode: CrossChainRouteMode;
  routeModeEnum: number; // matches Soroban CrossChainRouteMode discriminant
  hops:
    | '1-hop Circle CCTP V2'
    | '2-hop CCTP -> Intent -> BSC ParallaxBook'
    | '2-hop CCTP -> LI.FI Intents -> Robinhood Chain (4663)'
    | '0-hop Local Soroban';
  addressKind: 'evm' | 'solana' | 'stellar';
  addressPlaceholder: string;
  stockWrappers: string[];
  estimatedSeconds: number;
  estimatedForwardFeeUsd: number;
  explorerTxBase: string;
  settlementContract: string;
  statusNote: string;
}

/** Verified live Circle CCTP V2 Mainnet addresses on Stellar (domain 27) */
export const STELLAR_MAINNET_CCTP = {
  domain: CCTP_DOMAIN.stellar,
  tokenMessengerMinter: 'CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL',
  messageTransmitter: 'CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV',
  cctpForwarder: 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T',
  usdcSac: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
  irisApiBase: 'https://iris-api.circle.com',
  forwardHookHex: '636374702d666f72776172640000000000000000000000000000000000000000',
} as const;

export const DESTINATION_NETWORKS: Record<DestinationNetworkId, DestinationNetworkSpec> = {
  base: {
    id: 'base',
    label: 'Base (Direct Circle CCTP V2)',
    shortLabel: 'Base',
    cctpDomain: CCTP_DOMAIN.base,
    routeMode: 'DirectBase',
    routeModeEnum: 0,
    hops: '1-hop Circle CCTP V2',
    addressKind: 'evm',
    addressPlaceholder: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    stockWrappers: ['NVDAc, TSLAc, AAPLc, MSFTc, GOOGLc, AMZNc, METAc, wtSPYM, wtQQQM on Base Mainnet'],
    estimatedSeconds: 90,
    estimatedForwardFeeUsd: 0.05,
    explorerTxBase: 'https://basescan.org/tx/',
    settlementContract: 'ParallaxCctpReceiver + Base Mainnet Auto-Delivery (Chain 8453)',
    statusNote: 'Direct 1-hop Circle CCTP V2 burn on Stellar -> Base Mainnet USDC -> auto-swapped to real stock in your Base wallet.',
  },
  robinhood: {
    id: 'robinhood',
    label: 'Robinhood Chain (CCTP -> LI.FI Intents -> Chain 4663)',
    shortLabel: 'Robinhood',
    cctpDomain: CCTP_DOMAIN.base,
    routeMode: 'BaseToRobinhoodIntent',
    routeModeEnum: 3,
    hops: '2-hop CCTP -> LI.FI Intents -> Robinhood Chain (4663)',
    addressKind: 'evm',
    addressPlaceholder: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    stockWrappers: ['216 Active Robinhood Stock Tokens (ERC-20 / ERC-8056 uiMultiplier on Chain 4663)'],
    estimatedSeconds: 96,
    estimatedForwardFeeUsd: 0.06,
    explorerTxBase: 'https://robinhoodchain.blockscout.com/tx/',
    settlementContract: 'LI.FI Diamond (0xB477…4Af3) + RHJ ERC-8056 Stock Tokens (Chain 4663)',
    statusNote: 'Stellar XLM/USDC burns via CCTP V2 to Base -> LI.FI Intents (~6s) delivers Robinhood Stock Tokens to your EVM wallet on Chain 4663 (eligible non-US/UK/CA/CH regions).',
  },
  solana: {
    id: 'solana',
    label: 'Solana xStocks (Direct Circle CCTP V2)',
    shortLabel: 'Solana',
    cctpDomain: CCTP_DOMAIN.solana,
    routeMode: 'DirectSolana',
    routeModeEnum: 1,
    hops: '1-hop Circle CCTP V2',
    addressKind: 'solana',
    addressPlaceholder: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
    stockWrappers: ['Verified xStocks (NVDAx, TSLAx, AAPLx, MSFTx, GOOGLx, AMZNx, METAx, SPYx, QQQx)'],
    estimatedSeconds: 120,
    estimatedForwardFeeUsd: 0.15,
    explorerTxBase: 'https://solscan.io/tx/',
    settlementContract: 'Circle CCTP V2 Forwarder -> Jupiter Swap API (Solana)',
    statusNote: 'Direct 1-hop Circle CCTP V2 burn on Stellar -> native USDC on Solana -> live Jupiter xStocks swap.',
  },
  xlayer: {
    id: 'xlayer',
    label: 'X Layer / OKX xStocks (Direct Circle CCTP V2)',
    shortLabel: 'X Layer',
    cctpDomain: CCTP_DOMAIN.xlayer,
    routeMode: 'DirectXLayer',
    routeModeEnum: 4,
    hops: '1-hop Circle CCTP V2',
    addressKind: 'evm',
    addressPlaceholder: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    stockWrappers: ['xStocks on X Layer (Chain 196)'],
    estimatedSeconds: 90,
    estimatedForwardFeeUsd: 0.05,
    explorerTxBase: 'https://www.oklink.com/xlayer/tx/',
    settlementContract: 'Circle CCTP V2 (Domain 37) -> Binance Web3 / OKX DEX (Chain 196)',
    statusNote: 'Direct 1-hop Circle CCTP V2 burn on Stellar -> native USDC on X Layer (Chain 196) -> xStocks swap.',
  },
  bsc: {
    id: 'bsc',
    label: 'BNB Chain / Binance Stocks (CCTP -> Base -> BSC ParallaxBook)',
    shortLabel: 'BSC',
    cctpDomain: CCTP_DOMAIN.base,
    routeMode: 'BaseToBscIntent',
    routeModeEnum: 2,
    hops: '2-hop CCTP -> Intent -> BSC ParallaxBook',
    addressKind: 'evm',
    addressPlaceholder: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    stockWrappers: ['75 Live Wrappers on BSC ParallaxBook (Backed, Ondo, xStocks)'],
    estimatedSeconds: 150,
    estimatedForwardFeeUsd: 0.12,
    explorerTxBase: 'https://bscscan.com/tx/',
    settlementContract: '0xa440a217B64c01659A1c911b795371C3C2e1A13e',
    statusNote: 'Xebra-style 2-hop rail: Stellar USDC burns via CCTP V2 to Base -> Intent solver settles on live BSC ParallaxBook.',
  },
  stellar: {
    id: 'stellar',
    label: 'Stellar Native (Local Soroban ParallaxBook)',
    shortLabel: 'Stellar',
    cctpDomain: CCTP_DOMAIN.stellar,
    routeMode: 'StellarNative',
    routeModeEnum: 99,
    hops: '0-hop Local Soroban',
    addressKind: 'stellar',
    addressPlaceholder: 'G... (auto-filled from your connected Stellar wallet)',
    stockWrappers: ['Parallax Testnet SACs (pNVDA, pAAPL, pTSLA, pMSFT) / Future Phase-3 Pegged RWAs'],
    estimatedSeconds: 6,
    estimatedForwardFeeUsd: 0,
    explorerTxBase: 'https://stellar.expert/explorer/testnet/tx/',
    settlementContract: 'CBQBFMUKKWW5P6Y37NKRM77PSGZGAGXQKUE2LWKVJ34MUFGYY2OPES4G',
    statusNote: 'Instant local settlement on Stellar Soroban ParallaxBook with SEP-40 oracle share-floor enforcement.',
  },
};

export interface CrossChainQuoteBreakdown {
  networkId: DestinationNetworkId;
  ticker: string;
  payAsset: 'XLM' | 'USDC';
  payAmount: number;
  usdcEquivalent: number;
  wrapperFeeUsd: number;
  forwardFeeUsd: number;
  totalFeeUsd: number;
  netUsdcBridged: number;
  referenceSharePriceUsd: number;
  estimatedRealShares: number;
  recommendedMinShares: number;
  estimatedSeconds: number;
  hops: string;
}

/**
 * Pure quote math mirroring `ParallaxCctpEntry::quote` (25 bps, $0.30 min fee,
 * 10-stroop canonical rounding so Circle leaves 0 residual).
 */
export function computeCrossChainStockQuote(params: {
  networkId: DestinationNetworkId;
  ticker: string;
  payAsset: 'XLM' | 'USDC';
  payAmount: number;
  xlmPriceUsd: number;
  stockPriceUsd: number;
  slippageBps?: number;
}): CrossChainQuoteBreakdown {
  const spec = DESTINATION_NETWORKS[params.networkId];
  const usdcEquivalent =
    params.payAsset === 'XLM' ? params.payAmount * params.xlmPriceUsd : params.payAmount;

  if (params.networkId === 'stellar') {
    const shares = params.stockPriceUsd > 0 ? usdcEquivalent / params.stockPriceUsd : 0;
    const slip = (params.slippageBps ?? 150) / 10_000;
    return {
      networkId: params.networkId,
      ticker: params.ticker.toUpperCase(),
      payAsset: params.payAsset,
      payAmount: params.payAmount,
      usdcEquivalent,
      wrapperFeeUsd: 0,
      forwardFeeUsd: 0,
      totalFeeUsd: 0,
      netUsdcBridged: usdcEquivalent,
      referenceSharePriceUsd: params.stockPriceUsd,
      estimatedRealShares: shares,
      recommendedMinShares: shares * (1 - slip),
      estimatedSeconds: spec.estimatedSeconds,
      hops: spec.hops,
    };
  }

  const pctFee = usdcEquivalent * 0.0025; // 25 bps
  const baseFee = Math.max(pctFee, 0.3); // $0.30 floor
  const forwardFeeUsd = spec.estimatedForwardFeeUsd;
  const totalFeeUsd = Math.max(baseFee, forwardFeeUsd);
  const wrapperFeeUsd = Math.max(0, totalFeeUsd - forwardFeeUsd);
  // Mirror 10-stroop canonical rounding (6 decimals)
  const rawNet = Math.max(0, usdcEquivalent - totalFeeUsd);
  const netUsdcBridged = Math.floor(rawNet * 1_000_000) / 1_000_000;

  const shares = params.stockPriceUsd > 0 ? netUsdcBridged / params.stockPriceUsd : 0;
  const slip = (params.slippageBps ?? 200) / 10_000;

  return {
    networkId: params.networkId,
    ticker: params.ticker.toUpperCase(),
    payAsset: params.payAsset,
    payAmount: params.payAmount,
    usdcEquivalent,
    wrapperFeeUsd,
    forwardFeeUsd,
    totalFeeUsd,
    netUsdcBridged,
    referenceSharePriceUsd: params.stockPriceUsd,
    estimatedRealShares: shares,
    recommendedMinShares: shares * (1 - slip),
    estimatedSeconds: spec.estimatedSeconds,
    hops: spec.hops,
  };
}

/**
 * Encodes an EVM 0x address (20 bytes) left-padded to 32 bytes for Circle CCTP V2 `mint_recipient`.
 */
export function encodeEvmRecipient32(evmAddress: string): Uint8Array {
  const clean = evmAddress.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new Error('Invalid EVM address — expected 0x followed by 40 hex characters.');
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 20; i++) {
    out[12 + i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * Decodes a Base58 Solana public key (or 64-char hex) into 32 bytes for Circle CCTP V2 `mint_recipient`.
 */
export function encodeSolanaRecipient32(solanaAddress: string): Uint8Array {
  const trimmed = solanaAddress.trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmed)) {
    const clean = trimmed.replace(/^0x/i, '');
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  let num = 0n;
  for (const ch of trimmed) {
    const idx = BASE58_ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('Invalid Solana address (must be valid Base58 public key).');
    num = num * 58n + BigInt(idx);
  }
  const bytes: number[] = [];
  while (num > 0n) {
    bytes.push(Number(num & 0xffn));
    num >>= 8n;
  }
  for (const ch of trimmed) {
    if (ch === '1') bytes.push(0);
    else break;
  }
  bytes.reverse();
  if (bytes.length !== 32) {
    throw new Error(`Invalid Solana public key length: expected 32 bytes, got ${bytes.length}.`);
  }
  return new Uint8Array(bytes);
}
