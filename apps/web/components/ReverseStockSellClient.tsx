'use client';

import { useEffect, useMemo, useState } from 'react';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import {
  useAccount,
  useBalance,
  useDisconnect,
  usePublicClient,
  useReadContracts,
  useSendTransaction,
  useSwitchChain,
  useWalletClient,
} from 'wagmi';
import { base } from 'wagmi/chains';
import { erc20Abi, formatUnits, type Address, type Hex } from 'viem';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  SOLANA_USDC_MINT,
  SOLANA_VERIFIED_XSTOCKS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import Link from 'next/link';
import { StrKey, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { connectSolanaWalletAddress } from '@/lib/solanaSwap';
import { signStellarTransactionXdr, swapMainnetUsdcToXlmViaSdex } from '@/lib/stellarWallet';
import { useStellarWallet } from './StellarWalletProvider';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address;

function BaseLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 111 111" fill="none" aria-hidden="true">
      <circle cx="55.5" cy="55.5" r="55.5" fill="#0052FF" />
      <path
        d="M55.4 93.2C76.3 93.2 93.2 76.3 93.2 55.5C93.2 34.7 76.3 17.8 55.4 17.8C35.6 17.8 19.3 33.1 17.8 52.5H67.6V58.5H17.8C19.3 77.9 35.6 93.2 55.4 93.2Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

function SolanaLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#16130E" />
      <path d="M9.5 20.5L11.5 18.5H22.5L20.5 20.5H9.5Z" fill="#14F195" />
      <path d="M9.5 11.5L11.5 9.5H22.5L20.5 11.5H9.5Z" fill="#9945FF" />
      <path d="M22.5 16L20.5 14H9.5L11.5 16H22.5Z" fill="#00C2FF" />
    </svg>
  );
}

function UsdcLogo({ className = 'size-3.5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#2775CA" />
      <text x="12" y="16" textAnchor="middle" fill="#FFFFFF" fontSize="12" fontWeight="700" fontFamily="sans-serif">
        $
      </text>
    </svg>
  );
}

