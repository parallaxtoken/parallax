'use client';

import { useEffect, useState } from 'react';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { useAccount, useDisconnect, useSendTransaction, useSwitchChain } from 'wagmi';
import { base } from 'wagmi/chains';
import type { Address, Hex } from 'viem';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Wallet,
} from 'lucide-react';
import {
  BASE_VERIFIED_STOCKS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { StrKey } from '@stellar/stellar-sdk';
import { connectSolanaWalletAddress } from '@/lib/solanaSwap';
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

export function ReverseStockSellClient({
  ticker,
  compact = false,
}: {
  ticker: FlagshipStockTicker;
  compact?: boolean;
}) {
  // Optional convenience: if Stellar wallet is already connected in header, pre-fill recipient
  const { wallet: headerStellarWallet } = useStellarWallet();

  // RainbowKit + Wagmi EVM wallet hooks (supports MetaMask, Coinbase Smart Wallet, Rabby, Phantom EVM, etc.)
  const { openConnectModal } = useConnectModal();
  const { address: evmAddress, chainId: evmChainId, isConnected: evmConnected } = useAccount();
  const { disconnect: disconnectEvm } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();

  const [sourceChain, setSourceChain] = useState<'base' | 'solana'>('base');
  const [solanaAddress, setSolanaAddress] = useState<string | null>(null);
  const [connectingSolana, setConnectingSolana] = useState(false);
  const [walletConnectError, setWalletConnectError] = useState<string | null>(null);

  const [stellarRecipient, setStellarRecipient] = useState('');
  const [receiveAsset, setReceiveAsset] = useState<'USDC' | 'XLM'>('USDC');
  const [shares, setShares] = useState('0.05');
  const [minReceiveStr, setMinReceiveStr] = useState('');
  const [minEdited, setMinEdited] = useState(false);

  const [quote, setQuote] = useState<ReverseQuoteResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [executing, setExecuting] = useState(false);
  const [execStatus, setExecStatus] = useState<string | null>(null);
  const [burnTxHash, setBurnTxHash] = useState<string | null>(null);

  useEffect(() => {
    if (headerStellarWallet?.publicKey && !stellarRecipient) {
      setStellarRecipient(headerStellarWallet.publicKey);
    }
  }, [headerStellarWallet?.publicKey, stellarRecipient]);

  const trimmedRecipient = stellarRecipient.trim();
  const recipientValid =
    trimmedRecipient.length === 0 ? null : StrKey.isValidEd25519PublicKey(trimmedRecipient);

  const validShares = Number(shares);
  const stockLabel = sourceChain === 'base' ? BASE_VERIFIED_STOCKS[ticker].symbol : `${ticker}x`;
  const activeSourceAddress = sourceChain === 'base' ? (evmConnected ? evmAddress ?? null : null) : solanaAddress;

  const estimatedReceive = quote
    ? receiveAsset === 'USDC'
      ? quote.netUsdcOnStellar
      : quote.estimatedXlmOut
    : null;
  const recommendedMin = quote
    ? receiveAsset === 'USDC'
      ? quote.netUsdcOnStellar * 0.98
      : quote.recommendedMinXlmOut
    : null;

  useEffect(() => {
    if (!minEdited && recommendedMin !== null && Number.isFinite(recommendedMin)) {
      setMinReceiveStr(recommendedMin.toFixed(receiveAsset === 'USDC' ? 4 : 2));
    }
  }, [recommendedMin, receiveAsset, minEdited]);

  async function refreshQuote() {
    if (!Number.isFinite(validShares) || validShares <= 0) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        ticker,
        shares: String(validShares),
        sourceChain,
      });
      if (trimmedRecipient) qs.set('stellarRecipient', trimmedRecipient);
      const res = await fetch(`/api/cctp/reverse-quote?${qs.toString()}`, { cache: 'no-store' });
      const data = (await res.json()) as ReverseQuoteResponse;
      if (!data.ok) {
        setError(data.error || 'Quote unavailable.');
      } else {
        setQuote(data);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to fetch quote.');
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
  }, [ticker, shares, sourceChain, trimmedRecipient]);

  async function handleConnectSourceWallet() {
    setWalletConnectError(null);
    setError(null);
    if (sourceChain === 'base') {
      if (openConnectModal) {
        openConnectModal();
        return;
      }
      setWalletConnectError(
        'Wallet modal unavailable. Make sure MetaMask, Coinbase Wallet, or Rabby is installed.'
      );
      return;
    }

    setConnectingSolana(true);
    try {
      const pub = await connectSolanaWalletAddress();
      setSolanaAddress(pub);
    } catch (e) {
      setWalletConnectError(
        e instanceof Error
          ? e.message
          : 'No Solana wallet detected. Install Phantom or Solflare to connect.'
      );
    } finally {
      setConnectingSolana(false);
    }
  }

  function handleDisconnectSourceWallet() {
    setWalletConnectError(null);
    if (sourceChain === 'base') disconnectEvm();
    else setSolanaAddress(null);
  }

  async function executeBaseSell() {
    setError(null);
    setExecStatus(null);
    setBurnTxHash(null);

    if (!recipientValid) {
      setError('Enter a valid Stellar recipient wallet address (starts with G…).');
      return;
    }

    if (!evmConnected || !evmAddress) {
      if (openConnectModal) openConnectModal();
      else setError('Connect your Base wallet first.');
      return;
    }

    setExecuting(true);
    try {
      if (evmChainId !== base.id) {
        setExecStatus('Switching wallet network to Base Mainnet (8453)…');
        await switchChainAsync({ chainId: base.id });
      }

      setExecStatus(`Building Base ${stockLabel} → Stellar ${receiveAsset} bundle…`);
      const buildRes = await fetch('/api/cctp/reverse-build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          shares: validShares,
          senderEvmAddress: evmAddress,
          stellarRecipient: trimmedRecipient,
        }),
      });
      const built = (await buildRes.json()) as {
        ok: boolean;
        error?: string;
        transactions?: Array<{ step: number; label: string; to: Address; data: Hex }>;
      };
      if (!built.ok || !built.transactions?.length) {
        throw new Error(built.error || 'Could not build sell transactions.');
      }

      let lastHash = '';
      for (const tx of built.transactions) {
        setExecStatus(`Sign Step ${tx.step}/${built.transactions.length}: ${tx.label}`);
        const hash = await sendTransactionAsync({
          chainId: base.id,
          to: tx.to,
          data: tx.data,
        });
        lastHash = hash;
      }

      setBurnTxHash(lastHash);
      setExecStatus(
        receiveAsset === 'XLM'
          ? `Burn submitted! Circle CCTP V2 delivers USDC to ${trimmedRecipient.slice(0, 6)}… for SDEX → XLM conversion.`
          : `Burn submitted! Circle CCTP V2 delivers native USDC directly to ${trimmedRecipient.slice(0, 6)}….`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sell failed or was cancelled.');
    } finally {
      setExecuting(false);
    }
  }

  return (
    <div className={compact ? 'mt-4 space-y-4' : 'space-y-4'}>
      {/* Source Wallet Bar (RainbowKit Base Wallet Modal / Phantom Solana) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {activeSourceAddress ? (
            <>
              <span className="flex-1 truncate rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-[11px] text-ink">
                {sourceChain === 'base' ? 'Base' : 'Solana'} · {activeSourceAddress.slice(0, 6)}…
                {activeSourceAddress.slice(-4)}
              </span>
              <button
                type="button"
                onClick={handleDisconnectSourceWallet}
                className="text-[11px] text-graphite hover:text-gross"
              >
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={connectingSolana}
              onClick={() => void handleConnectSourceWallet()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rule bg-paper px-3 py-2.5 text-xs font-semibold text-ink hover:border-net disabled:opacity-50"
            >
              {connectingSolana ? <Loader2 className="size-3.5 animate-spin" /> : <Wallet className="size-3.5" />}
              <span>{sourceChain === 'base' ? 'Connect Base Wallet' : 'Connect Solana Wallet'}</span>
            </button>
          )}
        </div>
        {walletConnectError && (
          <div className="rounded-xl border border-gross/30 bg-gross/10 p-2.5 text-[11px] text-gross">
            {walletConnectError}
          </div>
        )}
      </div>

      {/* Source Network — Base / Solana */}
      <div>
        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
          Source Network
        </label>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'base' as const, name: 'Base', sym: BASE_VERIFIED_STOCKS[ticker].symbol, eta: '~90s' },
              { id: 'solana' as const, name: 'Solana', sym: `${ticker}x`, eta: '~110s' },
            ] as const
          ).map((net) => {
            const selected = sourceChain === net.id;
            return (
              <button
                key={net.id}
                type="button"
                onClick={() => {
                  setWalletConnectError(null);
                  setMinEdited(false);
                  setSourceChain(net.id);
                }}
                className={`rounded-xl border p-2.5 text-left transition ${
                  selected
                    ? 'border-net bg-net/10 ring-1 ring-net/40'
                    : 'border-rule bg-paper hover:border-net/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-ink">{net.name}</span>
                  <span className="font-mono text-[10px] text-graphite">{net.eta}</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] font-semibold text-net">
                  {net.sym}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Recipient Stellar Wallet Address */}
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="block text-xs font-semibold uppercase tracking-wider text-graphite">
            Recipient Wallet Address (Stellar G…)
          </label>
          {headerStellarWallet?.publicKey && trimmedRecipient !== headerStellarWallet.publicKey && (
            <button
              type="button"
              onClick={() => setStellarRecipient(headerStellarWallet.publicKey)}
              className="text-[11px] font-semibold text-net hover:underline"
            >
              Use connected
            </button>
          )}
        </div>
        <input
          type="text"
          value={stellarRecipient}
          onChange={(e) => setStellarRecipient(e.target.value)}
          placeholder="G... (Stellar address to receive USDC or XLM)"
          className="w-full rounded-xl border border-rule bg-paper px-3 py-2.5 font-mono text-xs text-ink outline-none focus:border-net"
        />
        {recipientValid !== null && (
          <p className={`mt-1 text-[11px] ${recipientValid ? 'text-net' : 'text-gross'}`}>
            {recipientValid
              ? `✓ Valid Stellar address (${trimmedRecipient.slice(0, 6)}…${trimmedRecipient.slice(-4)})`
              : '✗ Invalid Stellar address — expected a G… public key (56 chars)'}
          </p>
        )}
      </div>

      {/* Receive Asset (USDC | XLM) + Sell Amount */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-graphite">
            Receive on Stellar
          </label>
          <div className="grid grid-cols-2 gap-1">
            {(['USDC', 'XLM'] as const).map((asset) => (
              <button
                key={asset}
                type="button"
                onClick={() => {
                  setMinEdited(false);
                  setReceiveAsset(asset);
                }}
                className={`rounded-xl border py-2 text-xs font-semibold transition ${
                  receiveAsset === asset
                    ? 'border-net bg-net/15 text-net'
                    : 'border-rule bg-paper text-ink hover:border-net/50'
                }`}
              >
                {asset}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-graphite">
            Amount ({stockLabel})
          </label>
          <input
            type="number"
            min="0.001"
            step="any"
            value={shares}
            onChange={(e) => {
              setMinEdited(false);
              setShares(e.target.value);
            }}
            className="num w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
          />
        </div>
      </div>

      {receiveAsset === 'XLM' && quote && (
        <p className="text-[11px] text-graphite">
          1 XLM ≈ <span className="num font-mono text-ink">${quote.xlmPriceUsd.toFixed(4)}</span> · Bridges
          USDC via Circle CCTP V2 and converts to native XLM on Stellar SDEX.
        </p>
      )}

      {/* Min Receive Slippage Floor */}
      <div>
        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-graphite">
          Min {receiveAsset} Received
        </label>
        <input
          type="number"
          min="0.0001"
          step="any"
          value={minReceiveStr}
          onChange={(e) => {
            setMinEdited(true);
            setMinReceiveStr(e.target.value);
          }}
          className="num w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
        />
      </div>

      {/* Live Quote Summary */}
      <div className="rounded-xl border border-rule bg-paper p-3 space-y-1.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-graphite">You sell</span>
          <span className="num font-mono font-medium text-ink">
            {validShares > 0 ? `${validShares} ${stockLabel}` : '–'}
            {quote ? ` (≈ $${quote.usdcOutGross.toFixed(2)})` : ''}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-graphite">Fees (Circle CCTP V2)</span>
          <span className="num font-mono text-ink">
            {quote ? `$${quote.cctpBridgeFeeUsd.toFixed(2)}` : '–'}
          </span>
        </div>
        <div className="flex items-center justify-between border-t border-rule pt-1.5 font-semibold text-net">
          <span className="inline-flex items-center gap-1.5">
            Est. {receiveAsset} Received
            {loading && <Loader2 className="size-3 animate-spin text-graphite" />}
          </span>
          <span className="num font-mono">
            {estimatedReceive !== null
              ? `${estimatedReceive.toFixed(receiveAsset === 'USDC' ? 4 : 2)} ${receiveAsset}`
              : '–'}
          </span>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-gross/30 bg-gross/10 p-3 text-xs text-gross">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {execStatus && (
        <div className="rounded-xl border border-net/40 bg-net/10 p-3 text-xs text-ink space-y-1">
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
          disabled={executing || !recipientValid || !Number.isFinite(validShares) || validShares <= 0}
          onClick={() => void executeBaseSell()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {executing ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              <span>Signing on Base…</span>
            </>
          ) : (
            <>
              <span>
                Sell {ticker} for {receiveAsset}
              </span>
              <ArrowRight className="size-4" />
            </>
          )}
        </button>
      ) : (
        <a
          href={`https://jup.ag/swap/${ticker}x-USDC`}
          target="_blank"
          rel="noreferrer"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90"
        >
          <span>Sell {stockLabel} on Jupiter</span>
          <ExternalLink className="size-4" />
        </a>
      )}
    </div>
  );
}
