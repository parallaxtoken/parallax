'use client';

import { useEffect, useState } from 'react';
import {
  ArrowDownUp,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import {
  BASE_VERIFIED_STOCKS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { useStellarWallet } from './StellarWalletProvider';

interface ReverseQuoteResponse {
  ok: boolean;
  ticker: FlagshipStockTicker;
  shares: number;
  sourceChain: 'base' | 'solana';
  stockSymbol: string;
  routeVenue: string;
  usdcOutGross: number;
  cctpBridgeFeeUsd: number;
  netUsdcOnStellar: number;
  xlmPriceUsd: number;
  estimatedXlmOut: number;
  recommendedMinXlmOut: number;
  sdexQuoteUsed: boolean;
  recipientValid: boolean | null;
  steps: string[];
  error?: string;
}

interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export function ReverseStockSellClient({
  ticker,
  compact = false,
}: {
  ticker: FlagshipStockTicker;
  compact?: boolean;
}) {
  const { wallet } = useStellarWallet();
  const connectedStellar = wallet?.publicKey ?? null;
  const [sourceChain, setSourceChain] = useState<'base' | 'solana'>('base');
  const [shares, setShares] = useState('0.05');
  const [stellarRecipient, setStellarRecipient] = useState('');
  const [quote, setQuote] = useState<ReverseQuoteResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [evmAddress, setEvmAddress] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const [execStatus, setExecStatus] = useState<string | null>(null);
  const [burnTxHash, setBurnTxHash] = useState<string | null>(null);

  useEffect(() => {
    if (connectedStellar && !stellarRecipient) {
      setStellarRecipient(connectedStellar);
    }
  }, [connectedStellar, stellarRecipient]);

  async function refreshQuote() {
    const n = Number(shares);
    if (!Number.isFinite(n) || n <= 0) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        ticker,
        shares: String(n),
        sourceChain,
      });
      if (stellarRecipient.trim()) qs.set('stellarRecipient', stellarRecipient.trim());
      const res = await fetch(`/api/cctp/reverse-quote?${qs.toString()}`, { cache: 'no-store' });
      const data = (await res.json()) as ReverseQuoteResponse;
      if (!data.ok) {
        setError(data.error || 'Reverse quote unavailable.');
      } else {
        setQuote(data);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to fetch reverse quote.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const id = setTimeout(() => {
      void refreshQuote();
    }, 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticker, shares, sourceChain, stellarRecipient]);

  async function executeBaseReverseBurn() {
    setError(null);
    setExecStatus(null);
    setBurnTxHash(null);

    const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
    if (!eth) {
      setError('Install MetaMask, Rabby, or Coinbase Wallet on Base Mainnet to sign the reverse burn.');
      return;
    }
    if (!stellarRecipient.trim() || !/^G[A-Z2-7]{55}$/.test(stellarRecipient.trim())) {
      setError('Enter a valid Stellar G... recipient address to receive XLM.');
      return;
    }

    setExecuting(true);
    try {
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      const sender = accounts?.[0];
      if (!sender) throw new Error('No Base wallet connected.');
      setEvmAddress(sender);

      // Ensure Base Mainnet (chainId 8453 = 0x2105)
      try {
        await eth.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: '0x2105' }],
        });
      } catch {
        /* user may already be on Base */
      }

      setExecStatus('Building live Base KyberSwap + Circle CCTP V2 reverse bundle…');
      const buildRes = await fetch('/api/cctp/reverse-build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          shares: Number(shares),
          senderEvmAddress: sender,
          stellarRecipient: stellarRecipient.trim(),
        }),
      });
      const built = (await buildRes.json()) as {
        ok: boolean;
        error?: string;
        transactions?: Array<{ step: number; label: string; to: string; data: string }>;
      };
      if (!built.ok || !built.transactions?.length) {
        throw new Error(built.error || 'Could not build reverse transactions.');
      }

      let lastHash = '';
      for (const tx of built.transactions) {
        setExecStatus(`Sign Step ${tx.step}/${built.transactions.length}: ${tx.label}`);
        const hash = (await eth.request({
          method: 'eth_sendTransaction',
          params: [{ from: sender, to: tx.to, data: tx.data }],
        })) as string;
        lastHash = hash;
      }

      setBurnTxHash(lastHash);
      setExecStatus('Reverse burn submitted! Circle CCTP V2 will deliver USDC to Stellar for SDEX -> XLM conversion.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reverse burn failed or was cancelled.');
    } finally {
      setExecuting(false);
    }
  }

  const stockLabel = sourceChain === 'base' ? BASE_VERIFIED_STOCKS[ticker].symbol : `${ticker}x`;

  return (
    <div className={compact ? 'mt-4 space-y-3.5' : 'space-y-4'}>
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-rule bg-paper p-0.5 text-xs">
          {(['base', 'solana'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setSourceChain(c)}
              className={`rounded-lg px-3 py-1 font-medium transition ${
                sourceChain === c ? 'bg-ink text-paper' : 'text-graphite hover:text-ink'
              }`}
            >
              {c === 'base' ? 'Base (*c)' : 'Solana (xStocks)'}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void refreshQuote()}
          disabled={loading}
          className="inline-flex items-center gap-1 text-[11px] font-mono text-graphite hover:text-ink"
        >
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} />
          Quote
        </button>
      </div>

      <div className="space-y-1.5">
        <label className="block font-mono text-[11px] uppercase tracking-wider text-graphite">
          Burn / Sell {stockLabel} Shares
        </label>
        <div className="flex items-center rounded-xl border border-rule bg-paper px-3 py-2">
          <input
            type="number"
            min="0.001"
            step="0.01"
            value={shares}
            onChange={(e) => setShares(e.target.value)}
            className="num w-full bg-transparent font-mono text-sm font-semibold text-ink outline-none"
          />
          <span className="font-mono text-xs font-semibold text-net">{stockLabel}</span>
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="block font-mono text-[11px] uppercase tracking-wider text-graphite">
          Receive Native XLM at Stellar Wallet (G…)
        </label>
        <input
          value={stellarRecipient}
          onChange={(e) => setStellarRecipient(e.target.value)}
          placeholder="G... (connect Varial/Freighter or paste any Stellar wallet)"
          className="w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-xs text-ink outline-none focus:border-net"
        />
      </div>

      {quote && (
        <div className="rounded-xl border border-rule bg-paper p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-graphite">Estimated Native XLM Received</span>
            <span className="num font-mono text-base font-semibold text-net">
              {quote.estimatedXlmOut.toFixed(2)} XLM
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-graphite">
            <span>Exit Value ({quote.routeVenue.split(' ')[0]})</span>
            <span className="num font-mono text-ink">${quote.usdcOutGross.toFixed(4)} USDC</span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-graphite">
            <span>Circle CCTP V2 Fee ({sourceChain.toUpperCase()} → Stellar)</span>
            <span className="num font-mono text-ink">${quote.cctpBridgeFeeUsd.toFixed(2)}</span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-graphite">
            <span>Min Guaranteed Floor (2% slip)</span>
            <span className="num font-mono text-ink">{quote.recommendedMinXlmOut.toFixed(2)} XLM</span>
          </div>
          <div className="border-t border-rule pt-2 text-[11px] text-graphite space-y-0.5">
            {quote.steps.map((s) => (
              <p key={s}>{s}</p>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-gross/40 bg-gross/10 px-3 py-2 text-xs text-gross">
          {error}
        </div>
      )}

      {execStatus && (
        <div className="rounded-xl border border-net/40 bg-net/10 px-3 py-2 text-xs text-ink space-y-1">
          <div className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="size-3.5 text-net" />
            <span>{execStatus}</span>
          </div>
          {burnTxHash && (
            <a
              href={`https://basescan.org/tx/${burnTxHash}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-net underline"
            >
              View Base CCTP Burn on BaseScan <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      )}

      {sourceChain === 'base' ? (
        <button
          type="button"
          disabled={executing || loading || !quote}
          onClick={() => void executeBaseReverseBurn()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-xs font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
        >
          {executing ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <ArrowDownUp className="size-3.5" />
          )}
          <span>
            {evmAddress
              ? `Burn ${shares} ${stockLabel} → ${quote?.estimatedXlmOut.toFixed(1) ?? '…'} XLM`
              : `Connect Base Wallet & Burn ${stockLabel} → XLM`}
          </span>
        </button>
      ) : (
        <a
          href={`https://jup.ag/swap/${ticker}x-USDC`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rule bg-paper px-4 py-2.5 text-xs font-semibold text-ink hover:border-net"
        >
          <Wallet className="size-3.5" />
          <span>Swap {stockLabel} → USDC on Jupiter &amp; Bridge to Stellar</span>
          <ExternalLink className="size-3" />
        </a>
      )}
    </div>
  );
}
