'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}
import { useConnectModal } from '@rainbow-me/rainbowkit';
import {
  useAccount,
  useBalance,
  useDisconnect,
  usePublicClient,
  useReadContract,
  useSendTransaction,
  useSwitchChain,
  useWalletClient,
} from 'wagmi';
import { base } from 'wagmi/chains';
import { erc20Abi, formatUnits, type Address, type Hex } from 'viem';
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import {
  DESTINATION_NETWORKS,
  STELLAR_MAINNET,
  STELLAR_TESTNET,
  encodeEvmRecipient32,
  encodeSolanaRecipient32,
} from '@parallax/registry';
import { ParallaxCctpClient, estimateAquariusXlmToUsdc } from '@parallaxtoken/stellar-sdk';
import { StrKey, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import {
  getNetworkPassphrase,
  getRpcUrl,
  isMainnetMode,
  signStellarMessageSep53,
  signStellarTransactionXdr,
  swapMainnetUsdcToXlmViaSdex,
  swapXlmToMainnetUsdcViaSdex,
} from '@/lib/stellarWallet';
import { buildDeliveryIntentMessage } from '@/lib/deliveryIntent';
import { connectSolanaWalletAddress } from '@/lib/solanaSwap';
import { explainSorobanError } from '@/lib/errors';
import { useStellarWallet } from './StellarWalletProvider';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address;

type FromChain = 'stellar' | 'base';
type ToChain = 'base' | 'bsc' | 'solana' | 'stellar';
type SwapAsset = 'USDC' | 'XLM';

function StellarLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#141414" />
      <path
        d="M23.5 9.8L10.3 16.5L8.5 17.4L9.2 18.8L11.2 17.8L24.2 11.2L23.5 9.8ZM22.8 13.2L9.8 19.8L8.5 20.5L9.2 21.9L10.5 21.2L23.5 14.6L22.8 13.2Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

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

function BscLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#F0B90B" />
      <path
        d="M16 7.5L19.1 10.6L17.3 12.4L16 11.1L14.7 12.4L12.9 10.6L16 7.5ZM10.6 12.9L12.4 14.7L10.6 16.5L8.8 14.7L10.6 12.9ZM21.4 12.9L23.2 14.7L21.4 16.5L19.6 14.7L21.4 12.9ZM16 14.2L17.8 16L16 17.8L14.2 16L16 14.2ZM16 20.9L17.3 19.6L19.1 21.4L16 24.5L12.9 21.4L14.7 19.6L16 20.9Z"
        fill="#16130E"
      />
    </svg>
  );
}

function SolanaLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 128 128" fill="none" aria-hidden="true">
      <circle cx="64" cy="64" r="64" fill="#111217" />
      <path d="M35.5 82.8C36.3 82 37.4 81.5 38.6 81.5H95.5C97.4 81.5 98.4 83.8 97 85.1L88.5 93.6C87.7 94.4 86.6 94.9 85.4 94.9H28.5C26.6 94.9 25.6 92.6 27 91.3L35.5 82.8Z" fill="#00FFA3" />
      <path d="M35.5 34.4C36.3 33.6 37.4 33.1 38.6 33.1H95.5C97.4 33.1 98.4 35.4 97 36.7L88.5 45.2C87.7 46 86.6 46.5 85.4 46.5H28.5C26.6 46.5 25.6 44.2 27 42.9L35.5 34.4Z" fill="#DC1FFF" />
      <path d="M88.5 58.5C87.7 57.7 86.6 57.2 85.4 57.2H28.5C26.6 57.2 25.6 59.5 27 60.8L35.5 69.3C36.3 70.1 37.4 70.6 38.6 70.6H95.5C97.4 70.6 98.4 68.3 97 67L88.5 58.5Z" fill="#03E1FF" />
    </svg>
  );
}

function UsdcLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#2775CA" />
      <path
        d="M17.1 21.8V23.4H15V21.8C13.3 21.5 12.1 20.5 11.9 18.8H13.8C14 19.7 14.8 20.3 16.1 20.3C17.4 20.3 18.2 19.7 18.2 18.8C18.2 17.9 17.6 17.5 15.8 17.1C13.4 16.6 12.1 15.8 12.1 14C12.1 12.4 13.3 11.3 15 11V9.4H17.1V11C18.6 11.3 19.7 12.3 19.9 13.8H18C17.8 12.9 17.1 12.4 16 12.4C14.9 12.4 14.1 12.9 14.1 13.8C14.1 14.6 14.8 15 16.5 15.4C19.1 16 20.2 16.9 20.2 18.7C20.2 20.4 19 21.5 17.1 21.8Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

interface RecipientCheck {
  valid: boolean;
  usdcTokenAccount?: string | null;
  note?: string;
  error?: string;
}

interface BridgeQuote {
  ok: boolean;
  xlmPriceUsd: number;
  xlmPriceSource?: string;
  grossUsd: number;
  totalFeeUsd: number;
  forwardFeeUsd?: number;
  minUsdcRequired?: number;
  netUsdcBridged: number;
  estimatedReceiveAmount: number;
  estimatedSeconds: number;
  receiveSymbol: string;
  rail: string;
}

interface SettlerReadiness {
  ok?: boolean;
  baseSettlerAddress: string | null;
  baseAutoSettleReady: boolean;
}

const CHAIN_LABELS: Record<ToChain, string> = {
  base: 'Base',
  bsc: 'Binance (BSC)',
  solana: 'Solana',
  stellar: 'Stellar',
};

function ChainIcon({ chain, className = 'size-4' }: { chain: ToChain; className?: string }) {
  if (chain === 'base') return <BaseLogo className={className} />;
  if (chain === 'bsc') return <BscLogo className={className} />;
  if (chain === 'solana') return <SolanaLogo className={className} />;
  return <StellarLogo className={className} />;
}

