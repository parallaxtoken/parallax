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
  type FlagshipStockTicker,
} from '@parallax/registry';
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
  const basePublicClient = usePublicClient({ chainId: base.id });

  const [sourceChain, setSourceChain] = useState<'base' | 'solana'>('base');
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
  const [swapTxHash, setSwapTxHash] = useState<string | null>(null);
  const [burnTxHash, setBurnTxHash] = useState<string | null>(null);
  const [claimingStellar, setClaimingStellar] = useState(false);
  const [stellarMintTxHash, setStellarMintTxHash] = useState<string | null>(null);

  // Auto-read Base ETH balance
  const { data: baseEthBalance, refetch: refetchEth } = useBalance({
    address: evmAddress,
    chainId: base.id,
    query: { enabled: Boolean(evmConnected && evmAddress) },
  });

  // Auto-read all 9 flagship Base stock balances + Base USDC in a single multicall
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

  // Parse detected Base stock balances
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
  const baseUsdcRaw = useMemo(() => {
    const res = baseBalancesData?.[FLAGSHIP_STOCK_TICKERS.length];
    return res?.status === 'success' && typeof res.result === 'bigint' ? res.result : 0n;
  }, [baseBalancesData]);

  const heldBaseStocks = useMemo(
    () => FLAGSHIP_STOCK_TICKERS.filter((t) => baseStockBalances[t]?.raw > 0n),
    [baseStockBalances]
  );

  // Auto-populate amount from detected Base wallet balance when user connects!
  useEffect(() => {
    if (sourceChain === 'base' && evmConnected && !userEditedAmount) {
      if (activeBaseStock && activeBaseStock.raw > 0n) {
        const clean = Number(activeBaseStock.display).toString();
        setShares(clean);
        setExactMaxRaw(activeBaseStock.raw.toString());
      } else if (!shares) {
        setShares('0.05');
        setExactMaxRaw(null);
      }
    } else if (!evmConnected && !userEditedAmount && !shares) {
      setShares('0.05');
      setExactMaxRaw(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evmConnected, activeBaseStock?.raw.toString(), sourceChain, ticker, userEditedAmount]);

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

  const insufficientBaseStock =
    sourceChain === 'base' &&
    evmConnected &&
    Number.isFinite(validShares) &&
    validShares > 0 &&
    !exactMaxRaw &&
    validShares > (activeBaseStock?.formatted ?? 0) * 1.000001;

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

  function handleSetPercentage(pct: 0.5 | 1) {
    if (!activeBaseStock || activeBaseStock.raw <= 0n) return;
    setUserEditedAmount(true);
    setMinEdited(false);
    if (pct === 1) {
      setShares(Number(activeBaseStock.display).toString());
      setExactMaxRaw(activeBaseStock.raw.toString());
    } else {
      const halfRaw = activeBaseStock.raw / 2n;
      const spec = BASE_VERIFIED_STOCKS[ticker];
      setShares(Number(formatUnits(halfRaw, spec.decimals)).toString());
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
    setUserEditedAmount(false);
    setExactMaxRaw(null);
    if (sourceChain === 'base') disconnectEvm();
    else setSolanaAddress(null);
  }

  async function executeBaseSell() {
    setError(null);
    setExecStatus(null);
    setSwapTxHash(null);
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

    if (activeBaseStock && activeBaseStock.raw <= 0n) {
      setError(`Your connected Base wallet holds 0 ${stockLabel}.`);
      return;
    }

    setExecuting(true);
    try {
      if (evmChainId !== base.id) {
        setExecStatus('Switching wallet to Base Mainnet (8453)…');
        await switchChainAsync({ chainId: base.id });
      }

      // Snapshot Base USDC balance BEFORE swap so we bridge the exact delta received
      const usdcBefore = basePublicClient
        ? await basePublicClient
            .readContract({
              address: BASE_USDC,
              abi: erc20Abi,
              functionName: 'balanceOf',
              args: [evmAddress],
            })
            .catch(() => baseUsdcRaw)
        : baseUsdcRaw;

      // PHASE 1: Approve (if needed) + Swap Stock -> Base USDC
      setExecStatus(`Building Base ${stockLabel} → USDC swap…`);
      const swapBuildRes = await fetch('/api/cctp/reverse-build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phase: 'swap',
          ticker,
          shares: validShares,
          stockAmountRaw: exactMaxRaw ?? undefined,
          senderEvmAddress: evmAddress,
          stellarRecipient: trimmedRecipient,
        }),
      });
      const swapBuilt = (await swapBuildRes.json()) as {
        ok: boolean;
        error?: string;
        expectedUsdcRaw?: string;
        transactions?: Array<{ step: number; kind: string; label: string; to: Address; data: Hex }>;
      };
      if (!swapBuilt.ok || !swapBuilt.transactions?.length) {
        throw new Error(swapBuilt.error || 'Could not build Base swap transaction.');
      }

      for (const tx of swapBuilt.transactions) {
        setExecStatus(`Sign & confirm: ${tx.label}…`);
        const hash = await sendTransactionAsync({
          chainId: base.id,
          to: tx.to,
          data: tx.data,
        });
        if (tx.kind === 'swap_stock') setSwapTxHash(hash);
        setExecStatus(`Waiting for Base confirmation (${tx.label})…`);
        if (basePublicClient) {
          const receipt = await basePublicClient.waitForTransactionReceipt({ hash });
          if (receipt.status !== 'success') {
            throw new Error(`Base transaction reverted on-chain (${hash.slice(0, 10)}…).`);
          }
        }
      }

      // Read exact received USDC after swap mined on Base
      const usdcAfter = basePublicClient
        ? await basePublicClient
            .readContract({
              address: BASE_USDC,
              abi: erc20Abi,
              functionName: 'balanceOf',
              args: [evmAddress],
            })
            .catch(() => usdcBefore)
        : usdcBefore;
      const receivedUsdcRaw =
        usdcAfter > usdcBefore
          ? usdcAfter - usdcBefore
          : BigInt(swapBuilt.expectedUsdcRaw ?? '0');

      if (receivedUsdcRaw <= 10_000n) {
        throw new Error('Swap confirmed, but received Base USDC balance was too small to bridge.');
      }

      // PHASE 2: Approve USDC (if needed) + Circle CCTP V2 Burn Base -> Stellar
      setExecStatus(
        `Received ${(Number(receivedUsdcRaw) / 1e6).toFixed(4)} USDC — preparing Circle CCTP V2 bridge to Stellar…`
      );
      const burnBuildRes = await fetch('/api/cctp/reverse-build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phase: 'burn',
          ticker,
          usdcAmountRaw: receivedUsdcRaw.toString(),
          senderEvmAddress: evmAddress,
          stellarRecipient: trimmedRecipient,
        }),
      });
      const burnBuilt = (await burnBuildRes.json()) as {
        ok: boolean;
        error?: string;
        transactions?: Array<{ step: number; kind: string; label: string; to: Address; data: Hex }>;
      };
      if (!burnBuilt.ok || !burnBuilt.transactions?.length) {
        throw new Error(burnBuilt.error || 'Could not build Circle CCTP V2 bridge transaction.');
      }

      let finalBurnHash = '';
      for (const tx of burnBuilt.transactions) {
        setExecStatus(`Sign & confirm: ${tx.label}…`);
        const hash = await sendTransactionAsync({
          chainId: base.id,
          to: tx.to,
          data: tx.data,
        });
        if (tx.kind === 'cctp_burn') finalBurnHash = hash;
        setExecStatus(`Waiting for Base confirmation (${tx.label})…`);
        if (basePublicClient) {
          const receipt = await basePublicClient.waitForTransactionReceipt({ hash });
          if (receipt.status !== 'success') {
            throw new Error(`Circle CCTP V2 bridge transaction reverted (${hash.slice(0, 10)}…).`);
          }
        }
      }

      setBurnTxHash(finalBurnHash);
      setExecStatus(
        receiveAsset === 'XLM'
          ? `Confirmed! ${(Number(receivedUsdcRaw) / 1e6).toFixed(4)} USDC bridged via Circle CCTP V2 → Stellar ${trimmedRecipient.slice(0, 6)}… (SDEX → XLM).`
          : `Confirmed! ${(Number(receivedUsdcRaw) / 1e6).toFixed(4)} USDC bridged via Circle CCTP V2 → Stellar ${trimmedRecipient.slice(0, 6)}….`
      );

      await Promise.all([refetchBaseBalances(), refetchEth()]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Sell failed or was cancelled.';
      setError(msg.length > 220 ? `${msg.slice(0, 220)}…` : msg);
    } finally {
      setExecuting(false);
    }
  }

  async function finishMintOnStellar() {
    if (!burnTxHash) return;
    setError(null);
    if (!headerStellarWallet) {
      await connectFreighter();
      return;
    }
    setClaimingStellar(true);
    try {
      const claimStep = async (includeTrustline: boolean) => {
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

      let resp = await claimStep(true);
      if (resp.status === 202) {
        setExecStatus(resp.data.error || 'Waiting ~30s for Circle Iris attestation… click Finish again shortly.');
        return;
      }
      if (!resp.data.ok || !resp.data.xdr) {
        throw new Error(resp.data.error || 'Could not prepare Stellar mint transaction.');
      }

      if (resp.data.step === 'TRUSTLINE_FIRST') {
        setExecStatus('Sign in Freighter to add Circle USDC trustline on Stellar…');
        const signedTrust = await signStellarTransactionXdr(resp.data.xdr, headerStellarWallet);
        const sentTrust = await server.sendTransaction(TransactionBuilder.fromXDR(signedTrust, passphrase));
        if (sentTrust.status === 'ERROR') throw new Error('Circle USDC trustline transaction failed.');
        await server.pollTransaction(sentTrust.hash, { attempts: 18 });
        resp = await claimStep(false);
        if (!resp.data.ok || !resp.data.xdr) {
          throw new Error(resp.data.error || 'Could not prepare Stellar receive_message transaction.');
        }
      }

      setExecStatus('Sign in Freighter to run Circle CctpForwarder::mint_and_forward & receive USDC on Stellar…');
      const signedMint = await signStellarTransactionXdr(resp.data.xdr, headerStellarWallet);
      const sentMint = await server.sendTransaction(TransactionBuilder.fromXDR(signedMint, passphrase));
      if (sentMint.status === 'ERROR') {
        throw new Error(`Stellar mint_and_forward failed: ${JSON.stringify(sentMint.errorResult ?? sentMint)}`);
      }
      const polled = await server.pollTransaction(sentMint.hash, { attempts: 20 });
      if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
        throw new Error(`Stellar mint status: ${polled.status}`);
      }
      setStellarMintTxHash(sentMint.hash);

      if (receiveAsset === 'XLM' && resp.data.amountUsdc && resp.data.amountUsdc > 0.05) {
        setExecStatus('USDC landed in your Stellar wallet! Sign in Freighter to convert USDC → native XLM via Stellar SDEX…');
        const swapped = await swapMainnetUsdcToXlmViaSdex(
          headerStellarWallet,
          Number((resp.data.amountUsdc * 0.998).toFixed(6))
        );
        setStellarMintTxHash(swapped.hash);
        setExecStatus(`Done! Received ~${swapped.receivedXlm.toFixed(2)} native XLM in your Stellar wallet!`);
      } else {
        setExecStatus('Done! Minted native Circle USDC directly into your Stellar wallet!');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Stellar mint failed.');
    } finally {
      setClaimingStellar(false);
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
                eta: '~90s',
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
              ? `✓ Valid Stellar address (${trimmedRecipient.slice(0, 6)}…${trimmedRecipient.slice(-4)})`
              : '✗ Invalid Stellar address — expected a G… public key (56 chars)'}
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
            {sourceChain === 'base' && evmConnected && activeBaseStock && activeBaseStock.raw > 0n && (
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
          Exceeds your Base wallet balance ({activeBaseStock?.formatted.toFixed(6)} {stockLabel}). Click{' '}
          <button type="button" onClick={() => handleSetPercentage(1)} className="font-semibold underline">
            Max
          </button>{' '}
          to sell your full balance.
        </p>
      )}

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
        <div className="rounded-xl border border-net/40 bg-net/10 p-3 text-xs text-ink space-y-1.5">
          <div className="flex items-center gap-1.5 font-medium">
            {executing ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin text-net" />
            ) : (
              <CheckCircle2 className="size-3.5 shrink-0 text-net" />
            )}
            <span>{execStatus}</span>
          </div>
          <div className="flex flex-wrap gap-3">
            {swapTxHash && (
              <a
                href={`https://basescan.org/tx/${swapTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-net underline"
              >
                Base Swap Tx <ExternalLink className="size-3" />
              </a>
            )}
            {burnTxHash && (
              <a
                href={`https://basescan.org/tx/${burnTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-net underline"
              >
                Circle CCTP V2 Burn Tx <ExternalLink className="size-3" />
              </a>
            )}
            {stellarMintTxHash && (
              <a
                href={`https://stellar.expert/explorer/public/tx/${stellarMintTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-net underline"
              >
                Stellar Mint Tx <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          {burnTxHash && !stellarMintTxHash && !executing && (
            <button
              type="button"
              disabled={claimingStellar}
              onClick={() => void finishMintOnStellar()}
              className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-ink px-3 py-2 text-xs font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
            >
              {claimingStellar ? <Loader2 className="size-3.5 animate-spin" /> : null}
              <span>
                {claimingStellar
                  ? 'Finalizing on Stellar…'
                  : headerStellarWallet
                    ? 'Finish & Mint USDC on Stellar (Circle CCTP V2)'
                    : 'Connect Freighter to Mint on Stellar'}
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
          onClick={() => void executeBaseSell()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {executing ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              <span>Executing on Base…</span>
            </>
          ) : (
            <>
              <BaseLogo className="size-4" />
              <span>
                Sell {stockLabel} for {receiveAsset}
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
          <SolanaLogo className="size-4" />
          <span>Sell {stockLabel} on Jupiter</span>
          <ExternalLink className="size-4" />
        </a>
      )}
    </div>
  );
}
