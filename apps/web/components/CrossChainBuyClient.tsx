'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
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

const CROSS_CHAIN_DESTINATIONS: DestinationNetworkId[] = ['solana', 'bsc', 'base', 'xlayer'];

const RECIPIENT_LABELS: Record<Exclude<DestinationNetworkId, 'stellar'>, string> = {
  solana: 'Paste your Solana wallet address (Base58)',
  bsc: 'Paste your Binance / BNB Chain wallet address (0x…)',
  base: 'Paste your Base wallet address (0x…)',
  xlayer: 'Paste your X Layer / OKX wallet address (0x…)',
};

interface QuoteApiResponse {
  ok: boolean;
  mode: 'testnet' | 'mainnet';
  honestyNotice?: string;
  priceSource?: string;
  xlmPriceSource?: string;
  ticker: string;
  payAsset: 'XLM' | 'USDC';
  payAmount: number;
  xlmPriceUsd: number;
  stockPriceUsd: number;
  liveSolanaMarket?: {
    usdPrice: number;
    liquidityUsd: number;
    holderCount: number;
    mint: string;
    symbol: string;
    name: string;
    isVerified: boolean;
    priceImpactPct: number | null;
  };
  liveLifiBscMarket?: {
    tool: string;
    symbol: string;
    tokenAddress: string;
    outShares: number;
    executionDurationSec: number;
    toAmountUsd: number | null;
  } | null;
  quotes: CrossChainQuoteBreakdown[];
  error?: string;
}

interface RecipientCheck {
  valid: boolean;
  recipientState?: string;
  note?: string;
  error?: string;
}

interface LegStatus {
  txHash: string;
  explorerUrl: string;
  destination: DestinationNetworkId;
  ticker: string;
  payAsset: string;
  steps: Array<{ id: string; label: string; status: string }>;
  note: string;
}

