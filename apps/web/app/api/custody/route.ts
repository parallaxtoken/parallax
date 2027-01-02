import { NextResponse } from 'next/server';
import {
  CHAINLINK_STELLAR_MAINNET,
  DTS_TARGET_CATALOG,
  ONDO_SOLANA_SPEC,
  ONDO_SOLANA_VERIFIED_STOCKS,
  dtsAssetsByClass,
  selectExecutionLane,
} from '@parallax/registry';
import { DinariSandboxAdapter, DINARI_BASE_REFERENCES } from '@/lib/server/custody';

export const dynamic = 'force-dynamic';

/**
 * Read-only DTCC / Regulated Custody & Dual-Lane Readiness endpoint.
 *
 * - Exposes honest feature-flag & sandbox configuration state (zero fake live data).
 * - Surfaces all 4 pillars:
 *     1) Dual-Lane architecture (Lane 1 live CCTP vs Lane 2 DTS 0-hop Stellar DvP)
 *     2) Unified Oracles (Chainlink Stellar Mainnet proxy + SEP-40)
 *     3) Isolated Custody Adapter (Dinari Sandbox, KYC deferred, target US_AND_GLOBAL)
 *     4) Institutional Receipts (`parallax.receipt.v1`)
 * - Optional query actions:
 *     - `?action=route&ticker=NVDA&authorized=false` (deterministic dual-lane preview)
 *     - `?action=stocks|splits|market_hours` (Dinari Sandbox proxy when keys are configured)
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get('action');
  const ticker = url.searchParams.get('ticker') ?? undefined;
  const dtsFeatureEnabled = process.env.NEXT_PUBLIC_ENABLE_STELLAR_DTS === 'true';
  const dvpRouterContractId = (process.env.NEXT_PUBLIC_STELLAR_DVP_ROUTER_ID ?? '').trim() || null;
  const adapter = new DinariSandboxAdapter();

  if (action === 'route') {
    const t = (ticker ?? 'NVDA').toUpperCase();
    const walletDtcAuthorized = url.searchParams.get('authorized') === 'true';
    return NextResponse.json({
      dtsFeatureEnabled,
      dvpRouterContractId,
      selection: selectExecutionLane({
        ticker: t,
        dtsFeatureEnabled,
        walletDtcAuthorized,
      }),
    });
  }

  if (action === 'stocks') {
    const tickers = ticker ? ticker.split(',').map((t) => t.trim()).filter(Boolean) : undefined;
    const res = await adapter.listStocks(tickers);
    return NextResponse.json(res, { status: res.ok ? 200 : res.code === 'NOT_CONFIGURED' ? 503 : 502 });
  }

  if (action === 'splits') {
    const res = await adapter.listSplits(ticker);
    return NextResponse.json(res, { status: res.ok ? 200 : res.code === 'NOT_CONFIGURED' ? 503 : 502 });
  }

  if (action === 'market_hours') {
    const res = await adapter.getMarketHours();
    return NextResponse.json(res, { status: res.ok ? 200 : res.code === 'NOT_CONFIGURED' ? 503 : 502 });
  }

  return NextResponse.json({
    dtccReadiness: {
      targetMarket: 'US_AND_GLOBAL',
      kycMode: 'DEFERRED',
      dtsFeatureEnabled,
      dvpRouterContractId,
      stellarDtsTimeline: 'H1 2027 (announced by DTCC + SDF on 2026-05-27)',
      lanes: {
        lane1: {
          id: 'CROSS_CHAIN_CCTP',
          status: 'LIVE_MAINNET',
          description: 'Open, zero-KYC 1-signature Stellar USDC/XLM -> Base, Solana, Robinhood, BSC.',
        },
        lane2: {
          id: 'STELLAR_DTS_DVP',
          status: dtsFeatureEnabled && dvpRouterContractId ? 'READY' : 'STAGED_CONFIG_FLIP',
          description: 'Zero-custody 0-hop Stellar atomic DvP for AUTH_REQUIRED / Soroban ERC-3643 equities, ETFs & U.S. Treasuries.',
        },
      },
      dtsCatalog: {
        totalTargets: DTS_TARGET_CATALOG.length,
        equities: dtsAssetsByClass('EQUITY').map((a) => ({ ticker: a.ticker, cusip: a.cusip, status: a.status })),
        etfs: dtsAssetsByClass('ETF').map((a) => ({ ticker: a.ticker, cusip: a.cusip, status: a.status })),
        treasuries: dtsAssetsByClass('TREASURY').map((a) => ({ ticker: a.ticker, cusip: a.cusip, status: a.status })),
      },
      chainlinkStellarMainnet: CHAINLINK_STELLAR_MAINNET,
      ondoSolana: {
        spec: ONDO_SOLANA_SPEC,
        verifiedStocks: Object.values(ONDO_SOLANA_VERIFIED_STOCKS),
      },
      custodyAdapter: adapter.getStatus(),
      dinariBaseReferences: DINARI_BASE_REFERENCES,
      receiptSchemaVersion: 'parallax.receipt.v1',
    },
  });
}
