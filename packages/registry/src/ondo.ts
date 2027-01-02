/**
 * Verified Ondo Global Markets ("Ondo Stocks") tokenized U.S. equities on Solana Mainnet.
 *
 * Ondo Finance is a DTCC Tokenization Service (DTS) ecosystem collaborator. Its Solana
 * Token-2022 stock tokens are backed 1:1 with underlying U.S. equities held with regulated
 * broker-dealers and reflect total-return performance (including reinvested dividends).
 *
 * Only mint addresses verified against public Solana / Ondo Global Markets registries are
 * listed here. Additional tickers are added only after mint verification.
 */

import type { AssetBackingModel, JurisdictionScope } from './stellar';

export interface VerifiedOndoSolanaStock {
  ticker: string;
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  program: 'Token-2022';
  backingModel: AssetBackingModel;
  jurisdictionScope: JurisdictionScope;
  totalReturnDividends: true;
  cusip: string;
}

export const ONDO_SOLANA_SPEC = {
  issuer: 'ONDO' as const,
  issuerEnum: 1, // matches Soroban `parallax_types::Issuer::Ondo`
  network: 'solana' as const,
  dtccEcosystemCollaborator: true,
  termsUrl: 'https://ondo.finance/global-markets',
} as const;

export const ONDO_SOLANA_VERIFIED_STOCKS: Record<string, VerifiedOndoSolanaStock> = {
  NVDA: {
    ticker: 'NVDA',
    symbol: 'NVDAon',
    name: 'NVIDIA (Ondo Tokenized)',
    mint: 'gEGtLTPNQ7jcg25zTetkbmF7teoDLcrfTnQfmn2ondo',
    decimals: 9,
    program: 'Token-2022',
    backingModel: 'DTC_1_TO_1',
    jurisdictionScope: 'REG_S_NON_US',
    totalReturnDividends: true,
    cusip: '67066G104',
  },
  AAPL: {
    ticker: 'AAPL',
    symbol: 'AAPLon',
    name: 'Apple (Ondo Tokenized)',
    mint: '123mYEnRLM2LLYsJW3K6oyYh8uP1fngj732iG638ondo',
    decimals: 9,
    program: 'Token-2022',
    backingModel: 'DTC_1_TO_1',
    jurisdictionScope: 'REG_S_NON_US',
    totalReturnDividends: true,
    cusip: '037833100',
  },
  TSLA: {
    ticker: 'TSLA',
    symbol: 'TSLAon',
    name: 'Tesla (Ondo Tokenized)',
    mint: 'KeGv7bsfR4MheC1CkmnAVceoApjrkvBhHYjWb67ondo',
    decimals: 9,
    program: 'Token-2022',
    backingModel: 'DTC_1_TO_1',
    jurisdictionScope: 'REG_S_NON_US',
    totalReturnDividends: true,
    cusip: '88160R101',
  },
  GOOGL: {
    ticker: 'GOOGL',
    symbol: 'GOOGLon',
    name: 'Alphabet Class A (Ondo Tokenized)',
    mint: 'bbahNA5vT9WJeYft8tALrH1LXWffjwqVoUbqYa1ondo',
    decimals: 9,
    program: 'Token-2022',
    backingModel: 'DTC_1_TO_1',
    jurisdictionScope: 'REG_S_NON_US',
    totalReturnDividends: true,
    cusip: '02079K305',
  },
  SPY: {
    ticker: 'SPY',
    symbol: 'SPYon',
    name: 'SPDR S&P 500 ETF (Ondo Tokenized)',
    mint: 'k18WJUULWheRkSpSquYGdNNmtuE2Vbw1hpuUi92ondo',
    decimals: 9,
    program: 'Token-2022',
    backingModel: 'DTC_1_TO_1',
    jurisdictionScope: 'REG_S_NON_US',
    totalReturnDividends: true,
    cusip: '78462F103',
  },
  QQQ: {
    ticker: 'QQQ',
    symbol: 'QQQon',
    name: 'Invesco QQQ ETF (Ondo Tokenized)',
    mint: 'HrYNm6jTQ71LoFphjVKBTdAE4uja7WsmLG8VxB8ondo',
    decimals: 9,
    program: 'Token-2022',
    backingModel: 'DTC_1_TO_1',
    jurisdictionScope: 'REG_S_NON_US',
    totalReturnDividends: true,
    cusip: '46090E103',
  },
};

export const ONDO_SOLANA_TICKERS = Object.keys(ONDO_SOLANA_VERIFIED_STOCKS);

export function ondoSolanaStockFor(ticker: string): VerifiedOndoSolanaStock | null {
  const key = ticker.toUpperCase();
  return Object.hasOwn(ONDO_SOLANA_VERIFIED_STOCKS, key)
    ? ONDO_SOLANA_VERIFIED_STOCKS[key]!
    : null;
}