export function CrossChainBuyClient() {
  const [wallet, setWallet] = useState<ActiveStellarWallet | null>(null);
  const [balances, setBalances] = useState<{
    xlm: number;
    usdc: number;
    stocks: Record<string, number>;
    allAssets: StellarAssetHolding[];
  }>({ xlm: 0, usdc: 0, stocks: {}, allAssets: [] });
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletMsg, setWalletMsg] = useState<string | null>(null);

  const [ticker, setTicker] = useState<FlagshipStockTicker>('NVDA');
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
    setBalances(b);
  }, []);

  useEffect(() => {
    const saved = loadInstantTestnetWallet();
    if (saved) {
      setWallet(saved);
      void refreshBalances(saved.publicKey);
    }
  }, [refreshBalances]);

  // Clear recipient check when network changes so user explicitly pastes the matching chain wallet
  useEffect(() => {
    setRecipientCheck(null);
  }, [networkId]);

  // Live recipient validation via /api/recipient (Xebra-style ATA & EVM check before signing)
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
          if (active) {
            setMinSharesStr(active.recommendedMinShares.toFixed(4));
          }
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
      const w = await createAndFundInstantTestnetWallet((msg) => setWalletMsg(msg));
      setWallet(w);
      await refreshBalances(w.publicKey);
      setWalletMsg('Instant Testnet Wallet funded & ready (10,000 XLM + trustlines active).');
    } catch (e) {
      setTxError(e instanceof Error ? e.message : 'Failed to create instant Testnet wallet.');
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
      setWalletMsg('Connected Freighter browser wallet.');
    } catch (e) {
      setTxError(e instanceof Error ? e.message : 'Freighter connection failed.');
    } finally {
      setWalletBusy(false);
    }
  }

  async function submitSorobanOperation(
    op: xdr.Operation,
    activeWallet: ActiveStellarWallet
  ): Promise<string> {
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
      throw new Error(explainSorobanError(`Transaction ${sent.hash} status: ${polled.status}`));
    }
    return sent.hash;
  }

  async function handleExecute() {
    setTxError(null);
    setLegStatus(null);
    if (!wallet) {
      setTxError('Connect Freighter or click "Use Instant Testnet Wallet" first.');
      return;
    }
    if (!recipient.trim()) {
      setTxError(`Please ${RECIPIENT_LABELS[networkId].toLowerCase()}.`);
      return;
    }
    if (recipientCheck && !recipientCheck.valid) {
      setTxError(recipientCheck.error || 'Destination wallet address is invalid for the selected network.');
      return;
    }
    const payNum = Number(amountStr);
    const minSharesNum = Number(minSharesStr);
    if (!Number.isFinite(payNum) || payNum <= 0) {
      setTxError('Enter a positive payment amount.');
      return;
    }
    if (!Number.isFinite(minSharesNum) || minSharesNum <= 0) {
      setTxError('Minimum real shares (min_shares) must be > 0.');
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
        // On Testnet ParallaxRouter quotes at 0.25 pUSDC/XLM; Mainnet uses live Stellar SDEX pathPaymentStrictSend
        const routerExpected = BigInt(Math.floor(payNum * 0.25 * 1e7));
        const minOut = (routerExpected * 90n) / 100n;
        setTxStep(`Step 1/2: Converting ${payNum} XLM -> USDC on Stellar before burn…`);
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

      const forwardFeeStroops = BigInt(Math.round((activeQuote?.forwardFeeUsd ?? activeSpec.estimatedForwardFeeUsd) * 1e7));
      const maxWrapperFeeStroops = BigInt(
        Math.max(5_000_000, Math.round(((activeQuote?.totalFeeUsd ?? 0.5) + 0.5) * 1e7))
      );

      const reqScVal = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('amount'),
          val: nativeToScVal(usdcStroopsToSpend, { type: 'i128' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('approval_expiration_ledger'),
          val: nativeToScVal(latestLedger + 30, { type: 'u32' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('deadline'),
          val: nativeToScVal(deadline, { type: 'u64' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('destination_domain'),
          val: nativeToScVal(activeSpec.cctpDomain, { type: 'u32' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('max_fee'),
          val: nativeToScVal(forwardFeeStroops, { type: 'i128' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('max_wrapper_fee'),
          val: nativeToScVal(maxWrapperFeeStroops, { type: 'i128' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('min_finality_threshold'),
          val: nativeToScVal(1000, { type: 'u32' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('min_shares_wad'),
          val: nativeToScVal(minSharesWad, { type: 'i128' }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('mint_recipient'),
          val: xdr.ScVal.scvBytes(Buffer.from(recipientBytes)),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('route_mode'),
          val: xdr.ScVal.scvU32(activeSpec.routeModeEnum),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('ticker'),
          val: xdr.ScVal.scvSymbol(ticker),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol('user'),
          val: new Address(wallet.publicKey).toScVal(),
        }),
      ]);

      setTxStep(
        `Burning ${(Number(usdcStroopsToSpend) / 1e7).toFixed(2)} USDC on Stellar -> ${activeSpec.shortLabel} (${ticker})…`
      );
      const burnHash = await submitSorobanOperation(
        new Contract(cctpEntryId).call('buy_stock_cross_chain', reqScVal),
        wallet
      );

      setTxStep('Verifying burn & cross-chain status…');
      const statusRes = await fetch(`/api/cctp/status?txHash=${burnHash}`);
      const statusJson = (await statusRes.json()) as {
        explorerUrl?: string;
        steps?: Array<{ id: string; label: string; status: string }>;
        iris?: { note?: string };
      };

      setLegStatus({
        txHash: burnHash,
        explorerUrl: statusJson.explorerUrl || `https://stellar.expert/explorer/testnet/tx/${burnHash}`,
        destination: networkId,
        ticker,
        payAsset,
        steps: statusJson.steps ?? [],
        note: statusJson.iris?.note || 'Stellar burn confirmed on-chain with 0 principal custody.',
      });

      await refreshBalances(wallet.publicKey);
    } catch (e) {
      setTxError(explainSorobanError(e instanceof Error ? e.message : String(e)));
    } finally {
      setTxBusy(false);
      setTxStep(null);
    }
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-net/30 bg-net/10 px-3 py-1 text-xs font-semibold text-net">
            <Globe className="size-3.5" /> Non-Custodial Xebra-Style Cross-Chain Stock Rail
          </span>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            Burn on Stellar. Receive Real Stocks on Any Supported Chain.
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Connect your Stellar wallet (<strong>USDC</strong>, <strong>XLM</strong>, or any Stellar asset via SDEX),
            pick your stock and destination network (<strong>Solana</strong>, <strong>Binance / BNB Chain</strong>,{' '}
            <strong>Base</strong>, or <strong>X Layer</strong>), paste your wallet for that chain, and burn with
            guaranteed <code className="font-mono">min_shares</code> enforcement. Zero custody.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/stellar-coming-soon"
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-ink hover:border-amber-500/60"
          >
            <Clock className="size-3.5 text-amber-600" /> Native Stocks on Stellar: Coming Soon
          </Link>
          <Link
            href="/app/claim"
            className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-card px-4 py-2 text-xs font-semibold text-ink hover:border-net"
          >
            <ShieldCheck className="size-4 text-net" /> /app/claim Recovery
          </Link>
        </div>
      </div>

      {/* Honesty Notice Banner */}
      {quoteData?.honestyNotice && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-ink">
          <strong>Live Pricing &amp; Execution Status:</strong> {quoteData.honestyNotice}
        </div>
      )}

      {/* Wallet Bar — Auto-detects all Stellar coins in user's wallet */}
      <section className="rounded-2xl border border-hairline bg-card p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
              <Wallet className="size-4 text-net" />
              Source Stellar Wallet ({isMainnetMode() ? 'Mainnet' : 'Testnet'})
            </div>
            {wallet ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm font-semibold text-ink">
                  {wallet.publicKey.slice(0, 8)}…{wallet.publicKey.slice(-6)}
                </span>
                <span className="rounded-full bg-net/15 px-2.5 py-0.5 text-xs font-medium text-net">
                  {wallet.mode === 'instant-testnet' ? 'Instant Testnet Wallet' : 'Freighter'}
                </span>
              </div>
            ) : (
              <p className="text-sm text-muted">
                Connect Freighter—or click <strong>Instant Testnet Wallet</strong> to test immediately without an extension.
              </p>
            )}
            {walletMsg && <p className="text-xs text-net">{walletMsg}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isMainnetMode() && (
              <button
                type="button"
                disabled={walletBusy}
                onClick={handleInstantWallet}
                className="inline-flex items-center gap-1.5 rounded-xl bg-net px-4 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                <Sparkles className="size-3.5" />
                {walletBusy
                  ? 'Setting up…'
                  : wallet?.mode === 'instant-testnet'
                    ? 'Top-Up / Refresh'
                    : 'Use Instant Testnet Wallet (No Freighter)'}
              </button>
            )}
            <button
              type="button"
              disabled={walletBusy}
              onClick={handleFreighter}
              className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink hover:border-net disabled:opacity-50"
            >
              Connect Freighter
            </button>
            {wallet && (
              <button
                type="button"
                onClick={() => refreshBalances(wallet.publicKey)}
                className="inline-flex items-center gap-1 rounded-xl border border-hairline bg-canvas px-3 py-2.5 text-xs text-muted hover:text-ink"
                title="Refresh Stellar balances"
              >
                <RefreshCw className="size-3.5" />
              </button>
            )}
            {wallet?.mode === 'instant-testnet' && (
              <button
                type="button"
                onClick={() => {
                  clearInstantTestnetWallet();
                  setWallet(null);
                  setBalances({ xlm: 0, usdc: 0, stocks: {}, allAssets: [] });
                  setWalletMsg(null);
                }}
                className="rounded-xl px-2.5 py-2 text-xs text-muted hover:text-red-500"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Detected Stellar Coins Strip */}
        {wallet && balances.allAssets.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
            <span className="text-[11px] font-medium text-muted">Detected Stellar Coins:</span>
            {balances.allAssets
              .filter((a) => a.balance > 0)
              .map((a) => (
                <span
                  key={`${a.code}:${a.issuer ?? 'native'}`}
                  className="rounded-full border border-hairline bg-canvas px-2.5 py-0.5 font-mono text-[11px] text-ink"
                >
                  {a.balance.toFixed(2)} {a.code}
                </span>
              ))}
          </div>
        )}
      </section>

      {/* Main Grid: Pure Non-Custodial Cross-Chain Form + Live Quote */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-2xl border border-hairline bg-card p-6 shadow-sm space-y-5">
          {/* 1. Pick Stock */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">
              1. Pick Stock (9 Verified Liquid Mainnet Tickers)
            </label>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {FLAGSHIP_STOCK_TICKERS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTicker(t)}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                    ticker === t
                      ? 'border-net bg-net/10 text-net'
                      : 'border-hairline bg-canvas text-ink hover:border-net/50'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Select Destination Network (Strictly Cross-Chain — Stellar Native is separate Coming Soon) */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">
              2. Select Destination Network (Where You Want Your Stock)
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {CROSS_CHAIN_DESTINATIONS.map((id) => {
                const spec = DESTINATION_NETWORKS[id];
                const q = quoteData?.quotes.find((x) => x.networkId === id);
                const selected = networkId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setNetworkId(id as Exclude<DestinationNetworkId, 'stellar'>)}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      selected
                        ? 'border-net bg-net/10 ring-1 ring-net/40'
                        : 'border-hairline bg-canvas hover:border-net/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-ink">{spec.shortLabel}</span>
                      <span className="rounded-full bg-card px-2 py-0.5 font-mono text-[11px] text-muted">
                        ~{spec.estimatedSeconds}s
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-muted">{spec.hops}</div>
                    {q && (
                      <div className="mt-2 font-mono text-xs font-semibold text-net">
                        ≈ {q.estimatedRealShares.toFixed(4)} real {ticker} shares
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Paste Destination Wallet Address (Validated Live by /api/recipient) */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">
              3. {RECIPIENT_LABELS[networkId]}
            </label>
            <input
              type="text"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder={activeSpec.addressPlaceholder}
              className="w-full rounded-xl border border-hairline bg-canvas px-4 py-3 font-mono text-xs text-ink outline-none focus:border-net"
            />
            {checkingRecipient && (
              <p className="mt-1.5 text-[11px] text-muted">Validating destination wallet address…</p>
            )}
            {recipientCheck && !checkingRecipient && (
              <p
                className={`mt-1.5 text-[11px] ${
                  recipientCheck.valid ? 'text-net' : 'text-red-500 font-medium'
                }`}
              >
                {recipientCheck.valid ? `✓ ${recipientCheck.note}` : `✗ ${recipientCheck.error}`}
              </p>
            )}
          </div>

          {/* 4. Pay With Stellar Coin + Amount + Share Floor */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">
                4. Burn Asset on Stellar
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
                        ? 'border-net bg-net/10 text-net'
                        : 'border-hairline bg-canvas text-ink'
                    }`}
                  >
                    {asset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">
                Amount ({payAsset})
              </label>
              <input
                type="number"
                min="1"
                step="any"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="w-full rounded-xl border border-hairline bg-canvas px-3 py-2.5 font-mono text-sm text-ink outline-none focus:border-net"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">
                Min Real {ticker} Shares
              </label>
              <input
                type="number"
                min="0.0001"
                step="0.0001"
                value={minSharesStr}
                onChange={(e) => setMinSharesStr(e.target.value)}
                className="w-full rounded-xl border border-hairline bg-canvas px-3 py-2.5 font-mono text-sm text-ink outline-none focus:border-net"
              />
            </div>
          </div>

          {txError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{txError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={txBusy || !wallet || (recipientCheck !== null && !recipientCheck.valid)}
            onClick={handleExecute}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-5 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 disabled:opacity-50"
          >
            {txBusy ? (
              <span>{txStep || 'Signing & burning on Stellar…'}</span>
            ) : (
              <>
                <span>
                  Burn {amountStr} {payAsset} on Stellar → Receive {ticker} on {activeSpec.shortLabel}
                </span>
                <ArrowRight className="size-4" />
              </>
            )}
          </button>
        </section>

        {/* Right: Live Quote + Leg Status + Separate "Coming Soon on Stellar" Card */}
        <aside className="lg:col-span-5 space-y-5">
          <div className="rounded-2xl border border-hairline bg-card p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">
                Live Cross-Chain Quote ({activeSpec.shortLabel})
              </h2>
              {quoteLoading && <span className="text-xs text-muted">Updating…</span>}
            </div>
            {activeQuote && (
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-muted">Payment Equivalent</dt>
                  <dd className="font-mono text-ink">${activeQuote.usdcEquivalent.toFixed(2)} USDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Live Circle CCTP Forward Fee</dt>
                  <dd className="font-mono text-ink">${activeQuote.forwardFeeUsd.toFixed(4)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Parallax Protocol Fee (25 bps)</dt>
                  <dd className="font-mono text-ink">${activeQuote.wrapperFeeUsd.toFixed(4)}</dd>
                </div>
                <div className="flex justify-between border-t border-hairline pt-2 font-semibold">
                  <dt className="text-ink">Net USDC Burned (10-stroop exact)</dt>
                  <dd className="font-mono text-ink">${activeQuote.netUsdcBridged.toFixed(4)} USDC</dd>
                </div>
                <div className="flex justify-between font-semibold text-net">
                  <dt>Est. Real {ticker} Shares (@ ${activeQuote.referenceSharePriceUsd.toFixed(2)} live)</dt>
                  <dd className="font-mono">{activeQuote.estimatedRealShares.toFixed(4)} shares</dd>
                </div>
                {quoteData?.liveSolanaMarket && (
                  <div className="flex justify-between">
                    <dt className="text-muted">Live Jupiter Solana ({quoteData.liveSolanaMarket.symbol})</dt>
                    <dd className="font-mono text-ink">
                      ${Math.round(quoteData.liveSolanaMarket.liquidityUsd).toLocaleString()} liq
                    </dd>
                  </div>
                )}
                {quoteData?.liveLifiBscMarket && (
                  <div className="flex justify-between">
                    <dt className="text-muted">Live LI.FI Base→BSC ({quoteData.liveLifiBscMarket.symbol})</dt>
                    <dd className="font-mono text-net">
                      {quoteData.liveLifiBscMarket.outShares.toFixed(4)} via {quoteData.liveLifiBscMarket.tool} (~
                      {quoteData.liveLifiBscMarket.executionDurationSec}s)
                    </dd>
                  </div>
                )}
                <div className="flex justify-between">
                  <dt className="text-muted">Contract Principal Custody</dt>
                  <dd className="font-mono text-net">0.00 USDC (Non-Custodial)</dd>
                </div>
              </dl>
            )}
            <p className="rounded-xl bg-canvas p-3 text-[11px] text-muted">{activeSpec.statusNote}</p>
          </div>

          {legStatus && (
            <div className="rounded-2xl border border-net/40 bg-net/5 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-net">
                  Stellar Burn Receipt
                </span>
                <a
                  href={legStatus.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-net hover:underline"
                >
                  StellarExpert <ExternalLink className="size-3" />
                </a>
              </div>
              <div className="font-mono text-[11px] break-all text-ink">tx: {legStatus.txHash}</div>
              <div className="space-y-2">
                {legStatus.steps.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 text-xs text-ink">
                    <CheckCircle2
                      className={`size-4 shrink-0 ${
                        s.status === 'done'
                          ? 'text-net'
                          : s.status === 'simulated'
                            ? 'text-amber-500'
                            : 'text-muted'
                      }`}
                    />
                    <span>
                      {s.label}{' '}
                      <span className="font-mono text-[10px] uppercase text-muted">({s.status})</span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-muted">{legStatus.note}</p>
            </div>
          )}

          {/* SEPARATE "COMING SOON ON STELLAR" CARD */}
          <div className="rounded-2xl border border-amber-500/30 bg-card p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink">
                Native &amp; Pegged Stocks on Stellar
              </span>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700">
                Coming Soon on Stellar
              </span>
            </div>
            <p className="text-xs text-muted">
              Kept strictly separate from our non-custodial cross-chain rail: holding pegged or issuer-native
              tokenized stocks directly inside your Stellar wallet is on our Phase-3 roadmap once regulated
              compliance-preserving Stellar RWA liquidity matures.
            </p>
            <Link
              href="/app/stellar-coming-soon"
              className="inline-flex items-center gap-1 text-xs font-semibold text-net hover:underline"
            >
              View Stellar Native Roadmap <ArrowRight className="size-3" />
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