function XlmLogo({ className = 'size-3.5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#16130E" />
      <circle cx="12" cy="12" r="5" stroke="#F4EFE5" strokeWidth="1.8" />
      <path d="M5 15.5L19 8.5M5 12L19 5" stroke="#F4EFE5" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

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
  const { wallet: headerStellarWallet, connectFreighter } = useStellarWallet();

  // RainbowKit + Wagmi Base Mainnet wallet hooks
  const { openConnectModal } = useConnectModal();
  const { address: evmAddress, chainId: evmChainId, isConnected: evmConnected } = useAccount();
  const { disconnect: disconnectEvm } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { data: walletClient } = useWalletClient({ chainId: base.id });
  const basePublicClient = usePublicClient({ chainId: base.id });

  const [sourceChain, setSourceChain] = useState<'base' | 'solana'>('base');
  const [sellAssetMode, setSellAssetMode] = useState<'STOCK' | 'USDC'>('STOCK');
  const [solanaAddress, setSolanaAddress] = useState<string | null>(null);
  const [connectingSolana, setConnectingSolana] = useState(false);
  const [walletConnectError, setWalletConnectError] = useState<string | null>(null);

  const [stellarRecipient, setStellarRecipient] = useState('');
  const [receiveAsset, setReceiveAsset] = useState<'USDC' | 'XLM'>('USDC');
  const [shares, setShares] = useState('');
  const [exactMaxRaw, setExactMaxRaw] = useState<string | null>(null);
  const [userEditedAmount, setUserEditedAmount] = useState(false);
  const [minReceiveStr, setMinReceiveStr] = useState('');
  const [minEdited, setMinEdited] = useState(false);

  const [quote, setQuote] = useState<ReverseQuoteResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [executing, setExecuting] = useState(false);
  const [execStatus, setExecStatus] = useState<string | null>(null);
  const [burnTxHash, setBurnTxHash] = useState<string | null>(null);
  const [relayedUsdcAmt, setRelayedUsdcAmt] = useState<number | null>(null);
  const [stellarMintTxHash, setStellarMintTxHash] = useState<string | null>(null);
  const [needsManualClaim, setNeedsManualClaim] = useState(false);
  const [claimingStellar, setClaimingStellar] = useState(false);
  const [convertingXlm, setConvertingXlm] = useState(false);
  const [xlmSwapTxHash, setXlmSwapTxHash] = useState<string | null>(null);

  const { data: baseEthBalance, refetch: refetchEth } = useBalance({
    address: evmAddress,
    chainId: base.id,
    query: { enabled: Boolean(evmConnected && evmAddress) },
  });

  const baseReadContracts = useMemo(() => {
    if (!evmAddress) return [];
    return [
      ...FLAGSHIP_STOCK_TICKERS.map((t) => ({
        address: BASE_VERIFIED_STOCKS[t].address,
        abi: erc20Abi,
        functionName: 'balanceOf' as const,
        args: [evmAddress] as const,
        chainId: base.id,
      })),
      {
        address: BASE_USDC,
        abi: erc20Abi,
        functionName: 'balanceOf' as const,
        args: [evmAddress] as const,
        chainId: base.id,
      },
    ];
  }, [evmAddress]);

  const {
    data: baseBalancesData,
    isFetching: baseBalancesLoading,
    refetch: refetchBaseBalances,
  } = useReadContracts({
    contracts: baseReadContracts,
    query: { enabled: Boolean(evmConnected && evmAddress && baseReadContracts.length > 0) },
  });

  const baseStockBalances = useMemo(() => {
    const out: Record<
      FlagshipStockTicker,
      { raw: bigint; formatted: number; display: string; symbol: string }
    > = {} as Record<FlagshipStockTicker, { raw: bigint; formatted: number; display: string; symbol: string }>;

    FLAGSHIP_STOCK_TICKERS.forEach((t, idx) => {
      const spec = BASE_VERIFIED_STOCKS[t];
      const res = baseBalancesData?.[idx];
      const raw = res?.status === 'success' && typeof res.result === 'bigint' ? res.result : 0n;
      const str = formatUnits(raw, spec.decimals);
      const num = Number(str);
      out[t] = {
        raw,
        formatted: Number.isFinite(num) ? num : 0,
        display: str,
        symbol: spec.symbol,
      };
    });
    return out;
  }, [baseBalancesData]);

  const activeBaseStock = baseStockBalances[ticker];
  const baseUsdcBalance = useMemo(() => {
    const res = baseBalancesData?.[FLAGSHIP_STOCK_TICKERS.length];
    const raw = res?.status === 'success' && typeof res.result === 'bigint' ? res.result : 0n;
    const str = formatUnits(raw, 6);
    const num = Number(str);
    return { raw, formatted: Number.isFinite(num) ? num : 0, display: str, symbol: 'USDC' };
  }, [baseBalancesData]);

  const activeBaseAsset = sellAssetMode === 'USDC' ? baseUsdcBalance : activeBaseStock;
  const heldBaseStocks = useMemo(
    () => FLAGSHIP_STOCK_TICKERS.filter((t) => baseStockBalances[t]?.raw > 0n),
    [baseStockBalances]
  );

  useEffect(() => {
    if (sourceChain === 'base' && evmConnected && !userEditedAmount) {
      if (activeBaseAsset && activeBaseAsset.raw > 0n) {
        setShares(Number(activeBaseAsset.display).toString());
        setExactMaxRaw(activeBaseAsset.raw.toString());
      } else if (!shares) {
        setShares(sellAssetMode === 'USDC' ? '5' : '0.05');
        setExactMaxRaw(null);
      }
    } else if (!evmConnected && !userEditedAmount && !shares) {
      setShares(sellAssetMode === 'USDC' ? '5' : '0.05');
      setExactMaxRaw(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evmConnected, activeBaseAsset?.raw.toString(), sourceChain, ticker, sellAssetMode, userEditedAmount]);

  useEffect(() => {
    if (headerStellarWallet?.publicKey && !stellarRecipient) {
      setStellarRecipient(headerStellarWallet.publicKey);
    }
  }, [headerStellarWallet?.publicKey, stellarRecipient]);

  // Automatically poll server Stellar relayer after Base 1-click sell confirms (ZERO Stellar popups!)
  useEffect(() => {
    if (!burnTxHash || stellarMintTxHash || needsManualClaim) return;
    let cancelled = false;
    let attempts = 0;

    const pollAutoRelay = async () => {
      attempts += 1;
      try {
        const res = await fetch('/api/cctp/stellar-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ txHash: burnTxHash, sourceDomain: 6, autoRelay: true }),
        });
        const rawText = await res.text();
        let data: {
          ok?: boolean;
          relayed?: boolean;
          txHash?: string;
          amountUsdc?: number;
          alreadyMinted?: boolean;
          fallbackToWallet?: boolean;
          note?: string;
          error?: string;
        } = {};
        try {
          data = JSON.parse(rawText);
        } catch {
          // Non-JSON response (e.g. 504 gateway timeout) — retry or show manual claim button
          if (!cancelled) {
            if (attempts < 24) {
              setTimeout(() => void pollAutoRelay(), 6_000);
            } else {
              setNeedsManualClaim(true);
              setExecStatus('Auto-relay timed out — your funds are safe. Click below to finish claiming on Stellar.');
            }
          }
          return;
        }
        if (cancelled) return;

        if (data.ok && data.relayed && data.txHash) {
          setStellarMintTxHash(data.txHash);
          if (typeof data.amountUsdc === 'number') setRelayedUsdcAmt(data.amountUsdc);
          setExecStatus(
            receiveAsset === 'XLM'
              ? `USDC landed automatically in your Stellar wallet! Click below to convert ${data.amountUsdc?.toFixed(4) ?? ''} USDC → native XLM.`
              : data.note || 'Delivered native USDC directly into your Stellar wallet!'
          );
          return;
        }
        if (data.alreadyMinted) {
          setExecStatus('Native USDC has already been delivered to your Stellar wallet!');
          return;
        }
        if (res.status === 202 && attempts < 24) {
          setExecStatus(`Waiting for Circle Iris attestation (~20–45s)… auto-delivering to your Stellar wallet (${attempts}/24)`);
          setTimeout(() => void pollAutoRelay(), 5_000);
          return;
        }
        // Any fallbackToWallet, unexpected error, or 24-attempt timeout (e.g. Standard finality 15m):
        // ALWAYS surface the manual claim fallback so the user is never stranded!
        setNeedsManualClaim(true);
        setExecStatus(
          data.error ||
            'Circle attestation is taking longer than usual (Standard finality) or auto-relay paused — your funds are safe. Click below to finish claim or open /app/claim.'
        );
      } catch {
        if (!cancelled) {
          if (attempts < 24) {
            setTimeout(() => void pollAutoRelay(), 6_000);
          } else {
            setNeedsManualClaim(true);
            setExecStatus('Network interrupted during auto-relay — your funds are safe. Click below to finish claim on Stellar.');
          }
        }
      }
    };

    const startTimer = setTimeout(() => void pollAutoRelay(), 6_000);
    return () => {
      cancelled = true;
      clearTimeout(startTimer);
    };
  }, [burnTxHash, stellarMintTxHash, needsManualClaim, receiveAsset]);

  const trimmedRecipient = stellarRecipient.trim();
  const recipientValid =
    trimmedRecipient.length === 0
      ? null
      : StrKey.isValidEd25519PublicKey(trimmedRecipient) || StrKey.isValidMed25519PublicKey(trimmedRecipient);

  const validShares = Number(shares);
  const activeQueryTicker = sellAssetMode === 'USDC' ? 'USDC' : ticker;
  const stockLabel =
    sellAssetMode === 'USDC'
      ? 'USDC'
      : sourceChain === 'base'
        ? BASE_VERIFIED_STOCKS[ticker].symbol
        : `${ticker}x`;
  const activeSourceAddress = sourceChain === 'base' ? (evmConnected ? evmAddress ?? null : null) : solanaAddress;

  const insufficientBaseStock =
    sourceChain === 'base' &&
    evmConnected &&
    Number.isFinite(validShares) &&
    validShares > 0 &&
    !exactMaxRaw &&
    validShares > (activeBaseAsset?.formatted ?? 0) * 1.000001;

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
        ticker: activeQueryTicker,
        shares: String(validShares),
        sourceChain,
      });
      if (trimmedRecipient) qs.set('stellarRecipient', trimmedRecipient);
      const res = await fetch(`/api/cctp/reverse-quote?${qs.toString()}`, { cache: 'no-store' });
      const data = (await res.json()) as ReverseQuoteResponse;
      if (!data.ok) setError(data.error || 'Quote unavailable.');
      else setQuote(data);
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
  }, [activeQueryTicker, shares, sourceChain, trimmedRecipient]);

  function handleSetPercentage(pct: 0.5 | 1) {
    if (!activeBaseAsset || activeBaseAsset.raw <= 0n) return;
    setUserEditedAmount(true);
    setMinEdited(false);
    if (pct === 1) {
      setShares(Number(activeBaseAsset.display).toString());
      setExactMaxRaw(activeBaseAsset.raw.toString());
    } else {
      const halfRaw = activeBaseAsset.raw / 2n;
      const decimals = sellAssetMode === 'USDC' ? 6 : BASE_VERIFIED_STOCKS[ticker].decimals;
      setShares(Number(formatUnits(halfRaw, decimals)).toString());
      setExactMaxRaw(halfRaw.toString());
    }
  }

  async function handleConnectSourceWallet() {
    setWalletConnectError(null);
    setError(null);
    if (sourceChain === 'base') {
      if (openConnectModal) {
        openConnectModal();
        return;
      }
      setWalletConnectError('Wallet modal unavailable. Make sure MetaMask, Coinbase Wallet, or Rabby is installed.');
      return;
    }

    setConnectingSolana(true);
    try {
      const pub = await connectSolanaWalletAddress();
      setSolanaAddress(pub);
    } catch (e) {
      setWalletConnectError(
        e instanceof Error ? e.message : 'No Solana wallet detected. Install Phantom or Solflare.'
      );
    } finally {
      setConnectingSolana(false);
    }
  }

  function handleDisconnectSourceWallet() {
    setWalletConnectError(null);
    setUserEditedAmount(false);
    setExactMaxRaw(null);
    if (sourceChain === 'base') disconnectEvm();
    else setSolanaAddress(null);
  }

  /**
   * Hardened 1-Click Atomic Sell / USDC Bridge on Base Mainnet:
   *   - Stocks: Uses immutable v2 ParallaxBaseReverseRouter (`0xEf6A…5cf3`) with pinned KyberSwap router + exact approval.
   *   - Stablecoin USDC: Uses Circle TokenMessengerV2 `depositForBurnWithHook` directly into Stellar `CctpForwarder`.
   *   - Batches [exact approve, burn/sell] via EIP-5792 `wallet_sendCalls` into 1 single confirmation popup.
   *   - Once confirmed, automatically relays `CctpForwarder::mint_and_forward` on Stellar (0 Freighter popups!).
   */
  async function executeOneClickBaseSell() {
    setError(null);
    setExecStatus(null);
    setBurnTxHash(null);
    setStellarMintTxHash(null);
    setXlmSwapTxHash(null);
    setNeedsManualClaim(false);
    setRelayedUsdcAmt(null);

    if (!recipientValid) {
      setError('Enter a valid Stellar recipient wallet address (starts with G…).');
      return;
    }

    if (!evmConnected || !evmAddress) {
      if (openConnectModal) openConnectModal();
      else setError('Connect your Base wallet first.');
      return;
    }

    if (activeBaseAsset && activeBaseAsset.raw <= 0n) {
      setError(`Your connected Base wallet holds 0 ${stockLabel}.`);
      return;
    }

    setExecuting(true);
    try {
      if (evmChainId !== base.id) {
        setExecStatus('Switching wallet to Base Mainnet (8453)…');
        await switchChainAsync({ chainId: base.id });
      }

      // Convert user's edited Min Receive floor to Base USDC floor (when selling stock)
      let userMinUsdcOut: number | undefined;
      if (sellAssetMode === 'STOCK' && minEdited) {
        const parsedMin = Number(minReceiveStr);
        if (Number.isFinite(parsedMin) && parsedMin > 0) {
          userMinUsdcOut =
            receiveAsset === 'USDC'
              ? parsedMin
              : quote && quote.xlmPriceUsd > 0
                ? parsedMin * quote.xlmPriceUsd
                : undefined;
        }
      }

      setExecStatus(`Preparing 1-click atomic ${stockLabel} → Stellar transfer…`);
      const buildRes = await fetch('/api/cctp/reverse-build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker: activeQueryTicker,
          shares: validShares,
          minUsdcOut: userMinUsdcOut,
          stockAmountRaw: exactMaxRaw ?? undefined,
          senderEvmAddress: evmAddress,
          stellarRecipient: trimmedRecipient,
        }),
      });
      const built = (await buildRes.json()) as {
        ok: boolean;
        error?: string;
        expectedUsdc?: number;
        transactions?: Array<{ step: number; kind: string; label: string; to: Address; data: Hex }>;
      };
      if (!built.ok || !built.transactions?.length) {
        throw new Error(built.error || 'Could not build 1-click sell transaction.');
      }

      let atomicTxHash = '';

      // If 2 calls (exact approve + atomic_sell), try EIP-5792 wallet_sendCalls for 1-popup batching!
      let batchedVia5792 = false;
      let batchPendingHashless = false;
      if (built.transactions.length > 1 && walletClient) {
        try {
          setExecStatus('Confirm 1-click atomic batch in your Base wallet…');
          const batchResult = (await (walletClient as unknown as {
            request: (args: { method: string; params: unknown[] }) => Promise<unknown>;
          }).request({
            method: 'wallet_sendCalls',
            params: [
              {
                version: '1.0',
                chainId: '0x2105',
                from: evmAddress,
                calls: built.transactions.map((t) => ({ to: t.to, data: t.data, value: '0x0' })),
              },
            ],
          })) as string | { id?: string };

          const batchId = typeof batchResult === 'string' ? batchResult : batchResult?.id;
          if (batchId) {
            batchedVia5792 = true;
            setExecStatus('Waiting for Base Mainnet batch confirmation…');
            let batchConfirmed = false;
            for (let i = 0; i < 35; i += 1) {
              await new Promise((r) => setTimeout(r, 2_000));
              const st = (await (walletClient as unknown as {
                request: (args: { method: string; params: unknown[] }) => Promise<{
                  status?: string | number;
                  receipts?: Array<{ transactionHash?: string; status?: string }>;
                }>;
              }).request({
                method: 'wallet_getCallsStatus',
                params: [batchId],
              })) as {
                status?: string | number;
                receipts?: Array<{ transactionHash?: string; status?: string }>;
              };
              const statusNum = typeof st?.status === 'number' ? st.status : Number(st?.status);
              const isConfirmed = st?.status === 'CONFIRMED' || statusNum === 200;
              const isFailed =
                st?.status === 'FAILED' ||
                (Number.isFinite(statusNum) && statusNum >= 400);

              if (isFailed) {
                throw new Error('Base atomic batch transaction reverted on-chain.');
              }
              if (isConfirmed && st.receipts?.length) {
                const lastReceipt = st.receipts[st.receipts.length - 1];
                if (lastReceipt?.status && lastReceipt.status !== '0x1' && lastReceipt.status !== 'success') {
                  throw new Error('Base atomic sell call reverted inside batch.');
                }
                atomicTxHash = lastReceipt?.transactionHash ?? '';
                batchConfirmed = true;
                break;
              }
            }
            if (!batchConfirmed) {
              // H4 guard: batch was submitted to wallet — do NOT throw a generic retry error that could cause double-sell!
              batchPendingHashless = true;
            }
          }
        } catch (batchErr) {
          // M7 guard: if user explicitly rejected/cancelled the popup, stop immediately (never open a 2nd popup!)
          const errObj = batchErr as { code?: number; message?: string; shortMessage?: string };
          const msg = `${errObj?.shortMessage || ''} ${errObj?.message || ''}`;
          if (
            batchedVia5792 ||
            errObj?.code === 4001 ||
            /user rejected|user denied|cancelled|canceled|rejected the request/i.test(msg)
          ) {
            throw batchErr;
          }
          // Wallet genuinely doesn't support EIP-5792 — seamlessly fall back to standard EOA tx(s)
          batchedVia5792 = false;
        }
      }

      if (batchPendingHashless) {
        setExecStatus(
          'Batch submitted to your Base wallet and still confirming on-chain. Check your wallet activity before retrying (or paste the Base tx hash into /app/claim once confirmed).'
        );
        await Promise.all([refetchBaseBalances(), refetchEth()]);
        return;
      }

      if (!batchedVia5792) {
        for (const tx of built.transactions) {
          setExecStatus(`Confirm in wallet: ${tx.label}`);
          const hash = await sendTransactionAsync({
            chainId: base.id,
            to: tx.to,
            data: tx.data,
          });
          if (tx.kind === 'atomic_sell') atomicTxHash = hash;
          setExecStatus(`Confirming on Base Mainnet…`);
          if (basePublicClient) {
            const receipt = await basePublicClient.waitForTransactionReceipt({ hash });
            if (receipt.status !== 'success') {
              throw new Error(`Base transaction reverted on-chain (${hash.slice(0, 10)}…).`);
            }
          }
        }
      }

      if (!atomicTxHash) {
        throw new Error('Base atomic sell completed, but transaction hash was unavailable.');
      }

      setBurnTxHash(atomicTxHash);
      setExecStatus(
        `Sold ${stockLabel} & burned on Base! Waiting ~20–45s for Circle Iris attestation to auto-deliver USDC to your Stellar wallet…`
      );

      await Promise.all([refetchBaseBalances(), refetchEth()]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Sell failed or was cancelled.';
      setError(msg.length > 220 ? `${msg.slice(0, 220)}…` : msg);
    } finally {
      setExecuting(false);
    }
  }

  async function finishManualStellarClaim() {
    if (!burnTxHash) return;
    setError(null);
    if (!headerStellarWallet) {
      await connectFreighter();
      return;
    }
    setClaimingStellar(true);
    try {
      const postClaim = async (includeTrustline: boolean) => {
        const res = await fetch('/api/cctp/stellar-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            txHash: burnTxHash,
            sourceDomain: 6,
            callerStellarAddress: headerStellarWallet.publicKey,
            includeTrustline,
          }),
        });
        return {
          status: res.status,
          data: (await res.json()) as { ok?: boolean; step?: string; xdr?: string; amountUsdc?: number; error?: string },
        };
      };

      const server = new rpc.Server('https://mainnet.sorobanrpc.com');
      const passphrase = 'Public Global Stellar Network ; September 2015';

      let resp = await postClaim(true);
      if (resp.status === 202) {
        setExecStatus('Circle attestation still pending — click Finish again in ~15 seconds.');
        return;
      }
      if (!resp.data.ok || !resp.data.xdr) {
        throw new Error(resp.data.error || 'Could not prepare Stellar mint transaction.');
      }

      if (resp.data.step === 'TRUSTLINE_FIRST') {
        setExecStatus('Sign in Freighter to add Circle USDC trustline…');
        const signedTrust = await signStellarTransactionXdr(resp.data.xdr, headerStellarWallet);
        const sentTrust = await server.sendTransaction(TransactionBuilder.fromXDR(signedTrust, passphrase));
        if (sentTrust.status === 'ERROR') throw new Error('Circle USDC trustline failed.');
        await server.pollTransaction(sentTrust.hash, { attempts: 18 });
        resp = await postClaim(false);
        if (!resp.data.ok || !resp.data.xdr) throw new Error(resp.data.error || 'Could not build mint_and_forward.');
      }

      setExecStatus('Sign in Freighter to finish Circle CctpForwarder::mint_and_forward…');
      const signedMint = await signStellarTransactionXdr(resp.data.xdr, headerStellarWallet);
      const sentMint = await server.sendTransaction(TransactionBuilder.fromXDR(signedMint, passphrase));
      if (sentMint.status === 'ERROR') throw new Error('Stellar mint_and_forward failed.');
      const polled = await server.pollTransaction(sentMint.hash, { attempts: 20 });
      if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Status: ${polled.status}`);

      setStellarMintTxHash(sentMint.hash);
      setNeedsManualClaim(false);
      if (typeof resp.data.amountUsdc === 'number') setRelayedUsdcAmt(resp.data.amountUsdc);
      setExecStatus('Delivered native USDC directly into your Stellar wallet!');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Manual Stellar claim failed.');
    } finally {
      setClaimingStellar(false);
    }
  }

  async function convertDeliveredUsdcToXlm() {
    setError(null);
    if (!headerStellarWallet) {
      await connectFreighter();
      return;
    }
    if (
      StrKey.isValidEd25519PublicKey(trimmedRecipient) &&
      headerStellarWallet.publicKey !== trimmedRecipient
    ) {
      setError(
        `USDC was delivered to ${trimmedRecipient.slice(0, 6)}…${trimmedRecipient.slice(-4)}, but Freighter is connected to ${headerStellarWallet.publicKey.slice(0, 6)}…${headerStellarWallet.publicKey.slice(-4)}. Switch Freighter to the recipient wallet first.`
      );
      return;
    }
    const amt = relayedUsdcAmt ?? quote?.netUsdcOnStellar ?? 0;
    if (amt <= 0.05) {
      setError('Delivered USDC amount is too small to swap.');
      return;
    }
    setConvertingXlm(true);
    try {
      setExecStatus('Sign once in Freighter to convert delivered USDC → native XLM on Stellar SDEX…');
      const res = await swapMainnetUsdcToXlmViaSdex(headerStellarWallet, Number((amt * 0.999).toFixed(6)));
      setXlmSwapTxHash(res.hash);
      setExecStatus(`Done! Converted to ~${res.receivedXlm.toFixed(2)} native XLM in your Stellar wallet!`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Stellar SDEX conversion failed.');
    } finally {
      setConvertingXlm(false);
    }
  }

  return (
    <div className={compact ? 'mt-4 space-y-4' : 'space-y-4'}>
      {/* Source Wallet Bar with Base / Solana Logo & Live Detected Stock Balance */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {activeSourceAddress ? (
            <>
              <span className="flex flex-1 items-center gap-2 truncate rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-[11px] text-ink">
                {sourceChain === 'base' ? <BaseLogo className="size-4 shrink-0" /> : <SolanaLogo className="size-4 shrink-0" />}
                <span className="truncate">
                  {activeSourceAddress.slice(0, 6)}…{activeSourceAddress.slice(-4)}
                  {sourceChain === 'base' && activeBaseStock
                    ? ` · ${activeBaseStock.formatted.toFixed(activeBaseStock.formatted > 0 && activeBaseStock.formatted < 0.01 ? 6 : 4)} ${stockLabel}`
                    : ''}
                </span>
              </span>
              {sourceChain === 'base' && (
                <button
                  type="button"
                  onClick={() => {
                    void refetchBaseBalances();
                    void refetchEth();
                  }}
                  className="grid size-8 shrink-0 place-items-center rounded-xl border border-rule bg-paper text-graphite hover:text-ink"
                  title="Refresh Base balances"
                >
                  <RefreshCw className={`size-3.5 ${baseBalancesLoading ? 'animate-spin' : ''}`} />
                </button>
              )}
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
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rule bg-paper px-3 py-2.5 text-xs font-semibold text-ink hover:border-net disabled:opacity-50"
            >
              {connectingSolana ? (
                <Loader2 className="size-4 animate-spin" />
              ) : sourceChain === 'base' ? (
                <BaseLogo className="size-4" />
              ) : (
                <SolanaLogo className="size-4" />
              )}
              <span>{sourceChain === 'base' ? 'Connect Base Wallet' : 'Connect Solana Wallet'}</span>
            </button>
          )}
        </div>

        {/* Auto-detected Base stock holdings strip */}
        {sourceChain === 'base' && evmConnected && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-graphite">
            <span>Base wallet:</span>
            {heldBaseStocks.length > 0 ? (
              heldBaseStocks.map((t) => {
                const info = baseStockBalances[t]!;
                return (
                  <span
                    key={t}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono ${
                      t === ticker ? 'bg-net/15 font-semibold text-net' : 'bg-paper-2 text-ink'
                    }`}
                  >
                    <BaseLogo className="size-3" />
                    {info.formatted.toFixed(info.formatted < 0.01 ? 6 : 4)} {info.symbol}
                  </span>
                );
              })
            ) : (
              <span className="font-mono text-graphite">
                {baseBalancesLoading ? 'Scanning Base stocks…' : `0 ${stockLabel} detected`}
              </span>
            )}
            {baseUsdcBalance.raw > 0n && (
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono ${
                  sellAssetMode === 'USDC' ? 'bg-net/15 font-semibold text-net' : 'bg-paper-2 text-ink'
                }`}
              >
                <UsdcLogo className="size-3" />
                {baseUsdcBalance.formatted.toFixed(2)} USDC
              </span>
            )}
            {baseEthBalance && (
              <span className="rounded-md bg-paper-2 px-2 py-0.5 font-mono text-ink">
                {Number(baseEthBalance.formatted).toFixed(4)} ETH
              </span>
            )}
          </div>
        )}

        {walletConnectError && (
          <div className="rounded-xl border border-gross/30 bg-gross/10 p-2.5 text-[11px] text-gross">
            {walletConnectError}
          </div>
        )}
      </div>

      {/* Asset on Base: Tokenized Stock vs Base USDC Stablecoin */}
      {sourceChain === 'base' && (
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
            Asset to Send / Sell
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSellAssetMode('STOCK');
                setUserEditedAmount(false);
                setExactMaxRaw(null);
                setMinEdited(false);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                sellAssetMode === 'STOCK'
                  ? 'border-net bg-net/15 text-net'
                  : 'border-rule bg-paper text-ink hover:border-net/50'
              }`}
            >
              <BaseLogo className="size-3.5" />
              <span>{BASE_VERIFIED_STOCKS[ticker].symbol} Stock</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSellAssetMode('USDC');
                setUserEditedAmount(false);
                setExactMaxRaw(null);
                setMinEdited(false);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                sellAssetMode === 'USDC'
                  ? 'border-net bg-net/15 text-net'
                  : 'border-rule bg-paper text-ink hover:border-net/50'
              }`}
            >
              <UsdcLogo className="size-3.5" />
              <span>Base USDC Stablecoin</span>
            </button>
          </div>
        </div>
      )}

      {/* Source Network — Base / Solana with Logos */}
      <div>
        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
          Source Network
        </label>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              {
                id: 'base' as const,
                name: 'Base',
                sym: BASE_VERIFIED_STOCKS[ticker].symbol,
                eta: '~45s · 1-Click',
                bal: evmConnected && activeBaseStock ? activeBaseStock.formatted : null,
              },
              {
                id: 'solana' as const,
                name: 'Solana',
                sym: `${ticker}x`,
                eta: '~110s',
                bal: null,
              },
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
                  setUserEditedAmount(false);
                  setExactMaxRaw(null);
                  setSourceChain(net.id);
                }}
                className={`rounded-xl border p-2.5 text-left transition ${
                  selected
                    ? 'border-net bg-net/10 ring-1 ring-net/40'
                    : 'border-rule bg-paper hover:border-net/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                    {net.id === 'base' ? <BaseLogo className="size-4" /> : <SolanaLogo className="size-4" />}
                    {net.name}
                  </span>
                  <span className="font-mono text-[10px] text-graphite">{net.eta}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] font-semibold text-net">
                  {net.bal !== null
                    ? `${net.bal.toFixed(net.bal > 0 && net.bal < 0.01 ? 6 : 4)} ${net.sym}`
                    : net.sym}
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
              ? sourceChain === 'base'
                ? '✓ Valid Stellar address — auto-delivered via Circle CctpForwarder'
                : '✓ Valid Stellar address — after swapping on Jupiter, bridge USDC to this Stellar address'
              : '✗ Invalid Stellar address — expected a G… or M… StrKey'}
          </p>
        )}
      </div>

      {/* Receive Asset (USDC | XLM) + Sell Amount with Max/50% */}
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
                className={`inline-flex items-center justify-center gap-1 rounded-xl border py-2 text-xs font-semibold transition ${
                  receiveAsset === asset
                    ? 'border-net bg-net/15 text-net'
                    : 'border-rule bg-paper text-ink hover:border-net/50'
                }`}
              >
                {asset === 'USDC' ? <UsdcLogo /> : <XlmLogo />}
                <span>{asset}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between gap-1">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-graphite">
              Amount ({stockLabel})
            </label>
            {sourceChain === 'base' && evmConnected && activeBaseAsset && activeBaseAsset.raw > 0n && (
              <div className="flex items-center gap-1 font-mono text-[10px]">
                <button
                  type="button"
                  onClick={() => handleSetPercentage(0.5)}
                  className="rounded bg-paper-2 px-1.5 py-0.5 text-graphite hover:text-ink"
                >
                  50%
                </button>
                <button
                  type="button"
                  onClick={() => handleSetPercentage(1)}
                  className="rounded bg-net/15 px-1.5 py-0.5 font-semibold text-net hover:bg-net/25"
                >
                  Max
                </button>
              </div>
            )}
          </div>
          <input
            type="number"
            min="0.000001"
            step="any"
            value={shares}
            onChange={(e) => {
              setUserEditedAmount(true);
              setExactMaxRaw(null);
              setMinEdited(false);
              setShares(e.target.value);
            }}
            className="num w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
          />
        </div>
      </div>

      {insufficientBaseStock && (
        <p className="text-[11px] text-gross">
          Exceeds your Base wallet balance ({activeBaseAsset?.formatted.toFixed(sellAssetMode === 'USDC' ? 4 : 6)} {stockLabel}). Click{' '}
          <button type="button" onClick={() => handleSetPercentage(1)} className="font-semibold underline">
            Max
          </button>{' '}
          to use your full balance.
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
          <span className="text-graphite">Execution</span>
          <span className="font-mono text-net">
            {sourceChain === 'base'
              ? sellAssetMode === 'USDC'
                ? '1-Click Circle CCTP V2 + Auto Stellar Mint'
                : '1-Click Hardened Router v2 + Auto Stellar Mint'
              : 'Jupiter Verified Mint Swap (External)'}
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
        <div className="rounded-xl border border-net/40 bg-net/10 p-3 text-xs text-ink space-y-2">
          <div className="flex items-center gap-1.5 font-medium">
            {executing || (burnTxHash && !stellarMintTxHash && !needsManualClaim) ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin text-net" />
            ) : (
              <CheckCircle2 className="size-3.5 shrink-0 text-net" />
            )}
            <span>{execStatus}</span>
          </div>
          <div className="flex flex-wrap gap-3">
            {burnTxHash && (
              <a
                href={`https://basescan.org/tx/${burnTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-net underline"
              >
                Base Atomic Sell Tx <ExternalLink className="size-3" />
              </a>
            )}
            {stellarMintTxHash && (
              <a
                href={`https://stellar.expert/explorer/public/tx/${stellarMintTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-net underline"
              >
                Stellar Auto-Delivery Tx <ExternalLink className="size-3" />
              </a>
            )}
            {xlmSwapTxHash && (
              <a
                href={`https://stellar.expert/explorer/public/tx/${xlmSwapTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-net underline"
              >
                Stellar XLM Swap Tx <ExternalLink className="size-3" />
              </a>
            )}
          </div>

          {needsManualClaim && !stellarMintTxHash && (
            <div className="space-y-1.5">
              <button
                type="button"
                disabled={claimingStellar}
                onClick={() => void finishManualStellarClaim()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-ink px-3 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
              >
                {claimingStellar ? <Loader2 className="size-3.5 animate-spin" /> : null}
                <span>
                  {claimingStellar
                    ? 'Finalizing on Stellar…'
                    : headerStellarWallet
                      ? 'Finish & Mint USDC on Stellar'
                      : 'Connect Freighter to Finish'}
                </span>
              </button>
              {burnTxHash && (
                <Link
                  href={`/app/claim?baseTx=${encodeURIComponent(burnTxHash)}`}
                  className="block text-center text-[11px] font-medium text-net underline"
                >
                  Or open full Claim Recovery page →
                </Link>
              )}
            </div>
          )}

          {stellarMintTxHash && receiveAsset === 'XLM' && !xlmSwapTxHash && (
            <button
              type="button"
              disabled={convertingXlm}
              onClick={() => void convertDeliveredUsdcToXlm()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-net px-3 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {convertingXlm ? <Loader2 className="size-3.5 animate-spin" /> : <XlmLogo />}
              <span>
                {convertingXlm ? 'Converting on Stellar SDEX…' : 'Convert Delivered USDC → Native XLM'}
              </span>
            </button>
          )}
        </div>
      )}

      {sourceChain === 'base' ? (
        <button
          type="button"
          disabled={
            executing ||
            !recipientValid ||
            !Number.isFinite(validShares) ||
            validShares <= 0 ||
            insufficientBaseStock
          }
          onClick={() => void executeOneClickBaseSell()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {executing ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              <span>Executing 1-Click Sell…</span>
            </>
          ) : (
            <>
              <BaseLogo className="size-4" />
              <span>
                {sellAssetMode === 'USDC'
                  ? `Bridge Base USDC → Stellar ${receiveAsset}`
                  : `Sell ${stockLabel} for ${receiveAsset}`}
              </span>
              <ArrowRight className="size-4" />
            </>
          )}
        </button>
      ) : (
        <a
          href={`https://jup.ag/swap/${SOLANA_VERIFIED_XSTOCKS[ticker].mint}-${SOLANA_USDC_MINT}`}
          target="_blank"
          rel="noreferrer"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90"
        >
          <SolanaLogo className="size-4" />
          <span>Swap Verified {stockLabel} → USDC on Jupiter</span>
          <ExternalLink className="size-4" />
        </a>
      )}
    </div>
  );
}