export function StablecoinSwapClient() {
  const {
    wallet: stellarWallet,
    balances: stellarBalances,
    busy: stellarBusy,
    connectFreighter,
    disconnect: disconnectStellar,
    refreshBalances: refreshStellarBalances,
  } = useStellarWallet();

  const { openConnectModal } = useConnectModal();
  const { address: evmAddress, chainId: evmChainId, isConnected: evmConnected } = useAccount();
  const { disconnect: disconnectEvm } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const { data: walletClient } = useWalletClient({ chainId: base.id });
  const basePublicClient = usePublicClient({ chainId: base.id });

  const [fromChain, setFromChain] = useState<FromChain>('stellar');
  const [fromAsset, setFromAsset] = useState<SwapAsset>('XLM');
  const [toChain, setToChain] = useState<ToChain>('base');
  const [toAsset, setToAsset] = useState<SwapAsset>('USDC');
  const [amountStr, setAmountStr] = useState('25');
  const [exactBaseUsdcRaw, setExactBaseUsdcRaw] = useState<string | null>(null);
  const swapRef = useRef<HTMLDivElement>(null);
  const flipIconRef = useRef<HTMLSpanElement>(null);

  const { contextSafe } = useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('[data-swap="card"]', {
          y: 16,
          opacity: 0,
          duration: 0.5,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        });
      });
    },
    { scope: swapRef },
  );

  const animateFlip = contextSafe(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (flipIconRef.current) {
      gsap.fromTo(
        flipIconRef.current,
        { rotation: 0 },
        { rotation: 180, duration: 0.36, ease: 'power3.out', clearProps: 'transform' },
      );
    }
    gsap.fromTo(
      '[data-swap="from-box"]',
      { y: 6 },
      { y: 0, duration: 0.3, ease: 'power2.out', clearProps: 'transform' },
    );
    gsap.fromTo(
      '[data-swap="to-box"]',
      { y: -6 },
      { y: 0, duration: 0.3, ease: 'power2.out', clearProps: 'transform' },
    );
  });
  const [recipient, setRecipient] = useState('');
  const [recipientCheck, setRecipientCheck] = useState<RecipientCheck | null>(null);
  const [checkingRecipient, setCheckingRecipient] = useState(false);

  const [quote, setQuote] = useState<BridgeQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [settlerInfo, setSettlerInfo] = useState<SettlerReadiness | null>(null);

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Tracking state
  const [sourceTxHash, setSourceTxHash] = useState<string | null>(null);
  const [sourceTxUrl, setSourceTxUrl] = useState<string | null>(null);
  const [destTxHash, setDestTxHash] = useState<string | null>(null);
  const [destTxUrl, setDestTxUrl] = useState<string | null>(null);
  const [pendingBaseBurnForRelay, setPendingBaseBurnForRelay] = useState<string | null>(null);
  const [pendingBscSettle, setPendingBscSettle] = useState<{
    txHash: string;
    signedIntent?: { message: string; signatureBase64: string; signerAddress: string } | null;
  } | null>(null);
  const [needsManualStellarClaim, setNeedsManualStellarClaim] = useState(false);
  const [claimingStellar, setClaimingStellar] = useState(false);
  const [relayedUsdcAmt, setRelayedUsdcAmt] = useState<number | null>(null);
  const [convertingXlm, setConvertingXlm] = useState(false);
  const [xlmSwapUrl, setXlmSwapUrl] = useState<string | null>(null);

  const { data: baseEthBal, refetch: refetchBaseEth } = useBalance({
    address: evmAddress,
    chainId: base.id,
    query: { enabled: Boolean(evmConnected && evmAddress) },
  });

  const { data: baseUsdcRaw, refetch: refetchBaseUsdc } = useReadContract({
    address: BASE_USDC,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: evmAddress ? [evmAddress] : undefined,
    chainId: base.id,
    query: { enabled: Boolean(evmConnected && evmAddress) },
  });

  const baseUsdcFormatted = useMemo(() => {
    if (typeof baseUsdcRaw !== 'bigint') return 0;
    return Number(formatUnits(baseUsdcRaw, 6));
  }, [baseUsdcRaw]);

  useEffect(() => {
    fetch('/api/cctp/settle', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: SettlerReadiness) => {
        if (d.ok) setSettlerInfo(d);
      })
      .catch(() => {});
  }, []);

  // Keep same-chain Stellar swap assets opposite (XLM <-> USDC)
  useEffect(() => {
    if (fromChain === 'stellar' && toChain === 'stellar') {
      setToAsset(fromAsset === 'XLM' ? 'USDC' : 'XLM');
    } else if (toChain === 'base' || toChain === 'bsc' || toChain === 'solana') {
      setToAsset('USDC');
    }
  }, [fromChain, toChain, fromAsset]);

  // Auto-fill Stellar recipient when reversing Base -> Stellar
  useEffect(() => {
    if (toChain === 'stellar' && fromChain === 'base' && stellarWallet?.publicKey && !recipient) {
      setRecipient(stellarWallet.publicKey);
    }
  }, [toChain, fromChain, stellarWallet?.publicKey, recipient]);

  // Validate recipient wallet live
  useEffect(() => {
    if (fromChain === 'stellar' && toChain === 'stellar') {
      setRecipientCheck({ valid: true });
      return;
    }
    const addr = recipient.trim();
    if (!addr) {
      setRecipientCheck(null);
      return;
    }
    const timer = setTimeout(() => {
      setCheckingRecipient(true);
      fetch(`/api/recipient?network=${toChain}&address=${encodeURIComponent(addr)}`)
        .then((r) => r.json())
        .then((d: RecipientCheck) => setRecipientCheck(d))
        .catch(() => setRecipientCheck(null))
        .finally(() => setCheckingRecipient(false));
    }, 280);
    return () => clearTimeout(timer);
  }, [recipient, toChain, fromChain]);

  // Fetch live swap quote
  const parsedAmt = Number(amountStr);
  const validAmt = Number.isFinite(parsedAmt) && parsedAmt > 0 ? parsedAmt : 0;

  useEffect(() => {
    if (validAmt <= 0) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    const timer = setTimeout(async () => {
      try {
        if (fromChain === 'base' && toChain === 'stellar') {
          const r = await fetch(
            `/api/cctp/reverse-quote?ticker=USDC&shares=${encodeURIComponent(String(validAmt))}&sourceChain=base`,
            { cache: 'no-store' }
          );
          const d = (await r.json()) as {
            ok?: boolean;
            xlmPriceUsd?: number;
            usdcOutGross?: number;
            cctpBridgeFeeUsd?: number;
            netUsdcOnStellar?: number;
            estimatedXlmOut?: number;
          };
          if (!cancelled && d.ok) {
            setQuote({
              ok: true,
              xlmPriceUsd: d.xlmPriceUsd ?? 0.12,
              grossUsd: d.usdcOutGross ?? validAmt,
              totalFeeUsd: d.cctpBridgeFeeUsd ?? 0.08,
              netUsdcBridged: d.netUsdcOnStellar ?? Math.max(0, validAmt - 0.08),
              estimatedReceiveAmount:
                toAsset === 'XLM' ? (d.estimatedXlmOut ?? 0) : (d.netUsdcOnStellar ?? 0),
              estimatedSeconds: 45,
              receiveSymbol: toAsset,
              rail: '1-Click Circle CCTP V2 → Stellar CctpForwarder',
            });
          }
        } else {
          const qs = new URLSearchParams({
            payAsset: fromAsset,
            amount: String(validAmt),
            destChain: toChain,
            destAsset: toAsset,
          });
          const r = await fetch(`/api/orbit/bridge-quote?${qs.toString()}`, { cache: 'no-store' });
          const d = (await r.json()) as BridgeQuote;
          if (!cancelled && d.ok) setQuote(d);
        }
      } catch {
        /* ignore transient */
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [fromChain, fromAsset, toChain, toAsset, validAmt]);

  // Auto-poll Stellar CctpForwarder relayer after Base USDC -> Stellar burn (0 Stellar popups!)
  useEffect(() => {
    if (!pendingBaseBurnForRelay || destTxHash || needsManualStellarClaim) return;
    let cancelled = false;
    let attempts = 0;

    const poll = async () => {
      attempts += 1;
      try {
        const res = await fetch('/api/cctp/stellar-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ txHash: pendingBaseBurnForRelay, sourceDomain: 6, autoRelay: true }),
        });
        const raw = await res.text();
        let data: {
          ok?: boolean;
          relayed?: boolean;
          txHash?: string;
          amountUsdc?: number;
          alreadyMinted?: boolean;
          note?: string;
          error?: string;
        } = {};
        try {
          data = JSON.parse(raw);
        } catch {
          if (!cancelled && attempts < 24) {
            setTimeout(() => void poll(), 6_000);
          } else if (!cancelled) {
            setNeedsManualStellarClaim(true);
            setStatusMsg('Auto-relay timed out — your USDC is safe. Click below to finish claim.');
          }
          return;
        }
        if (cancelled) return;

        if (data.ok && data.relayed && data.txHash) {
          setDestTxHash(data.txHash);
          setDestTxUrl(`https://stellar.expert/explorer/public/tx/${data.txHash}`);
          if (typeof data.amountUsdc === 'number') setRelayedUsdcAmt(data.amountUsdc);
          setStatusMsg(
            toAsset === 'XLM'
              ? `USDC landed on Stellar! Click below to convert ${data.amountUsdc?.toFixed(4) ?? ''} USDC → XLM.`
              : `Delivered ${data.amountUsdc?.toFixed(4) ?? ''} native USDC directly to your Stellar wallet!`
          );
          if (stellarWallet) void refreshStellarBalances(stellarWallet.publicKey);
          return;
        }
        if (data.alreadyMinted) {
          setStatusMsg('Native USDC has already been delivered to your Stellar wallet!');
          return;
        }
        if (res.status === 202 && attempts < 24) {
          setStatusMsg(`Waiting for Circle attestation (~20–45s)… auto-delivering to Stellar (${attempts}/24)`);
          setTimeout(() => void poll(), 5_000);
          return;
        }
        setNeedsManualStellarClaim(true);
        setStatusMsg(data.error || 'Click below to finish minting on Stellar.');
      } catch {
        if (!cancelled && attempts < 24) setTimeout(() => void poll(), 6_000);
        else if (!cancelled) {
          setNeedsManualStellarClaim(true);
          setStatusMsg('Auto-relay interrupted — click below to finish minting on Stellar.');
        }
      }
    };

    const t = setTimeout(() => void poll(), 6_000);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [pendingBaseBurnForRelay, destTxHash, needsManualStellarClaim, toAsset, stellarWallet, refreshStellarBalances]);

  // Auto-poll Stellar -> BSC USDC settlement via LI.FI Across
  useEffect(() => {
    if (!pendingBscSettle || destTxHash) return;
    let cancelled = false;
    let attempts = 0;

    const pollBsc = async () => {
      attempts += 1;
      try {
        const res = await fetch('/api/cctp/settle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            txHash: pendingBscSettle.txHash,
            ...(pendingBscSettle.signedIntent ? { signedIntent: pendingBscSettle.signedIntent } : {}),
          }),
        });
        const d = (await res.json()) as {
          state?: string;
          settlementTxHash?: string;
          stockExplorerUrl?: string;
          note?: string;
          error?: string;
        };
        if (cancelled) return;
        if (d.state === 'SETTLED' || d.state === 'REFUNDED') {
          setDestTxHash(d.settlementTxHash || 'done');
          setDestTxUrl(d.stockExplorerUrl || null);
          setStatusMsg(d.note || 'Delivered USDC to your BNB Chain wallet!');
          return;
        }
        if ((d.state === 'WAITING_FOR_CIRCLE' || d.state === 'SETTLING') && attempts < 28) {
          setStatusMsg(d.note || `Bridging Circle CCTP V2 → BNB Chain (${attempts}/28)…`);
          setTimeout(() => void pollBsc(), 8_000);
          return;
        }
        if (d.error) setError(d.error);
      } catch {
        if (!cancelled && attempts < 28) setTimeout(() => void pollBsc(), 8_000);
      }
    };

    const t = setTimeout(() => void pollBsc(), 6_000);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [pendingBscSettle, destTxHash]);

  function handleFlip() {
    setError(null);
    setStatusMsg(null);
    setExactBaseUsdcRaw(null);
    if (fromChain === 'stellar') {
      setFromChain('base');
      setFromAsset('USDC');
      setToChain('stellar');
      setToAsset(fromAsset);
      setAmountStr(baseUsdcFormatted > 0 ? String(Number(baseUsdcFormatted.toFixed(4))) : '5');
      setRecipient(stellarWallet?.publicKey ?? '');
    } else {
      setFromChain('stellar');
      setFromAsset(toAsset);
      setToChain('base');
      setToAsset('USDC');
      setAmountStr(toAsset === 'XLM' ? '25' : '5');
      setRecipient(evmAddress ?? '');
    }
  }

  function handlePercentage(pct: 0.5 | 1) {
    setError(null);
    if (fromChain === 'stellar') {
      const avail = fromAsset === 'XLM' ? Math.max(0, stellarBalances.xlm - 1.5) : stellarBalances.usdc;
      if (avail <= 0) return;
      const val = avail * pct;
      setAmountStr(val.toFixed(fromAsset === 'XLM' ? 2 : 4));
      setExactBaseUsdcRaw(null);
    } else if (typeof baseUsdcRaw === 'bigint' && baseUsdcRaw > 0n) {
      const target = pct === 1 ? baseUsdcRaw : baseUsdcRaw / 2n;
      setAmountStr(Number(formatUnits(target, 6)).toString());
      setExactBaseUsdcRaw(target.toString());
    }
  }

  async function executeSwap() {
    setError(null);
    setStatusMsg(null);
    setSourceTxHash(null);
    setSourceTxUrl(null);
    setDestTxHash(null);
    setDestTxUrl(null);
    setPendingBaseBurnForRelay(null);
    setPendingBscSettle(null);
    setNeedsManualStellarClaim(false);
    setRelayedUsdcAmt(null);
    setXlmSwapUrl(null);

    if (validAmt <= 0) {
      setError('Enter a valid amount to swap.');
      return;
    }

    // ─── PATH 1: BASE USDC -> STELLAR (USDC or XLM) ───
    if (fromChain === 'base') {
      if (!recipientCheck?.valid) {
        setError('Enter a valid Stellar G… or M… recipient address.');
        return;
      }
      if (!evmConnected || !evmAddress) {
        if (openConnectModal) openConnectModal();
        else setError('Connect your Base wallet first.');
        return;
      }
      if (validAmt < 1) {
        setError('Minimum Base → Stellar USDC swap is 1.00 USDC.');
        return;
      }
      setBusy(true);
      try {
        if (evmChainId !== base.id) {
          setStatusMsg('Switching wallet to Base Mainnet (8453)…');
          await switchChainAsync({ chainId: base.id });
        }
        setStatusMsg('Building 1-click Base USDC → Stellar Circle CCTP V2 burn…');
        const buildRes = await fetch('/api/cctp/reverse-build', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ticker: 'USDC',
            shares: validAmt,
            stockAmountRaw: exactBaseUsdcRaw ?? undefined,
            senderEvmAddress: evmAddress,
            stellarRecipient: recipient.trim(),
          }),
        });
        const built = (await buildRes.json()) as {
          ok?: boolean;
          transactions?: Array<{ kind: string; label: string; to: Address; data: Hex }>;
          error?: string;
        };
        if (!buildRes.ok || !built.ok || !built.transactions?.length) {
          throw new Error(built.error || 'Could not build Base USDC bridge transaction.');
        }

        let burnHash = '';
        let batched5792 = false;
        let pendingHashless = false;

        if (built.transactions.length > 1 && walletClient) {
          try {
            setStatusMsg('Confirm 1-click Base USDC swap in wallet…');
            const batchRes = (await (walletClient as unknown as {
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

            const batchId = typeof batchRes === 'string' ? batchRes : batchRes?.id;
            if (batchId) {
              batched5792 = true;
              setStatusMsg('Confirming Base Mainnet batch…');
              let confirmed = false;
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
                const num = typeof st?.status === 'number' ? st.status : Number(st?.status);
                if (st?.status === 'FAILED' || (Number.isFinite(num) && num >= 400)) {
                  throw new Error('Base batch transaction reverted on-chain.');
                }
                if ((st?.status === 'CONFIRMED' || num === 200) && st.receipts?.length) {
                  const last = st.receipts[st.receipts.length - 1];
                  if (last?.status && last.status !== '0x1' && last.status !== 'success') {
                    throw new Error('Base CCTP burn reverted inside batch.');
                  }
                  burnHash = last?.transactionHash ?? '';
                  confirmed = true;
                  break;
                }
              }
              if (!confirmed) pendingHashless = true;
            }
          } catch (batchErr) {
            const errObj = batchErr as { code?: number; message?: string; shortMessage?: string };
            const msg = `${errObj?.shortMessage || ''} ${errObj?.message || ''}`;
            if (
              batched5792 ||
              errObj?.code === 4001 ||
              /user rejected|user denied|cancelled|canceled|rejected the request/i.test(msg)
            ) {
              throw batchErr;
            }
            batched5792 = false;
          }
        }

        if (pendingHashless) {
          setStatusMsg(
            'Batch submitted to your Base wallet and confirming on-chain. Check wallet activity before retrying.'
          );
          await Promise.all([refetchBaseUsdc(), refetchBaseEth()]);
          return;
        }

        if (!batched5792) {
          for (const tx of built.transactions) {
            setStatusMsg(`Confirm in wallet: ${tx.label}`);
            const hash = await sendTransactionAsync({ chainId: base.id, to: tx.to, data: tx.data });
            if (tx.kind === 'atomic_sell') burnHash = hash;
            setStatusMsg('Confirming on Base Mainnet…');
            if (basePublicClient) {
              const receipt = await basePublicClient.waitForTransactionReceipt({ hash });
              if (receipt.status !== 'success') throw new Error(`Base tx reverted (${hash.slice(0, 10)}…).`);
            }
          }
        }

        if (!burnHash) throw new Error('Base USDC burn confirmed, but transaction hash was unavailable.');

        setSourceTxHash(burnHash);
        setSourceTxUrl(`https://basescan.org/tx/${burnHash}`);
        setPendingBaseBurnForRelay(burnHash);
        setStatusMsg('Burned USDC on Base! Auto-delivering to your Stellar wallet (~20–45s)…');
        await Promise.all([refetchBaseUsdc(), refetchBaseEth()]);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Base swap failed or was cancelled.';
        setError(msg.length > 220 ? `${msg.slice(0, 220)}…` : msg);
      } finally {
        setBusy(false);
      }
      return;
    }

    // ─── PATH 2: STELLAR -> STELLAR (Direct Native SDEX XLM <-> USDC) ───
    if (!stellarWallet) {
      await connectFreighter();
      return;
    }

    if (toChain === 'stellar') {
      setBusy(true);
      try {
        if (fromAsset === 'XLM') {
          setStatusMsg('Sign in Freighter to swap XLM → Circle USDC on Stellar SDEX…');
          const res = await swapXlmToMainnetUsdcViaSdex(stellarWallet, validAmt);
          setSourceTxHash(res.hash);
          setSourceTxUrl(`https://stellar.expert/explorer/public/tx/${res.hash}`);
          setDestTxHash(res.hash);
          setStatusMsg(`Swapped ${validAmt} XLM → ${res.receivedUsdc.toFixed(4)} native USDC on Stellar!`);
        } else {
          setStatusMsg('Sign in Freighter to swap Circle USDC → native XLM on Stellar SDEX…');
          const res = await swapMainnetUsdcToXlmViaSdex(stellarWallet, validAmt);
          setSourceTxHash(res.hash);
          setSourceTxUrl(`https://stellar.expert/explorer/public/tx/${res.hash}`);
          setDestTxHash(res.hash);
          setStatusMsg(`Swapped ${validAmt} USDC → ${res.receivedXlm.toFixed(2)} native XLM on Stellar!`);
        }
        await refreshStellarBalances(stellarWallet.publicKey);
      } catch (e) {
        setError(explainSorobanError(e, 'cctp'));
      } finally {
        setBusy(false);
      }
      return;
    }

    // ─── PATH 3: STELLAR (USDC or XLM) -> BASE / BINANCE (BSC) / SOLANA (USDC) ───
    if (!recipientCheck?.valid) {
      setError(`Enter a valid ${CHAIN_LABELS[toChain]} destination wallet address.`);
      return;
    }
    if (fromAsset === 'USDC' && stellarBalances.usdc < validAmt) {
      setError(`Insufficient Stellar USDC (${stellarBalances.usdc.toFixed(4)} available).`);
      return;
    }
    if (isMainnetMode() && fromAsset === 'XLM' && stellarBalances.xlm < validAmt + 0.5) {
      setError(
        `Insufficient Stellar XLM (${stellarBalances.xlm.toFixed(2)} XLM available; need ${(validAmt + 0.5).toFixed(2)} XLM including 0.50 XLM reserve for network fees).`
      );
      return;
    }
    if (toChain === 'solana' && !recipientCheck.usdcTokenAccount) {
      setError(
        'This Solana wallet has no USDC token account (ATA) yet. Initialize/hold USDC once in Phantom before bridging.'
      );
      return;
    }
    if (toChain === 'bsc' && (!settlerInfo?.baseAutoSettleReady || !settlerInfo.baseSettlerAddress)) {
      setError('Binance (BSC) bridge relayer is temporarily unavailable; try Base or Solana.');
      return;
    }

    setBusy(true);
    try {
      const mainnet = isMainnetMode();
      const rpcUrl = getRpcUrl();
      const networkPassphrase = getNetworkPassphrase();
      const cctpEntryId =
        process.env.NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID ||
        (mainnet
          ? STELLAR_MAINNET.parallaxCctpEntryContractId!
          : STELLAR_TESTNET.parallaxCctpEntryContractId!);
      const cctpClient = new ParallaxCctpClient({ contractId: cctpEntryId, rpcUrl, networkPassphrase });

      const spec = DESTINATION_NETWORKS[toChain];
      const deadlineSec = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const minRequiredUsd = toChain === 'solana' ? 1.7 : 1.0;
      const minRequiredStroops = toChain === 'solana' ? 17_000_000n : 10_000_000n;
      const deliveryRecipient32 =
        toChain === 'solana'
          ? encodeSolanaRecipient32(recipientCheck.usdcTokenAccount!)
          : encodeEvmRecipient32(recipient.trim());
      const mintRecipient32 =
        toChain === 'bsc'
          ? encodeEvmRecipient32(settlerInfo!.baseSettlerAddress!)
          : deliveryRecipient32;

      // Use live Circle Iris forwardFee with safe headroom ($0.08 Base/BSC, $0.14 Solana) so forwarding never stalls!
      const liveForwardUsd = Math.max(
        toChain === 'solana' ? 0.14 : 0.08,
        quote?.forwardFeeUsd ?? (toChain === 'solana' ? 0.14 : 0.08)
      );
      const forwardFeeStroops = BigInt(Math.round(liveForwardUsd * 1e7));
      const maxWrapperFeeStroops = BigInt(Math.max(5_000_000, Math.round(((quote?.totalFeeUsd ?? 0.5) + 0.5) * 1e7)));

      let signedIntentProof: { message: string; signatureBase64: string; signerAddress: string } | null = null;
      let prepared: Awaited<ReturnType<ParallaxCctpClient['prepareBuyStockCrossChainTx']>>;

      if (mainnet) {
        if (fromAsset === 'XLM') {
          const xlmStroops = BigInt(Math.round(validAmt * 1e7));
          let estimatedUsdcStroops = 0n;
          try {
            estimatedUsdcStroops = await estimateAquariusXlmToUsdc({
              rpcUrl,
              networkPassphrase,
              xlmStroops,
              sourceAccount: stellarWallet.publicKey,
            });
          } catch {
            estimatedUsdcStroops = 0n;
          }
          if (estimatedUsdcStroops <= 0n) {
            if (
              typeof quote?.xlmPriceUsd === 'number' &&
              Number.isFinite(quote.xlmPriceUsd) &&
              quote.xlmPriceUsd > 0 &&
              quote.xlmPriceSource !== 'fallback'
            ) {
              estimatedUsdcStroops = BigInt(Math.floor(validAmt * quote.xlmPriceUsd * 1e7));
            }
          }
          if (estimatedUsdcStroops <= 0n) {
            throw new Error(
              'Unable to fetch live Aquarius XLM/USDC quote right now — please wait a moment and retry.'
            );
          }
          const minUsdcOutStroops = (estimatedUsdcStroops * 98n) / 100n;
          if (minUsdcOutStroops < minRequiredStroops) {
            const estMinUsd = (Number(minUsdcOutStroops) / 1e7).toFixed(2);
            throw new Error(
              `Minimum Stellar → ${CHAIN_LABELS[toChain]} swap after 2% slippage is $${minRequiredUsd.toFixed(2)} USDC (estimated min: $${estMinUsd} USDC). Increase your XLM amount.`
            );
          }

          const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;
          setStatusMsg(`Confirm in Freighter → Swapping XLM & bridging USDC to ${CHAIN_LABELS[toChain]}…`);
          prepared = await cctpClient.prepareBuyStockCrossChainWithXlmTx({
            user: stellarWallet.publicKey,
            xlmAmountStroops: xlmStroops,
            minUsdcOutStroops,
            destinationDomain: spec.cctpDomain,
            routeMode: spec.routeModeEnum,
            mintRecipient32,
            deliveryRecipient32,
            ticker: 'USDC',
            minSharesWad: 1n,
            maxFeeStroops: forwardFeeStroops,
            maxWrapperFeeStroops,
            minFinalityThreshold: 1000,
            approvalExpirationLedger: latestLedger + 60,
            deadlineSec,
            // Always use contract-intermediated atomic swap+burn for live Mainnet XLM:
            // prevents Soroban Unauthorized auth drift when live Aquarius reserves move
            // between Freighter simulation and ledger inclusion.
            useContractSwap: true,
          });
        } else {
          const rawStroops = BigInt(Math.floor(validAmt * 1e7));
          const usdcStroopsToSpend = (rawStroops / 10n) * 10n;
          if (usdcStroopsToSpend < minRequiredStroops) {
            throw new Error(
              `Minimum Stellar → ${CHAIN_LABELS[toChain]} USDC swap is $${minRequiredUsd.toFixed(2)} USDC (covers Circle CCTP V2 forward fee).`
            );
          }

          const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;
          setStatusMsg(`Confirm in Freighter → Bridging USDC to ${CHAIN_LABELS[toChain]}…`);
          prepared = await cctpClient.prepareBuyStockCrossChainV2Tx({
            user: stellarWallet.publicKey,
            amountStroops: usdcStroopsToSpend,
            destinationDomain: spec.cctpDomain,
            routeMode: spec.routeModeEnum,
            mintRecipient32,
            deliveryRecipient32,
            ticker: 'USDC',
            minSharesWad: 1n,
            maxFeeStroops: forwardFeeStroops,
            maxWrapperFeeStroops,
            minFinalityThreshold: 1000,
            approvalExpirationLedger: latestLedger + 60,
            deadlineSec,
          });
        }
      } else {
        let usdcStroopsToSpend: bigint;
        if (fromAsset === 'XLM') {
          setStatusMsg('1/2 · Sign in Freighter to swap XLM → Circle USDC on Stellar SDEX…');
          const sdex = await swapXlmToMainnetUsdcViaSdex(stellarWallet, validAmt);
          usdcStroopsToSpend = sdex.receivedUsdcStroops;
        } else {
          const rawStroops = BigInt(Math.floor(validAmt * 1e7));
          usdcStroopsToSpend = (rawStroops / 10n) * 10n;
        }

        if (usdcStroopsToSpend < minRequiredStroops) {
          throw new Error(
            `Minimum Stellar → ${CHAIN_LABELS[toChain]} USDC swap is $${minRequiredUsd.toFixed(2)} USDC (covers Circle CCTP V2 forward fee).`
          );
        }

        if (toChain === 'bsc') {
          setStatusMsg('Sign BNB Chain recipient delivery intent in Freighter…');
          const intentMessage = buildDeliveryIntentMessage({
            user: stellarWallet.publicKey,
            ticker: 'USDC',
            destinationDomain: 6,
            recipient: recipient.trim(),
            amountStroops: usdcStroopsToSpend.toString(),
            deadlineSec: deadlineSec.toString(),
          });
          const sig = await signStellarMessageSep53(intentMessage, stellarWallet);
          const intentRes = await fetch('/api/cctp/intent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: intentMessage,
              signatureBase64: sig.signatureBase64,
              signerAddress: sig.signerAddress,
            }),
          });
          const ij = (await intentRes.json()) as { ok?: boolean; error?: string };
          if (!intentRes.ok || !ij.ok) {
            throw new Error(ij.error || 'Could not register BNB Chain delivery intent.');
          }
          signedIntentProof = {
            message: intentMessage,
            signatureBase64: sig.signatureBase64,
            signerAddress: sig.signerAddress,
          };
        }

        const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;
        setStatusMsg(`Confirm USDC bridge to ${CHAIN_LABELS[toChain]} in Freighter…`);
        prepared = await cctpClient.prepareBuyStockCrossChainTx({
          user: stellarWallet.publicKey,
          amountStroops: usdcStroopsToSpend,
          destinationDomain: spec.cctpDomain,
          routeMode: spec.routeModeEnum,
          mintRecipient32,
          ticker: 'USDC',
          minSharesWad: 1n,
          maxFeeStroops: forwardFeeStroops,
          maxWrapperFeeStroops,
          minFinalityThreshold: 1000,
          approvalExpirationLedger: latestLedger + 60,
          deadlineSec,
        });
      }

      const signedXdr = await signStellarTransactionXdr(prepared.toXDR(), stellarWallet);
      const server = new rpc.Server(rpcUrl);
      const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signedXdr, networkPassphrase));
      if (sent.status === 'ERROR') {
        throw new Error(explainSorobanError(JSON.stringify(sent.errorResult ?? sent), 'cctp'));
      }
      const polled = await server.pollTransaction(sent.hash, { attempts: 20 });
      if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
        throw new Error(explainSorobanError(`Transaction ${sent.hash}: ${polled.status}`, 'cctp'));
      }

      setSourceTxHash(sent.hash);
      setSourceTxUrl(`https://stellar.expert/explorer/${mainnet ? 'public' : 'testnet'}/tx/${sent.hash}`);

      if (toChain === 'bsc' && (mainnet || signedIntentProof)) {
        setPendingBscSettle({
          txHash: sent.hash,
          signedIntent: mainnet ? null : signedIntentProof,
        });
        setStatusMsg('Stellar burn confirmed! Bridging Circle CCTP V2 → BNB Chain USDC (~90s)…');
      } else {
        setStatusMsg(
          `Confirmed on Stellar! Circle CCTP V2 is delivering native USDC directly to your ${CHAIN_LABELS[toChain]} wallet (~${spec.estimatedSeconds}s).`
        );
      }

      await refreshStellarBalances(stellarWallet.publicKey);
    } catch (e) {
      setError(explainSorobanError(e, 'cctp'));
    } finally {
      setBusy(false);
    }
  }

  async function finishManualStellarClaim() {
    if (!pendingBaseBurnForRelay) return;
    setError(null);
    if (!stellarWallet) {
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
            txHash: pendingBaseBurnForRelay,
            sourceDomain: 6,
            callerStellarAddress: stellarWallet.publicKey,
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
        setStatusMsg('Circle attestation still pending — click Finish again in ~15 seconds.');
        return;
      }
      if (!resp.data.ok || !resp.data.xdr) throw new Error(resp.data.error || 'Claim preparation failed.');
      if (resp.data.step === 'TRUSTLINE_FIRST') {
        setStatusMsg('Sign in Freighter to add Circle USDC trustline…');
        const sTrust = await signStellarTransactionXdr(resp.data.xdr, stellarWallet);
        const sentT = await server.sendTransaction(TransactionBuilder.fromXDR(sTrust, passphrase));
        if (sentT.status === 'ERROR') throw new Error('USDC trustline failed.');
        await server.pollTransaction(sentT.hash, { attempts: 18 });
        resp = await postClaim(false);
        if (!resp.data.ok || !resp.data.xdr) throw new Error(resp.data.error || 'Claim failed.');
      }
      setStatusMsg('Sign in Freighter to finish Circle CctpForwarder::mint_and_forward…');
      const sMint = await signStellarTransactionXdr(resp.data.xdr, stellarWallet);
      const sentM = await server.sendTransaction(TransactionBuilder.fromXDR(sMint, passphrase));
      if (sentM.status === 'ERROR') throw new Error('Stellar mint_and_forward failed.');
      const polled = await server.pollTransaction(sentM.hash, { attempts: 20 });
      if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Status: ${polled.status}`);
      setDestTxHash(sentM.hash);
      setDestTxUrl(`https://stellar.expert/explorer/public/tx/${sentM.hash}`);
      setNeedsManualStellarClaim(false);
      if (typeof resp.data.amountUsdc === 'number') setRelayedUsdcAmt(resp.data.amountUsdc);
      setStatusMsg('Delivered native USDC directly to your Stellar wallet!');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Manual Stellar claim failed.');
    } finally {
      setClaimingStellar(false);
    }
  }

  async function convertDeliveredUsdcToXlm() {
    setError(null);
    if (!stellarWallet) {
      await connectFreighter();
      return;
    }
    const trimmedRec = recipient.trim();
    if (StrKey.isValidEd25519PublicKey(trimmedRec) && stellarWallet.publicKey !== trimmedRec) {
      setError(`Switch Freighter to ${trimmedRec.slice(0, 6)}…${trimmedRec.slice(-4)} to convert delivered USDC to XLM.`);
      return;
    }
    const amt = relayedUsdcAmt ?? quote?.netUsdcBridged ?? 0;
    if (amt <= 0.05) {
      setError('Delivered USDC amount is too small to swap.');
      return;
    }
    setConvertingXlm(true);
    try {
      setStatusMsg('Sign in Freighter to convert delivered USDC → native XLM on Stellar SDEX…');
      const res = await swapMainnetUsdcToXlmViaSdex(stellarWallet, Number((amt * 0.999).toFixed(6)));
      setXlmSwapUrl(`https://stellar.expert/explorer/public/tx/${res.hash}`);
      setStatusMsg(`Converted to ~${res.receivedXlm.toFixed(2)} native XLM in your Stellar wallet!`);
      await refreshStellarBalances(stellarWallet.publicKey);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Stellar SDEX conversion failed.');
    } finally {
      setConvertingXlm(false);
    }
  }

  const fromConnected = fromChain === 'stellar' ? Boolean(stellarWallet) : Boolean(evmConnected && evmAddress);
  const needsRecipient = !(fromChain === 'stellar' && toChain === 'stellar');
  const toChainOptions: ToChain[] = fromChain === 'stellar' ? ['base', 'bsc', 'solana', 'stellar'] : ['stellar'];

  const ctaLabel = !fromConnected
    ? fromChain === 'stellar'
      ? 'Connect Stellar Wallet'
      : 'Connect Base Wallet'
    : fromChain === 'stellar' && toChain === 'stellar'
      ? `Swap ${fromAsset} → ${toAsset} on Stellar`
      : `Swap ${fromAsset} → ${CHAIN_LABELS[toChain]} ${toAsset}`;

  return (
    <div ref={swapRef} className="mx-auto w-[min(480px,calc(100%-24px))] py-12">
      <section data-swap="card" className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)] space-y-4">
        {/* Clean Xebra-style Header */}
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">Swap</h1>
          <span className="rounded-full border border-rule bg-paper px-2.5 py-1 font-mono text-[11px] font-medium text-graphite">
            USDC · XLM
          </span>
        </div>

        {/* Source Wallet Bar */}
        <div className="flex items-center gap-2">
          {fromChain === 'stellar' ? (
            stellarWallet ? (
              <>
                <span className="inline-flex flex-1 items-center gap-1.5 truncate rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-[11px] text-ink">
                  <StellarLogo className="size-3.5 shrink-0" />
                  <span className="truncate">
                    {stellarWallet.publicKey.slice(0, 5)}…{stellarWallet.publicKey.slice(-4)} ·{' '}
                    {stellarBalances.xlm.toFixed(1)} XLM · {stellarBalances.usdc.toFixed(2)} USDC
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void refreshStellarBalances(stellarWallet.publicKey)}
                  className="grid size-8 shrink-0 place-items-center rounded-xl border border-rule bg-paper text-graphite hover:text-ink"
                  title="Refresh Stellar balances"
                >
                  <RefreshCw className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={disconnectStellar}
                  className="text-[11px] text-graphite hover:text-gross"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={stellarBusy}
                onClick={() => void connectFreighter()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rule bg-paper px-3 py-2.5 text-xs font-semibold text-ink hover:border-net disabled:opacity-50"
              >
                <Wallet className="size-3.5" />
                <span>Connect Stellar Wallet (Freighter)</span>
              </button>
            )
          ) : evmConnected && evmAddress ? (
            <>
              <span className="inline-flex flex-1 items-center gap-1.5 truncate rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-[11px] text-ink">
                <BaseLogo className="size-3.5 shrink-0" />
                <span className="truncate">
                  {evmAddress.slice(0, 6)}…{evmAddress.slice(-4)} · {baseUsdcFormatted.toFixed(2)} USDC ·{' '}
                  {baseEthBal ? Number(baseEthBal.formatted).toFixed(4) : '0.0000'} ETH
                </span>
              </span>
              <button
                type="button"
                onClick={() => void Promise.all([refetchBaseUsdc(), refetchBaseEth()])}
                className="grid size-8 shrink-0 place-items-center rounded-xl border border-rule bg-paper text-graphite hover:text-ink"
                title="Refresh Base balances"
              >
                <RefreshCw className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => disconnectEvm()}
                className="text-[11px] text-graphite hover:text-gross"
              >
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => openConnectModal?.()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rule bg-paper px-3 py-2.5 text-xs font-semibold text-ink hover:border-net"
            >
              <BaseLogo className="size-4" />
              <span>Connect Base Wallet</span>
            </button>
          )}
        </div>

        {/* FROM CARD */}
        <div data-swap="from-box" className="rounded-2xl border border-rule bg-paper p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-graphite">From</span>
            <div className="inline-flex rounded-lg border border-rule bg-paper-3 p-0.5 text-[11px] font-semibold">
              {(['stellar', 'base'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setExactBaseUsdcRaw(null);
                    setFromChain(ch);
                    if (ch === 'base') {
                      setFromAsset('USDC');
                      setToChain('stellar');
                      setToAsset('XLM');
                      setAmountStr(baseUsdcFormatted > 0 ? String(Number(baseUsdcFormatted.toFixed(4))) : '5');
                    } else {
                      setToChain('base');
                      setToAsset('USDC');
                    }
                  }}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                    fromChain === ch ? 'bg-ink text-paper' : 'text-graphite hover:text-ink'
                  }`}
                >
                  <ChainIcon chain={ch} className="size-3.5" />
                  <span>{ch === 'stellar' ? 'Stellar' : 'Base'}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="number"
              min="0"
              step="any"
              value={amountStr}
              onChange={(e) => {
                setExactBaseUsdcRaw(null);
                setAmountStr(e.target.value);
              }}
              placeholder="0.00"
              className="num w-full bg-transparent font-mono text-2xl font-semibold text-ink outline-none"
            />
            <div className="inline-flex shrink-0 rounded-xl border border-rule bg-paper-3 p-0.5 text-xs font-semibold">
              {(fromChain === 'stellar' ? (['XLM', 'USDC'] as const) : (['USDC'] as const)).map((asset) => (
                <button
                  key={asset}
                  type="button"
                  onClick={() => {
                    setExactBaseUsdcRaw(null);
                    setFromAsset(asset);
                    setAmountStr(asset === 'XLM' ? '25' : '5');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
                    fromAsset === asset ? 'bg-net text-white' : 'text-graphite hover:text-ink'
                  }`}
                >
                  {asset === 'USDC' ? <UsdcLogo className="size-3.5" /> : <StellarLogo className="size-3.5" />}
                  <span>{asset}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-graphite">
            <span className="num font-mono">
              {quote ? `≈ $${quote.grossUsd.toFixed(2)}` : ''}
            </span>
            {fromConnected && (
              <div className="flex items-center gap-1.5 font-mono">
                <button
                  type="button"
                  onClick={() => handlePercentage(0.5)}
                  className="rounded bg-paper-2 px-1.5 py-0.5 hover:text-ink"
                >
                  50%
                </button>
                <button
                  type="button"
                  onClick={() => handlePercentage(1)}
                  className="rounded bg-net/15 px-1.5 py-0.5 font-semibold text-net hover:bg-net/25"
                >
                  Max
                </button>
              </div>
            )}
          </div>
        </div>

        {/* FLIP BUTTON */}
        <div className="-my-2 flex justify-center relative z-10">
          <button
            type="button"
            onClick={() => {
              animateFlip();
              handleFlip();
            }}
            title="Flip swap direction"
            className="grid size-9 place-items-center rounded-full border border-rule bg-paper-3 text-ink shadow-sm transition hover:border-net hover:text-net"
          >
            <span ref={flipIconRef} className="inline-flex">
              <ArrowDownUp className="size-4" />
            </span>
          </button>
        </div>

        {/* TO CARD */}
        <div data-swap="to-box" className="rounded-2xl border border-rule bg-paper p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-graphite">To</span>
            <div className="flex flex-wrap gap-1">
              {toChainOptions.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setToChain(ch);
                    if (ch !== 'stellar') setToAsset('USDC');
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                    toChain === ch
                      ? 'border-net bg-net/15 text-net'
                      : 'border-rule bg-paper-3 text-graphite hover:text-ink'
                  }`}
                >
                  <ChainIcon chain={ch} className="size-3.5" />
                  <span>{ch === 'bsc' ? 'BSC' : CHAIN_LABELS[ch]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="num font-mono text-2xl font-semibold text-net">
              {quoteLoading ? (
                <span className="inline-flex items-center gap-1.5 text-base text-graphite">
                  <Loader2 className="size-4 animate-spin" /> Quoting…
                </span>
              ) : quote ? (
                quote.estimatedReceiveAmount.toFixed(toAsset === 'XLM' ? 2 : 4)
              ) : (
                '0.00'
              )}
            </div>

            <div className="inline-flex shrink-0 rounded-xl border border-rule bg-paper-3 p-0.5 text-xs font-semibold">
              {(toChain === 'stellar' && fromChain === 'base'
                ? (['USDC', 'XLM'] as const)
                : ([toAsset] as const)
              ).map((asset) => (
                <button
                  key={asset}
                  type="button"
                  onClick={() => setToAsset(asset)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
                    toAsset === asset ? 'bg-net text-white' : 'text-graphite hover:text-ink'
                  }`}
                >
                  {asset === 'USDC' ? <UsdcLogo className="size-3.5" /> : <StellarLogo className="size-3.5" />}
                  <span>{asset}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* RECIPIENT WALLET */}
        {needsRecipient && (
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-graphite">
                Recipient {CHAIN_LABELS[toChain]} Wallet
              </label>
              {toChain === 'solana' && (
                <button
                  type="button"
                  onClick={() =>
                    void connectSolanaWalletAddress()
                      .then((pub) => setRecipient(pub))
                      .catch((e) => setError(e instanceof Error ? e.message : 'Phantom not detected.'))
                  }
                  className="text-[11px] font-semibold text-net hover:underline"
                >
                  Connect Phantom
                </button>
              )}
              {(toChain === 'base' || toChain === 'bsc') && evmAddress && recipient.trim() !== evmAddress && (
                <button
                  type="button"
                  onClick={() => setRecipient(evmAddress)}
                  className="text-[11px] font-semibold text-net hover:underline"
                >
                  Use connected
                </button>
              )}
              {toChain === 'stellar' && stellarWallet?.publicKey && recipient.trim() !== stellarWallet.publicKey && (
                <button
                  type="button"
                  onClick={() => setRecipient(stellarWallet.publicKey)}
                  className="text-[11px] font-semibold text-net hover:underline"
                >
                  Use connected
                </button>
              )}
            </div>
            <input
              type="text"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder={
                toChain === 'solana'
                  ? 'Solana Base58 wallet address'
                  : toChain === 'stellar'
                    ? 'G... (Stellar wallet address)'
                    : '0x... (Base / BNB Chain wallet address)'
              }
              className="w-full rounded-xl border border-rule bg-paper px-3 py-2.5 font-mono text-xs text-ink outline-none focus:border-net"
            />
            {checkingRecipient && <p className="mt-1 text-[11px] text-graphite">Checking wallet…</p>}
            {recipientCheck && !checkingRecipient && (
              <p className={`mt-1 text-[11px] ${recipientCheck.valid ? 'text-net' : 'text-gross'}`}>
                {recipientCheck.valid ? `✓ ${recipientCheck.note}` : `✗ ${recipientCheck.error}`}
              </p>
            )}
          </div>
        )}

        {/* COMPACT RATE / FEE STRIP */}
        {quote && (
          <div className="rounded-xl border border-rule bg-paper px-3.5 py-2.5 text-xs space-y-1">
            {(fromAsset === 'XLM' || toAsset === 'XLM') && (
              <div className="flex items-center justify-between">
                <span className="text-graphite">Live XLM Rate</span>
                <span className="num font-mono text-ink">1 XLM ≈ ${quote.xlmPriceUsd.toFixed(4)}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-graphite">Est. Time &amp; Fee</span>
              <span className="num font-mono text-ink">
                ~{quote.estimatedSeconds}s · ${quote.totalFeeUsd.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-graphite">Route</span>
              <span className="truncate max-w-[240px] font-mono text-[11px] text-net">
                {fromChain === 'stellar' && toChain === 'stellar'
                  ? 'Stellar Native SDEX'
                  : fromChain === 'base'
                    ? 'Circle CCTP V2 → CctpForwarder'
                    : toChain === 'bsc'
                      ? 'Circle CCTP V2 → Across (BSC)'
                      : `Circle CCTP V2 → ${CHAIN_LABELS[toChain]}`}
              </span>
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-gross/30 bg-gross/10 p-3 text-xs text-gross">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {statusMsg && (
          <div className="rounded-xl border border-net/40 bg-net/10 p-3 text-xs text-ink space-y-2">
            <div className="flex items-center gap-1.5 font-medium">
              {busy || (pendingBaseBurnForRelay && !destTxHash && !needsManualStellarClaim) || (pendingBscSettle && !destTxHash) ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-net" />
              ) : (
                <CheckCircle2 className="size-3.5 shrink-0 text-net" />
              )}
              <span>{statusMsg}</span>
            </div>
            <div className="flex flex-wrap gap-3 font-mono text-[11px]">
              {sourceTxUrl && (
                <a href={sourceTxUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-net underline">
                  Source Tx <ExternalLink className="size-3" />
                </a>
              )}
              {destTxUrl && (
                <a href={destTxUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-net underline">
                  Delivery Tx <ExternalLink className="size-3" />
                </a>
              )}
              {xlmSwapUrl && (
                <a href={xlmSwapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-net underline">
                  Stellar XLM Swap <ExternalLink className="size-3" />
                </a>
              )}
            </div>

            {needsManualStellarClaim && !destTxHash && (
              <button
                type="button"
                disabled={claimingStellar}
                onClick={() => void finishManualStellarClaim()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-ink px-3 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
              >
                {claimingStellar ? <Loader2 className="size-3.5 animate-spin" /> : null}
                <span>{stellarWallet ? 'Finish & Mint USDC on Stellar' : 'Connect Freighter to Finish'}</span>
              </button>
            )}

            {fromChain === 'base' && destTxHash && toAsset === 'XLM' && !xlmSwapUrl && (
              <button
                type="button"
                disabled={convertingXlm}
                onClick={() => void convertDeliveredUsdcToXlm()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-net px-3 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {convertingXlm ? <Loader2 className="size-3.5 animate-spin" /> : <StellarLogo className="size-3.5" />}
                <span>{convertingXlm ? 'Converting on Stellar SDEX…' : 'Convert Delivered USDC → Native XLM'}</span>
              </button>
            )}
          </div>
        )}

        {/* PRIMARY SWAP CTA */}
        <button
          type="button"
          disabled={
            busy ||
            (fromConnected && (validAmt <= 0 || (needsRecipient && !recipientCheck?.valid)))
          }
          onClick={() => {
            if (!fromConnected) {
              if (fromChain === 'stellar') void connectFreighter();
              else openConnectModal?.();
              return;
            }
            void executeSwap();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              <span>Swapping…</span>
            </>
          ) : (
            <>
              <span>{ctaLabel}</span>
              <ArrowRight className="size-4" />
            </>
          )}
        </button>

        <div className="flex items-center justify-between pt-1 text-[11px] text-graphite">
          <span>Non-custodial · Circle CCTP V2</span>
          <Link href="/app/claim" className="hover:text-net hover:underline">
            Track / Claim Tx →
          </Link>
        </div>
      </section>
    </div>
  );
}
