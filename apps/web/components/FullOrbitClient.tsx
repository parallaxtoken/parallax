'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownUp,
  ArrowRight,
  Bot,
  CheckCircle2,
  ExternalLink,
  Fingerprint,
  Globe,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  STELLAR_TESTNET,
  type FlagshipStockTicker,
} from '@parallax/registry';
import {
  createPasskeyTestnetSession,
  executeSponsoredTestnetPing,
  type PasskeyTestnetSession,
} from '@/lib/passkeyWallet';
import {
  getNetworkPassphrase,
  getRpcUrl,
  isMainnetMode,
  signStellarTransactionXdr,
} from '@/lib/stellarWallet';
import { TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { useStellarWallet } from './StellarWalletProvider';
import { ReverseStockSellClient } from './ReverseStockSellClient';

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

interface BridgeQuoteResponse {
  ok: boolean;
  payAsset: 'XLM' | 'USDC';
  payAmount: number;
  xlmPriceUsd: number;
  grossUsd: number;
  totalFeeUsd: number;
  netUsdcBridged: number;
  destChain: string;
  destChainLabel: string;
  destDomain: number;
  destAsset: string;
  receiveSymbol: string;
  estimatedReceiveAmount: number;
  estimatedSeconds: number;
  rail: string;
  recipientCheck?: { valid: boolean; encoded32Hex?: string; error?: string } | null;
  error?: string;
}

interface AgentBatchResponse {
  ok: boolean;
  policyVerdict: 'APPROVED' | 'BLOCKED_BY_POLICY';
  violations: string[];
  xlmPriceUsd: number;
  legCount: number;
  totalUsdc: number;
  remainingDailyCapUsdc: number;
  legs: Array<{
    index: number;
    recipient: string;
    chain: 'stellar' | 'base' | 'solana' | 'invalid';
    payAsset: 'USDC' | 'XLM';
    ticker: string;
    amount: number;
    usdcValue: number;
    estimatedOutput: string;
    valid: boolean;
    error?: string;
  }>;
  stellarAtomicOpCount: number;
  atomicStellarXdr: string | null;
  sorobanAgentPolicyContract: string;
  sorobanBatchPayload: Array<{ recipient: string; ticker: string; amount_usdc: string }>;
  error?: string;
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

const BRIDGE_CHAINS = [
  { id: 'base', label: 'Base' },
  { id: 'solana', label: 'Solana' },
  { id: 'arbitrum', label: 'Arbitrum' },
  { id: 'bsc', label: 'BNB Chain' },
  { id: 'xlayer', label: 'X Layer' },
  { id: 'stellar', label: 'Stellar' },
] as const;

export function FullOrbitClient({
  testnetContracts,
}: {
  testnetContracts: {
    oracleId: string;
    depositRouterId: string;
    agentPolicyId: string;
    routerId: string;
    cctpEntryMainnetId: string;
  };
}) {
  const { wallet, connectFreighter } = useStellarWallet();
  const connectedStellar = wallet?.publicKey ?? null;
  const [ticker, setTicker] = useState<FlagshipStockTicker>('NVDA');
  const [guardData, setGuardData] = useState<OracleGuardResponse | null>(null);
  const [guardLoading, setGuardLoading] = useState(false);

  // 1. Zebra-style Stellar -> Any Wallet Exchange state
  const [bridgePayAsset, setBridgePayAsset] = useState<'XLM' | 'USDC'>('XLM');
  const [bridgeAmount, setBridgeAmount] = useState('40');
  const [bridgeDestChain, setBridgeDestChain] = useState<string>('base');
  const [bridgeDestAsset, setBridgeDestAsset] = useState<string>('NVDA');
  const [bridgeRecipient, setBridgeRecipient] = useState('0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1');
  const [bridgeQuote, setBridgeQuote] = useState<BridgeQuoteResponse | null>(null);
  const [bridgeLoading, setBridgeLoading] = useState(false);

  // 2. Muxed deposit route state
  const [muxWallet, setMuxWallet] = useState('0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1');
  const depositId = useMemo(() => deterministicDepositId(muxWallet || 'demo', ticker), [muxWallet, ticker]);

  // 3. Agentic multi-recipient batch state
  const [maxPerTx, setMaxPerTx] = useState('25');
  const [dailyCap, setDailyCap] = useState('100');
  const [allowedTickers, setAllowedTickers] = useState<string[]>(['NVDA', 'AAPL', 'TSLA', 'USDC', 'XLM']);
  const [agentPrompt, setAgentPrompt] = useState(
    'Send 5 USDC of NVDA to 0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1 and 4 USDC to GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK and 10 XLM to GDRDVM5UVXUY4YFUHE66RAQNTUHEEG2F5DWV2Z2MKPZASFKBTS2RGO3X'
  );
  const [batchPlan, setBatchPlan] = useState<AgentBatchResponse | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchSigning, setBatchSigning] = useState(false);
  const [batchTxResult, setBatchTxResult] = useState<{
    ok: boolean;
    txHash?: string;
    explorerUrl?: string;
    error?: string;
  } | null>(null);

  // 4. Passkey sponsored testnet demo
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

  async function refreshBridgeQuote() {
    const n = Number(bridgeAmount);
    if (!Number.isFinite(n) || n <= 0) return;
    setBridgeLoading(true);
    try {
      const qs = new URLSearchParams({
        payAsset: bridgePayAsset,
        amount: String(n),
        destChain: bridgeDestChain,
        destAsset: bridgeDestAsset,
        recipient: bridgeRecipient.trim(),
      });
      const res = await fetch(`/api/orbit/bridge-quote?${qs.toString()}`, { cache: 'no-store' });
      const data = (await res.json()) as BridgeQuoteResponse;
      if (data.ok) setBridgeQuote(data);
    } finally {
      setBridgeLoading(false);
    }
  }

  async function planAgentBatch() {
    setBatchLoading(true);
    setBatchTxResult(null);
    try {
      const res = await fetch('/api/agent/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: agentPrompt,
          sourceStellarAddress: connectedStellar ?? undefined,
          network: isMainnetMode() ? 'mainnet' : 'testnet',
          policy: {
            maxPerTxUsdc: Number(maxPerTx || 25),
            dailyCapUsdc: Number(dailyCap || 100),
            allowedTickers,
          },
        }),
      });
      const data = (await res.json()) as AgentBatchResponse;
      setBatchPlan(data);
    } finally {
      setBatchLoading(false);
    }
  }

  async function signAndBroadcastAtomicStellarBatch() {
    if (!batchPlan?.atomicStellarXdr) return;
    setBatchSigning(true);
    setBatchTxResult(null);
    try {
      if (!wallet) {
        await connectFreighter();
        throw new Error('Wallet connected — click again to sign and submit the atomic batch.');
      }
      const passphrase = getNetworkPassphrase();
      const signedXdr = await signStellarTransactionXdr(batchPlan.atomicStellarXdr, wallet);
      const tx = TransactionBuilder.fromXDR(signedXdr, passphrase);
      const server = new rpc.Server(getRpcUrl());
      const sent = await server.sendTransaction(tx);
      if (sent.status === 'ERROR') {
        throw new Error(`Transaction rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
      }
      const polled = await server.pollTransaction(sent.hash, { attempts: 18 });
      const explorerBase = isMainnetMode()
        ? 'https://stellar.expert/explorer/public/tx/'
        : 'https://stellar.expert/explorer/testnet/tx/';
      setBatchTxResult({
        ok: polled.status === rpc.Api.GetTransactionStatus.SUCCESS,
        txHash: sent.hash,
        explorerUrl: `${explorerBase}${sent.hash}`,
        error:
          polled.status === rpc.Api.GetTransactionStatus.SUCCESS
            ? undefined
            : `Final status: ${polled.status}`,
      });
    } catch (e) {
      setBatchTxResult({
        ok: false,
        error: e instanceof Error ? e.message : 'Atomic batch submission failed.',
      });
    } finally {
      setBatchSigning(false);
    }
  }

  useEffect(() => {
    void refreshGuard(ticker);
  }, [ticker]);

  useEffect(() => {
    const id = setTimeout(() => {
      void refreshBridgeQuote();
    }, 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgePayAsset, bridgeAmount, bridgeDestChain, bridgeDestAsset, bridgeRecipient]);

  useEffect(() => {
    void planAgentBatch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleAllowed(t: string) {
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
            onClick={() => {
              setTicker(t);
              if ((FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(bridgeDestAsset)) {
                setBridgeDestAsset(t);
              }
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              ticker === t ? 'bg-ink text-paper' : 'border border-rule bg-paper-3 text-ink hover:border-net'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* 1. Zebra-Style Stellar -> Any Wallet Exchange + 2. Reverse Stock -> XLM Off-Ramp */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Zebra-Style Stellar -> Any Wallet Exchange */}
        <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-net">
              <Globe className="size-4" />
              <span>Zebra-Style Wallet Exchange · Stellar → Any Wallet</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshBridgeQuote()}
              disabled={bridgeLoading}
              className="inline-flex items-center gap-1 font-mono text-[11px] text-graphite hover:text-ink"
            >
              <RefreshCw className={`size-3 ${bridgeLoading ? 'animate-spin' : ''}`} />
              Quote
            </button>
          </div>

          <h2 className="font-display text-xl font-semibold text-ink">
            Exchange from Stellar to Any Chain &amp; Wallet
          </h2>
          <p className="text-xs leading-relaxed text-graphite">
            Pay in native <strong className="text-ink">XLM</strong> or <strong className="text-ink">USDC</strong> on Stellar and route directly to any Base, Solana, Arbitrum, BNB Chain, X Layer, or Stellar wallet via Circle CCTP V2 &amp; Stellar SDEX.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-mono text-[11px] uppercase text-graphite">Pay on Stellar</label>
              <div className="mt-1 flex items-center gap-1.5 rounded-xl border border-rule bg-paper px-2.5 py-1.5">
                <input
                  type="number"
                  min="1"
                  value={bridgeAmount}
                  onChange={(e) => setBridgeAmount(e.target.value)}
                  className="num w-full bg-transparent font-mono text-xs font-semibold text-ink outline-none"
                />
                <select
                  value={bridgePayAsset}
                  onChange={(e) => setBridgePayAsset(e.target.value as 'XLM' | 'USDC')}
                  className="bg-transparent font-mono text-xs font-semibold text-net outline-none"
                >
                  <option value="XLM">XLM</option>
                  <option value="USDC">USDC</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-mono text-[11px] uppercase text-graphite">Receive Asset</label>
              <select
                value={bridgeDestAsset}
                onChange={(e) => setBridgeDestAsset(e.target.value)}
                className="mt-1 w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-xs font-semibold text-ink outline-none focus:border-net"
              >
                <option value="USDC">USDC (Native Stablecoin)</option>
                {FLAGSHIP_STOCK_TICKERS.map((t) => (
                  <option key={t} value={t}>
                    {t} (Tokenized Stock)
                  </option>
                ))}
                <option value="XLM">XLM (Stellar Native)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {BRIDGE_CHAINS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setBridgeDestChain(c.id);
                  if (c.id === 'solana') setBridgeRecipient('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin');
                  else if (c.id === 'stellar')
                    setBridgeRecipient(
                      connectedStellar || 'GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK'
                    );
                  else setBridgeRecipient('0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1');
                }}
                className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                  bridgeDestChain === c.id
                    ? 'bg-ink text-paper'
                    : 'border border-rule bg-paper text-graphite hover:text-ink'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-graphite">
              Any Destination Wallet ({bridgeDestChain.toUpperCase()})
            </label>
            <input
              value={bridgeRecipient}
              onChange={(e) => setBridgeRecipient(e.target.value)}
              className="mt-1 w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-xs text-ink outline-none focus:border-net"
            />
            {bridgeQuote?.recipientCheck && !bridgeQuote.recipientCheck.valid && (
              <p className="mt-1 text-[11px] text-gross">{bridgeQuote.recipientCheck.error}</p>
            )}
          </div>

          {bridgeQuote && (
            <div className="rounded-xl border border-rule bg-paper p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-graphite">Estimated Delivery</span>
                <span className="num font-mono text-base font-semibold text-net">
                  {bridgeQuote.estimatedReceiveAmount.toFixed(
                    bridgeQuote.destAsset === 'USDC' || bridgeQuote.destAsset === 'XLM' ? 2 : 5
                  )}{' '}
                  {bridgeQuote.receiveSymbol}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-graphite">
                <span>Rail</span>
                <span className="truncate max-w-[260px] text-ink">{bridgeQuote.destChainLabel}</span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-graphite">
                <span>Fees / Est. Time</span>
                <span className="num font-mono text-ink">
                  ${bridgeQuote.totalFeeUsd.toFixed(2)} · ~{bridgeQuote.estimatedSeconds}s
                </span>
              </div>
            </div>
          )}

          <Link
            href={`/app/t/${(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(bridgeDestAsset) ? bridgeDestAsset : ticker}`}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-2.5 text-xs font-semibold text-white transition hover:opacity-90"
          >
            <span>Execute Live Stellar Mainnet Exchange</span>
            <ArrowRight className="size-3.5" />
          </Link>
        </section>

        {/* Two-Way Reverse Off-Ramp: Burn Tokenized Stock -> Native Stellar XLM */}
        <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-unit">
            <ArrowDownUp className="size-4" />
            <span>Two-Way Reverser · Tokenized Stock → XLM</span>
          </div>
          <h2 className="font-display text-xl font-semibold text-ink">
            Burn {BASE_VERIFIED_STOCKS[ticker].symbol} Back to Native Stellar XLM
          </h2>
          <p className="text-xs leading-relaxed text-graphite">
            Completes the two-way loop: swap Base <strong className="text-ink">{BASE_VERIFIED_STOCKS[ticker].symbol}</strong> (or Solana <strong className="text-ink">{ticker}x</strong>) into USDC, burn on Circle CCTP V2 to Stellar Domain 27, and exit into native <strong className="text-ink">XLM</strong> via Stellar SDEX or <code className="font-mono text-ink">ParallaxRouter::burn_stock_to_xlm</code>.
          </p>

          <ReverseStockSellClient ticker={ticker} />
        </section>
      </div>

      {/* 3. Agentic Multi-Recipient Batch Sender (Natural Language + On-Chain Policy Vault) */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-net">
              <Bot className="size-4" />
              <span>Protocol 30 · Agentic Multi-Recipient Batch Payouts</span>
            </div>
            <h2 className="font-display mt-1 text-2xl font-semibold text-ink">
              Tell the Agent to Send to Multiple Accounts at Once
            </h2>
            <p className="mt-1 text-xs text-graphite max-w-3xl">
              Describe a multi-wallet payout in plain English across Stellar (<code className="font-mono text-ink">G…</code>), Base (<code className="font-mono text-ink">0x…</code>), and Solana wallets. Enforced by on-chain <code className="font-mono text-ink">ParallaxAgentPolicy::execute_agent_batch_payout</code> (up to 10 recipients atomically within per-tx &amp; 24h daily caps).
            </p>
          </div>
          <span className="rounded-full bg-net/15 px-3 py-1 font-mono text-[11px] font-semibold text-net">
            Atomic Multi-Op + Policy Guard
          </span>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
          <div className="space-y-3">
            <label className="block font-mono text-[11px] uppercase text-graphite">
              Natural-Language Agent Command
            </label>
            <textarea
              rows={3}
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
              className="w-full rounded-xl border border-rule bg-paper p-3 font-mono text-xs text-ink outline-none focus:border-net"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={batchLoading}
                onClick={() => void planAgentBatch()}
                className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-xs font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
              >
                {batchLoading ? <Loader2 className="size-3.5 animate-spin" /> : <Bot className="size-3.5" />}
                <span>Parse &amp; Verify Against Agent Policy</span>
              </button>

              {batchPlan?.policyVerdict === 'APPROVED' && batchPlan.stellarAtomicOpCount > 0 && (
                <button
                  type="button"
                  disabled={batchSigning}
                  onClick={() => void signAndBroadcastAtomicStellarBatch()}
                  className="inline-flex items-center gap-2 rounded-xl bg-net px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {batchSigning ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                  <span>
                    {batchPlan.atomicStellarXdr
                      ? `Sign & Send ${batchPlan.stellarAtomicOpCount} Stellar Accounts Atomically`
                      : `Connect Wallet to Build ${batchPlan.stellarAtomicOpCount}-Op Atomic Tx`}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-rule bg-paper p-4 space-y-3">
            <p className="font-mono text-[11px] uppercase text-graphite">Human-Enforced Policy Limits</p>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-mono text-[10px] uppercase text-graphite">Max / Batch ($)</label>
                <input
                  type="number"
                  value={maxPerTx}
                  onChange={(e) => setMaxPerTx(e.target.value)}
                  className="num mt-1 w-full rounded-lg border border-rule bg-paper-3 px-2.5 py-1.5 font-mono text-xs text-ink"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-graphite">24h Daily Cap ($)</label>
                <input
                  type="number"
                  value={dailyCap}
                  onChange={(e) => setDailyCap(e.target.value)}
                  className="num mt-1 w-full rounded-lg border border-rule bg-paper-3 px-2.5 py-1.5 font-mono text-xs text-ink"
                />
              </div>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase text-graphite mb-1.5">Allowed Assets / Tickers</p>
              <div className="flex flex-wrap gap-1.5">
                {['NVDA', 'AAPL', 'TSLA', 'MSFT', 'USDC', 'XLM'].map((t) => {
                  const on = allowedTickers.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleAllowed(t)}
                      className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                        on
                          ? 'bg-net/15 text-net border border-net/40'
                          : 'bg-paper-3 border border-rule text-graphite'
                      }`}
                    >
                      {on ? `✓ ${t}` : t}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {batchPlan && (
          <div className="space-y-3">
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
                batchPlan.policyVerdict === 'APPROVED'
                  ? 'border-net/40 bg-net/10 text-ink'
                  : 'border-gross/40 bg-gross/10 text-gross'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 font-semibold">
                {batchPlan.policyVerdict === 'APPROVED' ? (
                  <ShieldCheck className="size-4 text-net" />
                ) : (
                  <ShieldAlert className="size-4 text-gross" />
                )}
                Policy Verdict: {batchPlan.policyVerdict} ({batchPlan.legCount} accounts · Total $
                {batchPlan.totalUsdc?.toFixed(2)} USDC)
              </span>
              <span className="font-mono text-[11px]">
                Remaining 24h Cap: ${batchPlan.remainingDailyCapUsdc?.toFixed(2)}
              </span>
            </div>

            {batchPlan.violations?.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-gross space-y-0.5">
                {batchPlan.violations.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            )}

            {batchPlan.legs?.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-rule bg-paper">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-rule font-mono text-[10px] uppercase text-graphite">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Chain</th>
                      <th className="px-3 py-2">Recipient Account</th>
                      <th className="px-3 py-2">Asset / Stock</th>
                      <th className="px-3 py-2">USD Value</th>
                      <th className="px-3 py-2">Route</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule font-mono">
                    {batchPlan.legs.map((l) => (
                      <tr key={`${l.index}-${l.recipient}`}>
                        <td className="px-3 py-2 text-graphite">{l.index}</td>
                        <td className="px-3 py-2 uppercase font-semibold text-net">{l.chain}</td>
                        <td className="px-3 py-2 text-ink">
                          {l.recipient.slice(0, 10)}…{l.recipient.slice(-6)}
                        </td>
                        <td className="px-3 py-2 text-ink">
                          {l.amount} {l.payAsset} → {l.ticker}
                        </td>
                        <td className="num px-3 py-2 text-ink">${l.usdcValue.toFixed(2)}</td>
                        <td className="px-3 py-2 text-graphite">{l.estimatedOutput}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {batchTxResult && (
              <div
                className={`rounded-xl border p-3 text-xs ${
                  batchTxResult.ok
                    ? 'border-net/40 bg-net/10 text-ink'
                    : 'border-gross/40 bg-gross/10 text-gross'
                }`}
              >
                {batchTxResult.ok ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>✓ Atomic multi-account Stellar transaction confirmed on-chain!</span>
                    {batchTxResult.explorerUrl && (
                      <a
                        href={batchTxResult.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-net underline"
                      >
                        View on StellarExpert <ExternalLink className="size-3" />
                      </a>
                    )}
                  </div>
                ) : (
                  <span>{batchTxResult.error}</span>
                )}
              </div>
            )}
          </div>
        )}

        <div className="rounded-xl border border-rule bg-[#16130E] p-3 font-mono text-[11px] text-[#F4EFE5] overflow-x-auto">
          <div className="flex items-center gap-1.5 text-net mb-1">
            <Terminal className="size-3.5" />
            <span>Terminal CLI — Two-Way Quotes &amp; Multi-Account Agent Batch</span>
          </div>
          <code>
            pnpm parallax:cli reverse --ticker {ticker} --shares 0.05 &nbsp;|&nbsp; pnpm parallax:cli batch --prompt &quot;Send 5 USDC of NVDA to 0x7BA4… and 10 XLM to G…&quot;
          </code>
        </div>
      </section>

      {/* 4. Multi-Oracle Median Price Guard */}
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

      {/* 5. Muxed Deposit Router + Seedless Passkey Sponsored Testnet Demo */}
      <div className="grid gap-6 lg:grid-cols-2">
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
            <code className="font-mono text-ink">u64 deposit_id</code> for Protocol 30 muxed addressing.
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
          </div>
        </section>

        <section className="rounded-[var(--radius-card)] border border-session/40 bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-session">
              <Fingerprint className="size-4" />
              <span>Seedless Passkey + Gasless Testnet Demo</span>
            </div>
            <span className="rounded-full bg-session/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
              Testnet Preview
            </span>
          </div>
          <h2 className="font-display text-xl font-semibold text-ink">
            Zero seed phrase. Zero XLM gas.
          </h2>
          <p className="text-xs leading-relaxed text-graphite">
            Creates a WebAuthn <code className="font-mono text-ink">secp256r1</code> (CAP-51) Passkey session on Stellar Testnet and submits a gasless <code className="font-mono text-ink">FeeBumpTransaction</code> via <code className="font-mono text-ink">/api/testnet/sponsor</code>.
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={pkBusy}
              onClick={() => void handlePasskeyCreate()}
              className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-xs font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
            >
              {pkBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Fingerprint className="size-3.5" />}
              <span>{pkSession ? 'Passkey Ready ✓' : '1. Create Passkey (Testnet)'}</span>
            </button>

            {pkSession && (
              <button
                type="button"
                disabled={pkTxBusy}
                onClick={() => void handleSponsoredTx()}
                className="inline-flex items-center gap-2 rounded-xl bg-net px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {pkTxBusy ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                <span>2. Send Sponsored {ticker} Intent</span>
              </button>
            )}
          </div>

          {pkSession && (
            <div className="rounded-xl border border-rule bg-paper p-3 text-xs font-mono text-graphite space-y-1">
              <div className="truncate">Account: <span className="text-ink">{pkSession.publicKey}</span></div>
              <div>WebAuthn secp256r1: <span className="text-net">{pkSession.webAuthnUsed ? 'Active' : 'Fallback key'}</span></div>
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
                  <span>✓ Sponsored Testnet tx confirmed (0 XLM gas).</span>
                  {pkTxResult.explorerUrl && (
                    <a
                      href={pkTxResult.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-net underline"
                    >
                      StellarExpert <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
              ) : (
                <span>{pkTxResult.error || 'Sponsored Testnet submit failed.'}</span>
              )}
            </div>
          )}
        </section>
      </div>

      {/* 6. Deployed Contract Matrix */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 text-xs space-y-2">
        <p className="font-mono text-[11px] uppercase tracking-wider text-graphite">
          Verified Protocol 30 (&ldquo;Bell&rdquo;) &amp; Mainnet Contracts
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
            <span className="text-graphite">Testnet ParallaxAgentPolicy (Batch P30): </span>
            <span className="text-ink break-all">{testnetContracts.agentPolicyId}</span>
          </div>
          <div className="rounded-lg bg-paper px-3 py-2 sm:col-span-2">
            <span className="text-graphite">Testnet ParallaxRouter (Two-Way Stock ⇄ XLM P30): </span>
            <span className="text-ink break-all">{testnetContracts.routerId || STELLAR_TESTNET.parallaxRouterContractId}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
