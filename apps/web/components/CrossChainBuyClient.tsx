'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import {
  DESTINATION_NETWORKS,
  FLAGSHIP_STOCK_TICKERS,
  STELLAR_TESTNET,
  encodeEvmRecipient32,
  encodeSolanaRecipient32,
  type CrossChainQuoteBreakdown,
  type DestinationNetworkId,
  type FlagshipStockTicker,
} from '@parallax/registry';
import {
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import {
  type ActiveStellarWallet,
  type StellarAssetHolding,
  clearInstantTestnetWallet,
  connectFreighterWallet,
  createAndFundInstantTestnetWallet,
  fetchStellarWalletBalances,
  getNetworkPassphrase,
  getRpcUrl,
  isMainnetMode,
  loadInstantTestnetWallet,
  signStellarTransactionXdr,
} from '@/lib/stellarWallet';
import { explainSorobanError } from '@/lib/errors';

const DESTINATIONS: Array<Exclude<DestinationNetworkId, 'stellar'>> = ['solana', 'bsc', 'base', 'xlayer'];

const NETWORK_NAMES: Record<Exclude<DestinationNetworkId, 'stellar'>, string> = {
  solana: 'Solana',
  bsc: 'Binance (BSC)',
  base: 'Base',
  xlayer: 'X Layer',
};

const RECIPIENT_LABELS: Record<Exclude<DestinationNetworkId, 'stellar'>, string> = {
  solana: 'Solana wallet address',
  bsc: 'Binance / BNB Chain wallet (0x…)',
  base: 'Base wallet address (0x…)',
  xlayer: 'X Layer wallet address (0x…)',
};

function cleanAssetCode(code: string): string {
  if (code === 'pUSDC') return 'USDC';
  if (/^p[A-Z]{2,5}$/.test(code)) return code.slice(1);
  return code;
}

interface QuoteApiResponse {
  ok: boolean;
  mode: 'testnet' | 'mainnet';
  ticker: string;
  payAsset: 'XLM' | 'USDC';
  payAmount: number;
  xlmPriceUsd: number;
  stockPriceUsd: number;
  liveSolanaMarket?: {
    usdPrice: number;
    liquidityUsd: number;
    symbol: string;
    priceImpactPct: number | null;
  };
  liveLifiBscMarket?: {
    tool: string;
    symbol: string;
    outShares: number;
    executionDurationSec: number;
  } | null;
  quotes: CrossChainQuoteBreakdown[];
}

interface RecipientCheck {
  valid: boolean;
  note?: string;
  error?: string;
}

interface LegStatus {
  txHash: string;
  explorerUrl: string;
  steps: Array<{ id: string; label: string; status: string }>;
  note: string;
}

export function CrossChainBuyClient({ embeddedTicker }: { embeddedTicker?: string } = {}) {
  const isEmbedded = Boolean(embeddedTicker);
  const matchedFlagship =
    embeddedTicker && (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(embeddedTicker.toUpperCase())
      ? (embeddedTicker.toUpperCase() as FlagshipStockTicker)
      : null;

  const [wallet, setWallet] = useState<ActiveStellarWallet | null>(null);
  const [balances, setBalances] = useState<{
    xlm: number;
    usdc: number;
    allAssets: StellarAssetHolding[];
  }>({ xlm: 0, usdc: 0, allAssets: [] });
  const [walletBusy, setWalletBusy] = useState(false);

  const [ticker, setTicker] = useState<FlagshipStockTicker>(matchedFlagship ?? 'NVDA');
  const [networkId, setNetworkId] = useState<Exclude<DestinationNetworkId, 'stellar'>>('solana');
  const [payAsset, setPayAsset] = useState<'USDC' | 'XLM'>('USDC');
  const [amountStr, setAmountStr] = useState('100');
  const [minSharesStr, setMinSharesStr] = useState('');
  const [recipient, setRecipient] = useState('');
  const [recipientCheck, setRecipientCheck] = useState<RecipientCheck | null>(null);
  const [checkingRecipient, setCheckingRecipient] = useState(false);

  const [quoteData, setQuoteData] = useState<QuoteApiResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [txBusy, setTxBusy] = useState(false);
  const [txStep, setTxStep] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [legStatus, setLegStatus] = useState<LegStatus | null>(null);

  const refreshBalances = useCallback(async (pub: string) => {
    const b = await fetchStellarWalletBalances(pub);
    setBalances({ xlm: b.xlm, usdc: b.usdc, allAssets: b.allAssets });
  }, []);

  useEffect(() => {
    if (matchedFlagship) {
      setTicker(matchedFlagship);
    } else if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('ticker')?.toUpperCase();
      if (q && (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(q)) {
        setTicker(q as FlagshipStockTicker);
      }
    }
    const saved = loadInstantTestnetWallet();
    if (saved) {
      setWallet(saved);
      void refreshBalances(saved.publicKey);
    }
  }, [matchedFlagship, refreshBalances]);

  useEffect(() => {
    setRecipientCheck(null);
  }, [networkId]);

  useEffect(() => {
    const addr = recipient.trim();
    if (!addr) {
      setRecipientCheck(null);
      return;
    }
    const timer = setTimeout(() => {
      setCheckingRecipient(true);
      fetch(`/api/recipient?network=${networkId}&address=${encodeURIComponent(addr)}`)
        .then((r) => r.json())
        .then((d: RecipientCheck) => setRecipientCheck(d))
        .catch(() => setRecipientCheck(null))
        .finally(() => setCheckingRecipient(false));
    }, 350);
    return () => clearTimeout(timer);
  }, [recipient, networkId]);

  useEffect(() => {
    const amt = Number(amountStr);
    if (!Number.isFinite(amt) || amt <= 0) return;
    let cancelled = false;
    setQuoteLoading(true);
    fetch(
      `/api/cctp/quote?ticker=${ticker}&payAsset=${payAsset}&amount=${encodeURIComponent(amountStr)}`
    )
      .then((r) => r.json())
      .then((d: QuoteApiResponse) => {
        if (!cancelled && d.ok) {
          setQuoteData(d);
          const active = d.quotes.find((q) => q.networkId === networkId);
          if (active) setMinSharesStr(active.recommendedMinShares.toFixed(4));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setQuoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ticker, payAsset, amountStr, networkId]);

  const activeQuote = quoteData?.quotes.find((q) => q.networkId === networkId) ?? null;
  const activeSpec = DESTINATION_NETWORKS[networkId];

  async function handleInstantWallet() {
    setTxError(null);
    setWalletBusy(true);
    try {
      const w = await createAndFundInstantTestnetWallet();
      setWallet(w);
      await refreshBalances(w.publicKey);
    } catch (e) {
      setTxError(e instanceof Error ? e.message : 'Wallet setup failed.');
    } finally {
      setWalletBusy(false);
    }
  }

  async function handleFreighter() {
    setTxError(null);
    setWalletBusy(true);
    try {
      const w = await connectFreighterWallet();
      setWallet(w);
      await refreshBalances(w.publicKey);
    } catch (e) {
      setTxError(e instanceof Error ? e.message : 'Freighter connection failed.');
    } finally {
      setWalletBusy(false);
    }
  }

  async function submitSorobanOperation(op: xdr.Operation, activeWallet: ActiveStellarWallet): Promise<string> {
    const server = new rpc.Server(getRpcUrl());
    const source = await server.getAccount(activeWallet.publicKey);
    const rawTx = new TransactionBuilder(source, {
      fee: '200000',
      networkPassphrase: getNetworkPassphrase(),
    })
      .addOperation(op)
      .setTimeout(90)
      .build();

    const prepared = await server.prepareTransaction(rawTx);
    const signedXdr = await signStellarTransactionXdr(prepared.toXDR(), activeWallet);
    const signedTx = TransactionBuilder.fromXDR(signedXdr, getNetworkPassphrase());
    const sent = await server.sendTransaction(signedTx);
    if (sent.status === 'ERROR') {
      throw new Error(explainSorobanError(JSON.stringify(sent.errorResult ?? sent)));
    }
    const polled = await server.pollTransaction(sent.hash, { attempts: 20 });
    if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(explainSorobanError(`Transaction ${sent.hash}: ${polled.status}`));
    }
    return sent.hash;
  }

  async function handleExecute() {
    setTxError(null);
    setLegStatus(null);
    if (!wallet) {
      setTxError('Connect your Stellar wallet first.');
      return;
    }
    if (!recipient.trim()) {
      setTxError(`Paste your ${RECIPIENT_LABELS[networkId]}.`);
      return;
    }
    if (recipientCheck && !recipientCheck.valid) {
      setTxError(recipientCheck.error || 'Invalid destination wallet address.');
      return;
    }
    const payNum = Number(amountStr);
    const minSharesNum = Number(minSharesStr);
    if (!Number.isFinite(payNum) || payNum <= 0 || !Number.isFinite(minSharesNum) || minSharesNum <= 0) {
      setTxError('Enter a valid amount and share floor.');
      return;
    }

    const routerId =
      process.env.NEXT_PUBLIC_STELLAR_ROUTER_ID || STELLAR_TESTNET.parallaxRouterContractId!;
    const xlmSac = STELLAR_TESTNET.nativeXlmContractId!;
    const cctpEntryId =
      process.env.NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID || STELLAR_TESTNET.parallaxCctpEntryContractId!;

    setTxBusy(true);
    try {
      let usdcStroopsToSpend: bigint;

      if (payAsset === 'XLM') {
        const xlmStroops = BigInt(Math.round(payNum * 1e7));
        const routerExpected = BigInt(Math.floor(payNum * 0.25 * 1e7));
        const minOut = (routerExpected * 90n) / 100n;
        setTxStep('Converting XLM → USDC on Stellar…');
        await submitSorobanOperation(
          new Contract(routerId).call(
            'swap_asset_to_usdc',
            new Address(wallet.publicKey).toScVal(),
            new Address(xlmSac).toScVal(),
            nativeToScVal(xlmStroops, { type: 'i128' }),
            nativeToScVal(minOut, { type: 'i128' })
          ),
          wallet
        );
        usdcStroopsToSpend = routerExpected;
      } else {
        usdcStroopsToSpend = BigInt(Math.round(payNum * 1e7));
      }

      const server = new rpc.Server(getRpcUrl());
      const latestLedger = (await server.getLatestLedger()).sequence;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const minSharesWad = BigInt(Math.round(minSharesNum * 1e6)) * 1_000_000_000_000n;

      const recipientBytes =
        activeSpec.addressKind === 'solana'
          ? encodeSolanaRecipient32(recipient)
          : encodeEvmRecipient32(recipient);

      const forwardFeeStroops = BigInt(
        Math.round((activeQuote?.forwardFeeUsd ?? activeSpec.estimatedForwardFeeUsd) * 1e7)
      );
      const maxWrapperFeeStroops = BigInt(
        Math.max(5_000_000, Math.round(((activeQuote?.totalFeeUsd ?? 0.5) + 0.5) * 1e7))
      );

      const reqScVal = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: nativeToScVal(usdcStroopsToSpend, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('approval_expiration_ledger'), val: nativeToScVal(latestLedger + 30, { type: 'u32' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('deadline'), val: nativeToScVal(deadline, { type: 'u64' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('destination_domain'), val: nativeToScVal(activeSpec.cctpDomain, { type: 'u32' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('max_fee'), val: nativeToScVal(forwardFeeStroops, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('max_wrapper_fee'), val: nativeToScVal(maxWrapperFeeStroops, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('min_finality_threshold'), val: nativeToScVal(1000, { type: 'u32' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('min_shares_wad'), val: nativeToScVal(minSharesWad, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('mint_recipient'), val: xdr.ScVal.scvBytes(Buffer.from(recipientBytes)) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('route_mode'), val: xdr.ScVal.scvU32(activeSpec.routeModeEnum) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('ticker'), val: xdr.ScVal.scvSymbol(ticker) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('user'), val: new Address(wallet.publicKey).toScVal() }),
      ]);

      setTxStep(`Burning USDC on Stellar → ${NETWORK_NAMES[networkId]}…`);
      const burnHash = await submitSorobanOperation(
        new Contract(cctpEntryId).call('buy_stock_cross_chain', reqScVal),
        wallet
      );

      const statusRes = await fetch(`/api/cctp/status?txHash=${burnHash}`);
      const statusJson = (await statusRes.json()) as {
        explorerUrl?: string;
        steps?: Array<{ id: string; label: string; status: string }>;
        iris?: { note?: string };
      };

      setLegStatus({
        txHash: burnHash,
        explorerUrl: statusJson.explorerUrl || `https://stellar.expert/explorer/testnet/tx/${burnHash}`,
        steps: statusJson.steps ?? [],
        note: statusJson.iris?.note || 'Stellar burn confirmed on-chain.',
      });

      await refreshBalances(wallet.publicKey);
    } catch (e) {
      setTxError(explainSorobanError(e instanceof Error ? e.message : String(e)));
    } finally {
      setTxBusy(false);
      setTxStep(null);
    }
  }

  if (isEmbedded) {
    return (
      <div className="mt-4 space-y-4">
        {/* Stellar Wallet Bar */}
        <div className="flex flex-wrap items-center gap-2">
          {wallet ? (
            <>
              <span className="flex-1 truncate rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-[11px] text-ink">
                {wallet.publicKey.slice(0, 5)}…{wallet.publicKey.slice(-4)} · {balances.xlm.toFixed(0)} XLM ·{' '}
                {balances.usdc.toFixed(1)} USDC
              </span>
              <button
                type="button"
                onClick={() => refreshBalances(wallet.publicKey)}
                className="grid size-8 shrink-0 place-items-center rounded-xl border border-rule bg-paper text-graphite hover:text-ink"
                title="Refresh balances"
              >
                <RefreshCw className="size-3.5" />
              </button>
              {wallet.mode === 'instant-testnet' && (
                <button
                  type="button"
                  onClick={() => {
                    clearInstantTestnetWallet();
                    setWallet(null);
                    setBalances({ xlm: 0, usdc: 0, allAssets: [] });
                  }}
                  className="text-[11px] text-graphite hover:text-gross"
                >
                  Reset
                </button>
              )}
            </>
          ) : (
            <div className="grid w-full grid-cols-2 gap-2">
              {!isMainnetMode() && (
                <button
                  type="button"
                  disabled={walletBusy}
                  onClick={handleInstantWallet}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-net px-3 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  <Sparkles className="size-3.5" />
                  {walletBusy ? 'Setting up…' : 'Instant Wallet'}
                </button>
              )}
              <button
                type="button"
                disabled={walletBusy}
                onClick={handleFreighter}
                className={`rounded-xl border border-rule bg-paper px-3 py-2 text-xs font-semibold text-ink hover:border-net disabled:opacity-50 ${
                  isMainnetMode() ? 'col-span-2' : ''
                }`}
              >
                Connect Freighter
              </button>
            </div>
          )}
        </div>

        {/* Fallback stock selector only if current page ticker isn't in flagship cross-chain list */}
        {!matchedFlagship && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
              Cross-Chain Stock
            </label>
            <select
              value={ticker}
              onChange={(e) => setTicker(e.target.value as FlagshipStockTicker)}
              className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm font-medium text-ink outline-none focus:border-net"
            >
              {FLAGSHIP_STOCK_TICKERS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Destination Network */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
            Destination Network
          </label>
          <div className="grid grid-cols-2 gap-2">
            {DESTINATIONS.map((id) => {
              const q = quoteData?.quotes.find((x) => x.networkId === id);
              const selected = networkId === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setNetworkId(id)}
                  className={`rounded-xl border p-2.5 text-left transition ${
                    selected
                      ? 'border-net bg-net/10 ring-1 ring-net/40'
                      : 'border-rule bg-paper hover:border-net/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-ink">{NETWORK_NAMES[id]}</span>
                    {q && <span className="font-mono text-[10px] text-graphite">~{q.estimatedSeconds}s</span>}
                  </div>
                  {q && (
                    <div className="mt-0.5 font-mono text-[11px] font-semibold text-net">
                      ≈ {q.estimatedRealShares.toFixed(4)} {ticker}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between rounded-xl border border-rule/70 bg-paper-2 px-3 py-2 text-[11px]">
            <span className="font-medium text-graphite">Stellar Native</span>
            <span className="rounded-full bg-session/20 px-2 py-0.5 font-semibold text-ink">Coming Soon</span>
          </div>
        </div>

        {/* Destination Wallet */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
            {RECIPIENT_LABELS[networkId]}
          </label>
          <input
            type="text"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            placeholder={activeSpec.addressPlaceholder}
            className="w-full rounded-xl border border-rule bg-paper px-3 py-2.5 font-mono text-xs text-ink outline-none focus:border-net"
          />
          {checkingRecipient && <p className="mt-1 text-[11px] text-graphite">Checking wallet…</p>}
          {recipientCheck && !checkingRecipient && (
            <p className={`mt-1 text-[11px] ${recipientCheck.valid ? 'text-net' : 'text-gross'}`}>
              {recipientCheck.valid ? `✓ ${recipientCheck.note}` : `✗ ${recipientCheck.error}`}
            </p>
          )}
        </div>

        {/* Pay Asset + Amount + Share Floor */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-graphite">
              Pay on Stellar
            </label>
            <div className="grid grid-cols-2 gap-1">
              {(['USDC', 'XLM'] as const).map((asset) => (
                <button
                  key={asset}
                  type="button"
                  onClick={() => {
                    setPayAsset(asset);
                    setAmountStr(asset === 'XLM' ? '400' : '100');
                  }}
                  className={`rounded-xl border py-2 text-xs font-semibold transition ${
                    payAsset === asset
                      ? 'border-net bg-net/15 text-net'
                      : 'border-rule bg-paper text-ink'
                  }`}
                >
                  {asset}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-graphite">
              Amount ({payAsset})
            </label>
            <input
              type="number"
              min="1"
              step="any"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              className="num w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-graphite">
            Min {ticker} Shares
          </label>
          <input
            type="number"
            min="0.0001"
            step="0.0001"
            value={minSharesStr}
            onChange={(e) => setMinSharesStr(e.target.value)}
            className="num w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
          />
        </div>

        {/* Compact Live Quote */}
        {activeQuote && (
          <div className="rounded-xl border border-rule bg-paper p-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-graphite">Price</span>
              <span className="num font-mono text-ink">
                {quoteLoading ? 'Updating…' : quoteData ? `$${quoteData.stockPriceUsd.toFixed(2)}` : '–'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite">Fees (Circle + Protocol)</span>
              <span className="num font-mono text-ink">
                ${(activeQuote.forwardFeeUsd + activeQuote.wrapperFeeUsd).toFixed(4)}
              </span>
            </div>
            <div className="flex justify-between border-t border-rule pt-1.5 font-semibold text-net">
              <span>Est. {ticker} Shares</span>
              <span className="num font-mono">{activeQuote.estimatedRealShares.toFixed(4)}</span>
            </div>
          </div>
        )}

        {txError && (
          <div className="flex items-start gap-2 rounded-xl border border-gross/30 bg-gross/10 p-3 text-xs text-gross">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{txError}</span>
          </div>
        )}

        <button
          type="button"
          disabled={txBusy || !wallet || (recipientCheck !== null && !recipientCheck.valid)}
          onClick={handleExecute}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {txBusy ? (
            <span>{txStep || 'Signing on Stellar…'}</span>
          ) : (
            <>
              <span>
                Buy {ticker} on {NETWORK_NAMES[networkId]}
              </span>
              <ArrowRight className="size-4" />
            </>
          )}
        </button>

        {legStatus && (
          <div className="rounded-xl border border-net/40 bg-paper p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-net">Receipt</span>
              <a
                href={legStatus.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-net hover:underline"
              >
                Explorer <ExternalLink className="size-3" />
              </a>
            </div>
            <div className="space-y-1">
              {legStatus.steps.map((s) => (
                <div key={s.id} className="flex items-center gap-2 text-xs text-ink">
                  <CheckCircle2
                    className={`size-3.5 shrink-0 ${
                      s.status === 'done' ? 'text-net' : s.status === 'simulated' ? 'text-session' : 'text-graphite'
                    }`}
                  />
                  <span>{s.label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Compact Header + Wallet Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">
            Cross-Chain Buy
          </h1>
          <p className="mt-1 text-sm text-graphite">
            Burn on Stellar. Receive real stocks in your destination wallet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {wallet ? (
            <>
              <span className="rounded-xl border border-rule bg-paper-3 px-3 py-2 font-mono text-xs text-ink">
                {wallet.publicKey.slice(0, 6)}…{wallet.publicKey.slice(-4)} · {balances.xlm.toFixed(1)} XLM ·{' '}
                {balances.usdc.toFixed(1)} USDC
              </span>
              <button
                type="button"
                onClick={() => refreshBalances(wallet.publicKey)}
                className="grid size-9 place-items-center rounded-xl border border-rule bg-paper-3 text-graphite hover:text-ink"
                title="Refresh balances"
              >
                <RefreshCw className="size-3.5" />
              </button>
              {wallet.mode === 'instant-testnet' && (
                <button
                  type="button"
                  onClick={() => {
                    clearInstantTestnetWallet();
                    setWallet(null);
                    setBalances({ xlm: 0, usdc: 0, allAssets: [] });
                  }}
                  className="rounded-xl px-2.5 py-2 text-xs text-graphite hover:text-gross"
                >
                  Reset
                </button>
              )}
            </>
          ) : (
            <>
              {!isMainnetMode() && (
                <button
                  type="button"
                  disabled={walletBusy}
                  onClick={handleInstantWallet}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-net px-4 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  <Sparkles className="size-3.5" />
                  {walletBusy ? 'Setting up…' : 'Instant Testnet Wallet'}
                </button>
              )}
              <button
                type="button"
                disabled={walletBusy}
                onClick={handleFreighter}
                className="rounded-xl border border-rule bg-paper-3 px-4 py-2.5 text-xs font-semibold text-ink hover:border-net disabled:opacity-50"
              >
                Connect Freighter
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main 2-Column Xebra-Clean Card */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-5">
          {/* 1. Stock */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-graphite mb-2">
              Stock
            </label>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {FLAGSHIP_STOCK_TICKERS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTicker(t)}
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                    ticker === t
                      ? 'border-net bg-net/15 text-net'
                      : 'border-rule bg-paper text-ink hover:border-net/50'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Network */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-graphite mb-2">
              Destination Network
            </label>
            <div className="grid grid-cols-2 gap-2">
              {DESTINATIONS.map((id) => {
                const q = quoteData?.quotes.find((x) => x.networkId === id);
                const selected = networkId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setNetworkId(id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-net bg-net/10 ring-1 ring-net/40'
                        : 'border-rule bg-paper hover:border-net/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-ink">{NETWORK_NAMES[id]}</span>
                      {q && (
                        <span className="font-mono text-[11px] text-graphite">~{q.estimatedSeconds}s</span>
                      )}
                    </div>
                    {q && (
                      <div className="mt-1 font-mono text-xs font-semibold text-net">
                        ≈ {q.estimatedRealShares.toFixed(4)} {ticker}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Destination Wallet */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-graphite mb-2">
              {RECIPIENT_LABELS[networkId]}
            </label>
            <input
              type="text"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder={activeSpec.addressPlaceholder}
              className="w-full rounded-xl border border-rule bg-paper px-4 py-3 font-mono text-xs text-ink outline-none focus:border-net"
            />
            {checkingRecipient && (
              <p className="mt-1.5 text-[11px] text-graphite">Checking wallet…</p>
            )}
            {recipientCheck && !checkingRecipient && (
              <p className={`mt-1.5 text-[11px] ${recipientCheck.valid ? 'text-net' : 'text-gross'}`}>
                {recipientCheck.valid ? `✓ ${recipientCheck.note}` : `✗ ${recipientCheck.error}`}
              </p>
            )}
          </div>

          {/* 4. Pay Asset + Amount + Share Floor */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-graphite mb-2">
                Pay on Stellar
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['USDC', 'XLM'] as const).map((asset) => (
                  <button
                    key={asset}
                    type="button"
                    onClick={() => {
                      setPayAsset(asset);
                      setAmountStr(asset === 'XLM' ? '400' : '100');
                    }}
                    className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                      payAsset === asset
                        ? 'border-net bg-net/15 text-net'
                        : 'border-rule bg-paper text-ink'
                    }`}
                  >
                    {asset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-graphite mb-2">
                Amount ({payAsset})
              </label>
              <input
                type="number"
                min="1"
                step="any"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="num w-full rounded-xl border border-rule bg-paper px-3 py-2.5 font-mono text-sm text-ink outline-none focus:border-net"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-graphite mb-2">
                Min {ticker} Shares
              </label>
              <input
                type="number"
                min="0.0001"
                step="0.0001"
                value={minSharesStr}
                onChange={(e) => setMinSharesStr(e.target.value)}
                className="num w-full rounded-xl border border-rule bg-paper px-3 py-2.5 font-mono text-sm text-ink outline-none focus:border-net"
              />
            </div>
          </div>

          {wallet && balances.allAssets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-graphite">
              <span>Wallet coins:</span>
              {balances.allAssets
                .filter((a) => a.balance > 0)
                .map((a) => (
                  <span
                    key={`${a.code}:${a.issuer ?? 'native'}`}
                    className="rounded-md bg-paper-2 px-2 py-0.5 font-mono text-ink"
                  >
                    {a.balance.toFixed(2)} {cleanAssetCode(a.code)}
                  </span>
                ))}
            </div>
          )}

          {txError && (
            <div className="flex items-start gap-2 rounded-xl border border-gross/30 bg-gross/10 p-3 text-xs text-gross">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{txError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={txBusy || !wallet || (recipientCheck !== null && !recipientCheck.valid)}
            onClick={handleExecute}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-5 py-3.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {txBusy ? (
              <span>{txStep || 'Signing on Stellar…'}</span>
            ) : (
              <>
                <span>
                  Burn {amountStr} {payAsset} → Receive {ticker} on {NETWORK_NAMES[networkId]}
                </span>
                <ArrowRight className="size-4" />
              </>
            )}
          </button>
        </section>

        {/* Right: Crisp Live Quote + Compact Stellar Coming Soon Link */}
        <aside className="lg:col-span-5 space-y-4">
          <div className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Live Quote</h2>
              <span className="font-mono text-xs text-graphite">
                {quoteLoading ? 'Updating…' : quoteData ? `$${quoteData.stockPriceUsd.toFixed(2)} / share` : ''}
              </span>
            </div>

            {activeQuote && (
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-graphite">Spend</dt>
                  <dd className="num font-mono text-ink">${activeQuote.usdcEquivalent.toFixed(2)} USDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-graphite">Circle Forward Fee</dt>
                  <dd className="num font-mono text-ink">${activeQuote.forwardFeeUsd.toFixed(4)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-graphite">Protocol Fee</dt>
                  <dd className="num font-mono text-ink">${activeQuote.wrapperFeeUsd.toFixed(4)}</dd>
                </div>
                <div className="flex justify-between border-t border-rule pt-2 font-semibold text-net">
                  <dt>Est. {ticker} Shares</dt>
                  <dd className="num font-mono">{activeQuote.estimatedRealShares.toFixed(4)}</dd>
                </div>
                {quoteData?.liveSolanaMarket && networkId === 'solana' && (
                  <div className="flex justify-between">
                    <dt className="text-graphite">Solana Liquidity (Jupiter)</dt>
                    <dd className="num font-mono text-ink">
                      ${Math.round(quoteData.liveSolanaMarket.liquidityUsd).toLocaleString()}
                    </dd>
                  </div>
                )}
                {quoteData?.liveLifiBscMarket && networkId === 'bsc' && (
                  <div className="flex justify-between">
                    <dt className="text-graphite">Base → BSC Route (LI.FI)</dt>
                    <dd className="num font-mono text-ink">
                      {quoteData.liveLifiBscMarket.tool} · ~{quoteData.liveLifiBscMarket.executionDurationSec}s
                    </dd>
                  </div>
                )}
                <div className="flex justify-between">
                  <dt className="text-graphite">Custody</dt>
                  <dd className="font-mono text-net">Non-custodial (0 held)</dd>
                </div>
              </dl>
            )}

            {!isMainnetMode() && (
              <p className="rounded-lg bg-paper-2 px-3 py-2 text-[11px] text-graphite">
                Live Mainnet prices · Testnet burn preview until Mainnet flip.
              </p>
            )}
          </div>

          {legStatus && (
            <div className="rounded-[var(--radius-card)] border border-net/40 bg-paper-3 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-net">Receipt</span>
                <a
                  href={legStatus.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-net hover:underline"
                >
                  Explorer <ExternalLink className="size-3" />
                </a>
              </div>
              <div className="space-y-1.5">
                {legStatus.steps.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 text-xs text-ink">
                    <CheckCircle2
                      className={`size-4 shrink-0 ${
                        s.status === 'done' ? 'text-net' : s.status === 'simulated' ? 'text-session' : 'text-graphite'
                      }`}
                    />
                    <span>{s.label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Separate Minimal Coming Soon on Stellar Strip */}
          <Link
            href="/app/stellar-coming-soon"
            className="flex items-center justify-between rounded-[var(--radius-card)] border border-rule bg-paper-3 px-5 py-4 transition hover:border-net"
          >
            <div>
              <div className="text-sm font-semibold text-ink">Native Stocks on Stellar</div>
              <div className="text-xs text-graphite">Pegged &amp; native Stellar RWAs</div>
            </div>
            <span className="rounded-full bg-session/20 px-2.5 py-1 text-[11px] font-semibold text-ink">
              Coming Soon
            </span>
          </Link>
        </aside>
      </div>
    </div>
  );
}
