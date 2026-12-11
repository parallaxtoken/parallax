'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Fingerprint,
  Loader2,
  Layers,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import {
  createPasskeyTestnetSession,
  executeSponsoredTestnetPing,
  type PasskeyTestnetSession,
} from '@/lib/passkeyWallet';

interface OracleGuardResponse {
  ok: boolean;
  ticker: FlagshipStockTicker;
  verdict: 'PASS' | 'HALT_DIVERGENCE' | 'HALT_INSUFFICIENT_SOURCES';
  maxDeviationBps: number;
  sourcesUsed: number;
  medianPriceUsd: number | null;
  minPriceUsd?: number | null;
  maxPriceUsd?: number | null;
  spreadBps: number | null;
  readings: Array<{ source: string; priceUsd: number | null; status: string; detail?: string }>;
  checkedAt: string;
}

function deterministicDepositId(wallet: string, ticker: string): string {
  const input = `${wallet.trim().toLowerCase()}:${ticker.toUpperCase()}`;
  let hash = 2166136261n;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * 16777619n) & 0xffffffffffffffffn;
  }
  return (hash === 0n ? 1n : hash).toString();
}

export function FullOrbitClient({
  testnetContracts,
}: {
  testnetContracts: {
    oracleId: string;
    depositRouterId: string;
    agentPolicyId: string;
    cctpEntryMainnetId: string;
  };
}) {
  const [ticker, setTicker] = useState<FlagshipStockTicker>('NVDA');
  const [guardData, setGuardData] = useState<OracleGuardResponse | null>(null);
  const [guardLoading, setGuardLoading] = useState(false);

  // Muxed deposit route state
  const [muxWallet, setMuxWallet] = useState('0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1');
  const depositId = useMemo(() => deterministicDepositId(muxWallet || 'demo', ticker), [muxWallet, ticker]);

  // Agent policy builder state
  const [maxPerTx, setMaxPerTx] = useState('10');
  const [dailyCap, setDailyCap] = useState('50');
  const [allowedTickers, setAllowedTickers] = useState<FlagshipStockTicker[]>(['NVDA', 'AAPL', 'TSLA']);

  // Passkey sponsored testnet demo
  const [pkBusy, setPkBusy] = useState(false);
  const [pkSession, setPkSession] = useState<PasskeyTestnetSession | null>(null);
  const [pkTxBusy, setPkTxBusy] = useState(false);
  const [pkTxResult, setPkTxResult] = useState<{
    ok: boolean;
    txHash?: string;
    explorerUrl?: string;
    sponsoredBy?: string;
    error?: string;
  } | null>(null);

  async function refreshGuard(t: FlagshipStockTicker) {
    setGuardLoading(true);
    try {
      const res = await fetch(`/api/oracle/guard?ticker=${t}`, { cache: 'no-store' });
      const json = (await res.json()) as OracleGuardResponse;
      if (json.ok) setGuardData(json);
    } finally {
      setGuardLoading(false);
    }
  }

  useEffect(() => {
    void refreshGuard(ticker);
  }, [ticker]);

  function toggleAllowed(t: FlagshipStockTicker) {
    setAllowedTickers((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t]
    );
  }

  async function handlePasskeyCreate() {
    setPkBusy(true);
    setPkTxResult(null);
    try {
      const s = await createPasskeyTestnetSession();
      setPkSession(s);
    } finally {
      setPkBusy(false);
    }
  }

  async function handleSponsoredTx() {
    setPkTxBusy(true);
    setPkTxResult(null);
    try {
      const res = await executeSponsoredTestnetPing(ticker);
      setPkTxResult(res);
    } finally {
      setPkTxBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Global Ticker Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs uppercase tracking-wider text-graphite mr-1">Active Stock:</span>
        {FLAGSHIP_STOCK_TICKERS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTicker(t)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              ticker === t ? 'bg-ink text-paper' : 'border border-rule bg-paper-3 text-ink hover:border-net'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* 1. Multi-Oracle Median Price Guard */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-widest text-net">
              Protocol 30 · Multi-Oracle Median Guard
            </p>
            <h2 className="font-display mt-1 text-2xl font-semibold text-ink">
              3-Source Median Price Guard ({ticker})
            </h2>
            <p className="mt-1 text-xs text-graphite">
              Mirrors on-chain <code className="font-mono text-ink">ParallaxOracle::guarded_median_price</code> — reads 3 independent live feeds, computes median, and halts if spread exceeds 250 bps (2.5%).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshGuard(ticker)}
            disabled={guardLoading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rule bg-paper px-3 py-2 text-xs font-medium text-ink hover:border-net disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${guardLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {guardData && (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-rule bg-paper p-3.5">
                <p className="font-mono text-[10px] uppercase text-graphite">Verdict</p>
                <p
                  className={`mt-1 inline-flex items-center gap-1.5 text-sm font-semibold ${
                    guardData.verdict === 'PASS' ? 'text-net' : 'text-gross'
                  }`}
                >
                  {guardData.verdict === 'PASS' ? (
                    <ShieldCheck className="size-4" />
                  ) : (
                    <ShieldAlert className="size-4" />
                  )}
                  {guardData.verdict}
                </p>
              </div>
              <div className="rounded-xl border border-rule bg-paper p-3.5">
                <p className="font-mono text-[10px] uppercase text-graphite">Median USD / Share</p>
                <p className="num mt-1 font-mono text-base font-semibold text-ink">
                  {guardData.medianPriceUsd !== null ? `$${guardData.medianPriceUsd.toFixed(2)}` : '–'}
                </p>
              </div>
              <div className="rounded-xl border border-rule bg-paper p-3.5">
                <p className="font-mono text-[10px] uppercase text-graphite">Max-Min Spread</p>
                <p className="num mt-1 font-mono text-base font-semibold text-ink">
                  {guardData.spreadBps !== null ? `${guardData.spreadBps} bps` : '–'}
                </p>
              </div>
              <div className="rounded-xl border border-rule bg-paper p-3.5">
                <p className="font-mono text-[10px] uppercase text-graphite">Active Sources</p>
                <p className="num mt-1 font-mono text-base font-semibold text-ink">
                  {guardData.sourcesUsed} / 3
                </p>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-3">
              {guardData.readings.map((r) => (
                <div key={r.source} className="rounded-xl border border-rule bg-paper px-3.5 py-2.5 text-xs">
                  <p className="font-medium text-ink">{r.source}</p>
                  <p className="num mt-0.5 font-mono text-sm font-semibold text-net">
                    {r.priceUsd !== null ? `$${r.priceUsd.toFixed(4)}` : 'Unavailable'}
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* 2. Protocol 30 Muxed Deposit Router + 3. Delegated Agent Policy */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Muxed Contract Deposit Route */}
        <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-unit">
            <Layers className="size-4" />
            <span>Protocol 30 · Muxed Deposit Router</span>
          </div>
          <h2 className="font-display text-xl font-semibold text-ink">
            One Contract, Deterministic Stock Deposit Routes
          </h2>
          <p className="text-xs leading-relaxed text-graphite">
            <code className="font-mono text-ink">ParallaxDepositRouter</code> maps every unique{' '}
            <code className="font-mono text-ink">(wallet, ticker)</code> pair to a deterministic{' '}
            <code className="font-mono text-ink">u64 deposit_id</code> for Protocol 30 muxed addressing — any USDC sent to that route settles into{' '}
            <strong className="text-ink">{BASE_VERIFIED_STOCKS[ticker].symbol}</strong> on Base Mainnet.
          </p>

          <div className="space-y-2">
            <label className="block font-mono text-[11px] uppercase text-graphite">
              Destination Base Wallet (0x…)
            </label>
            <input
              value={muxWallet}
              onChange={(e) => setMuxWallet(e.target.value)}
              className="w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-xs text-ink outline-none focus:border-net"
            />
          </div>

          <div className="rounded-xl border border-rule bg-paper p-3.5 space-y-1.5 font-mono text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-graphite">Route Deposit ID (u64)</span>
              <span className="font-semibold text-net">{depositId}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-graphite">Target Base Stock</span>
              <span className="text-ink">{BASE_VERIFIED_STOCKS[ticker].symbol} (Domain 6)</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-graphite">Router Contract (Testnet)</span>
              <span className="truncate max-w-[200px] text-ink">
                {testnetContracts.depositRouterId || 'Deploying…'}
              </span>
            </div>
          </div>
        </section>

        {/* Delegated AI-Agent Stock Policy */}
        <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-net">
            <Bot className="size-4" />
            <span>CAP-27 / P30 · Delegated Agent Policy</span>
          </div>
          <h2 className="font-display text-xl font-semibold text-ink">
            Guardrailed AI Stock-Buying Policy Vault
          </h2>
          <p className="text-xs leading-relaxed text-graphite">
            <code className="font-mono text-ink">ParallaxAgentPolicy</code> enforces hard per-tx &amp; rolling 24h UTC daily USDC caps, ticker allowlists, and a human-locked destination wallet with instant kill-switch revocation.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-mono text-[11px] uppercase text-graphite">Max / Tx (USDC)</label>
              <input
                type="number"
                value={maxPerTx}
                onChange={(e) => setMaxPerTx(e.target.value)}
                className="num mt-1 w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-xs text-ink"
              />
            </div>
            <div>
              <label className="block font-mono text-[11px] uppercase text-graphite">Daily Cap (USDC)</label>
              <input
                type="number"
                value={dailyCap}
                onChange={(e) => setDailyCap(e.target.value)}
                className="num mt-1 w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-xs text-ink"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {FLAGSHIP_STOCK_TICKERS.map((t) => {
              const on = allowedTickers.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleAllowed(t)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                    on ? 'bg-net/15 text-net border border-net/40' : 'bg-paper border border-rule text-graphite'
                  }`}
                >
                  {on ? `✓ ${t}` : t}
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-rule bg-[#16130E] p-3 font-mono text-[11px] text-[#F4EFE5] overflow-x-auto">
            <div className="flex items-center gap-1.5 text-net mb-1">
              <Terminal className="size-3.5" />
              <span>CLI Checkout &amp; Policy Check</span>
            </div>
            <code>
              pnpm parallax:cli quote --ticker {ticker} --amount {maxPerTx || '5'} --pay USDC
            </code>
          </div>
        </section>
      </div>

      {/* 4. Seedless Passkey + Gasless Sponsored Testnet Demo */}
      <section className="rounded-[var(--radius-card)] border border-session/40 bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-session">
            <Fingerprint className="size-4" />
            <span>Seedless Passkey + Sponsored Gasless Testnet Demo</span>
          </div>
          <span className="rounded-full bg-session/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
            Testnet Preview (Unaudited Smart-Account Demo)
          </span>
        </div>
        <h2 className="font-display text-xl font-semibold text-ink">
          Zero seed phrase. Zero XLM gas. Test live on Stellar Testnet.
        </h2>
        <p className="text-xs leading-relaxed text-graphite max-w-3xl">
          Creates a WebAuthn <code className="font-mono text-ink">secp256r1</code> (CAP-51) Passkey session, provisions a Stellar Testnet account via Friendbot, and submits a real on-chain transaction fee-sponsored via <code className="font-mono text-ink">FeeBumpTransaction</code> (<code className="font-mono text-ink">/api/testnet/sponsor</code>). Kept on Testnet per Stellar smart-account audit guidance.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={pkBusy}
            onClick={() => void handlePasskeyCreate()}
            className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-xs font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
          >
            {pkBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Fingerprint className="size-3.5" />}
            <span>{pkSession ? 'Passkey Ready ✓' : '1. Create Passkey Session (Testnet)'}</span>
          </button>

          {pkSession && (
            <button
              type="button"
              disabled={pkTxBusy}
              onClick={() => void handleSponsoredTx()}
              className="inline-flex items-center gap-2 rounded-xl bg-net px-4 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {pkTxBusy ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
              <span>2. Send Fee-Sponsored {ticker} Intent (0 XLM Gas)</span>
            </button>
          )}
        </div>

        {pkSession && (
          <div className="rounded-xl border border-rule bg-paper p-3 text-xs font-mono text-graphite space-y-1">
            <div>Account: <span className="text-ink">{pkSession.publicKey}</span></div>
            <div>WebAuthn secp256r1: <span className="text-net">{pkSession.webAuthnUsed ? 'Active' : 'Fallback key (headless browser)'}</span></div>
          </div>
        )}

        {pkTxResult && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              pkTxResult.ok
                ? 'border-net/40 bg-net/10 text-ink'
                : 'border-gross/40 bg-gross/10 text-gross'
            }`}
          >
            {pkTxResult.ok ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>✓ Sponsored Testnet transaction confirmed (0 XLM paid by user).</span>
                {pkTxResult.explorerUrl && (
                  <a
                    href={pkTxResult.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-net underline"
                  >
                    StellarExpert Testnet <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
            ) : (
              <span>{pkTxResult.error || 'Sponsored Testnet submission failed.'}</span>
            )}
          </div>
        )}
      </section>

      {/* 5. Deployed Contract Matrix */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 text-xs space-y-2">
        <p className="font-mono text-[11px] uppercase tracking-wider text-graphite">
          Verified Protocol 30 &amp; Mainnet Contracts
        </p>
        <div className="grid gap-2 sm:grid-cols-2 font-mono">
          <div className="rounded-lg bg-paper px-3 py-2">
            <span className="text-graphite">Mainnet ParallaxCctpEntry: </span>
            <span className="text-ink break-all">{testnetContracts.cctpEntryMainnetId}</span>
          </div>
          <div className="rounded-lg bg-paper px-3 py-2">
            <span className="text-graphite">Testnet ParallaxOracle (P30 Guard): </span>
            <span className="text-ink break-all">{testnetContracts.oracleId}</span>
          </div>
          <div className="rounded-lg bg-paper px-3 py-2">
            <span className="text-graphite">Testnet ParallaxDepositRouter (P30): </span>
            <span className="text-ink break-all">{testnetContracts.depositRouterId}</span>
          </div>
          <div className="rounded-lg bg-paper px-3 py-2">
            <span className="text-graphite">Testnet ParallaxAgentPolicy (P30): </span>
            <span className="text-ink break-all">{testnetContracts.agentPolicyId}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
