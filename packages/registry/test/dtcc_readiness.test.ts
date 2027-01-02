import { describe, expect, it } from 'vitest';
import {
  CHAINLINK_STELLAR_MAINNET,
  DTS_TARGET_CATALOG,
  ONDO_SOLANA_SPEC,
  ONDO_SOLANA_TICKERS,
  ONDO_SOLANA_VERIFIED_STOCKS,
  STELLAR_MAINNET,
  STELLAR_TESTNET,
  dtsAssetsByClass,
  ondoSolanaStockFor,
  selectExecutionLane,
} from '../src';

describe('DTCC Ecosystem Readiness: Chainlink Stellar Proxy & Ondo Solana Registry', () => {
  it('pins the verified live Chainlink Stellar Mainnet Data Feeds shared proxy', () => {
    expect(CHAINLINK_STELLAR_MAINNET.proxyContractId).toBe(
      'CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ'
    );
    expect(STELLAR_MAINNET.chainlinkDataFeedsProxyContractId).toBe(
      CHAINLINK_STELLAR_MAINNET.proxyContractId
    );
    expect(CHAINLINK_STELLAR_MAINNET.feeds.BTC_USD).toMatch(/^0x[0-9a-f]{64}$/);
    expect(CHAINLINK_STELLAR_MAINNET.feeds.ETH_USD).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('tracks the live Testnet ParallaxAgentVault contract ID', () => {
    expect(STELLAR_TESTNET.parallaxAgentVaultContractId).toBe(
      'CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK'
    );
  });

  it('registers verified Ondo Global Markets Solana Token-2022 stocks with CUSIP & backing metadata', () => {
    expect(ONDO_SOLANA_SPEC.issuerEnum).toBe(1);
    expect(ONDO_SOLANA_SPEC.dtccEcosystemCollaborator).toBe(true);
    expect(ONDO_SOLANA_TICKERS).toEqual(
      expect.arrayContaining(['NVDA', 'AAPL', 'TSLA', 'GOOGL', 'SPY', 'QQQ'])
    );

    const nvda = ondoSolanaStockFor('nvda');
    expect(nvda).not.toBeNull();
    expect(nvda?.symbol).toBe('NVDAon');
    expect(nvda?.mint).toBe('gEGtLTPNQ7jcg25zTetkbmF7teoDLcrfTnQfmn2ondo');
    expect(nvda?.backingModel).toBe('DTC_1_TO_1');
    expect(nvda?.cusip).toBe('67066G104');
    expect(nvda?.totalReturnDividends).toBe(true);

    for (const stock of Object.values(ONDO_SOLANA_VERIFIED_STOCKS)) {
      expect(stock.mint.endsWith('ondo')).toBe(true);
      expect(stock.cusip).toMatch(/^[0-9A-Z]{9}$/);
    }

    expect(ondoSolanaStockFor('NONEXISTENT')).toBeNull();
  });

  it('catalogs Equities, ETFs, and U.S. Treasuries for H1 2027 DTS and routes dual-lane cleanly', () => {
    expect(DTS_TARGET_CATALOG.length).toBeGreaterThanOrEqual(11);
    expect(dtsAssetsByClass('EQUITY').length).toBe(7);
    expect(dtsAssetsByClass('ETF').length).toBe(2);
    expect(dtsAssetsByClass('TREASURY').length).toBe(2);

    // Feature flag off -> Lane 1 cross-chain CCTP
    const off = selectExecutionLane({
      ticker: 'NVDA',
      dtsFeatureEnabled: false,
      walletDtcAuthorized: true,
    });
    expect(off.lane).toBe('CROSS_CHAIN_CCTP');
    expect(off.cusip).toBe('67066G104');

    // Feature flag on, but SAC still pending H1 2027 -> Lane 1
    const pending = selectExecutionLane({
      ticker: 'NVDA',
      dtsFeatureEnabled: true,
      walletDtcAuthorized: true,
    });
    expect(pending.lane).toBe('CROSS_CHAIN_CCTP');

    // Simulate config-flip with a live Stellar SAC
    const liveCatalog = DTS_TARGET_CATALOG.map((a) =>
      a.ticker === 'NVDA'
        ? {
            ...a,
            stellarSacAddress: 'CAOZ7W4UWQABE4ODOEJXTHLAJABBQCFN5QWTHYCBN6YV7HEKAQNXUEQ4',
            status: 'LIVE_MAINNET' as const,
          }
        : a
    );

    // Unwhitelisted wallet falls back cleanly to Lane 1 (no KYC wall)
    const unauth = selectExecutionLane({
      ticker: 'NVDA',
      dtsFeatureEnabled: true,
      walletDtcAuthorized: false,
      catalog: liveCatalog,
    });
    expect(unauth.lane).toBe('CROSS_CHAIN_CCTP');

    // Authorized wallet + live SAC + flag on -> 0-hop Lane 2 Stellar DTS DvP
    const live = selectExecutionLane({
      ticker: 'NVDA',
      dtsFeatureEnabled: true,
      walletDtcAuthorized: true,
      catalog: liveCatalog,
    });
    expect(live.lane).toBe('STELLAR_DTS_DVP');
    expect(live.stellarSacAddress).toBe('CAOZ7W4UWQABE4ODOEJXTHLAJABBQCFN5QWTHYCBN6YV7HEKAQNXUEQ4');
  });
});
