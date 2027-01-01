'use client';

import { useEffect, useMemo, useState } from 'react';
import { useAccount, useConnect } from 'wagmi';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Sparkles,
  AlertTriangle,
  Wallet,
} from 'lucide-react';
import {
  BASE_VERIFIED_STOCKS,
  DESTINATION_NETWORKS,
  FLAGSHIP_STOCK_TICKERS,
  ROBINHOOD_CHAIN_SPEC,
  STELLAR_MAINNET,
  STELLAR_TESTNET,
  computeCrossChainStockQuote,
  encodeEvmRecipient32,
  encodeSolanaRecipient32,
  type CrossChainQuoteBreakdown,
  type DestinationNetworkId,
  type FlagshipStockTicker,
} from '@parallax/registry';
import {
  buildRobinhoodConnectUrl,
  isRobinhoodConnectConfigured,
} from '@/lib/robinhoodConnect';
import {
  ParallaxCctpClient,
  ParallaxRouterClient,
  estimateAquariusXlmToUsdc,
} from '@parallaxtoken/stellar-sdk';
import { TransactionBuilder, rpc, scValToNative } from '@stellar/stellar-sdk';
import {
  getNetworkPassphrase,
  getRpcUrl,
  isMainnetMode,
  signStellarMessageSep53,
  signStellarTransactionXdr,
} from '@/lib/stellarWallet';
import { buildDeliveryIntentMessage } from '@/lib/deliveryIntent';
import { useStellarWallet } from './StellarWalletProvider';
import { explainSorobanError } from '@/lib/errors';
import {
  connectSolanaWalletAddress,
  executeSolanaJupiterSwap,
  getJupiterFallbackUrl,
  type SolanaSwapResult,
} from '@/lib/solanaSwap';

// Active live CCTP destinations on Stellar Mainnet ParallaxCctpEntry (Domain 19 X Layer not enabled on-chain yet)
const DESTINATIONS: Array<Exclude<DestinationNetworkId, 'stellar' | 'xlayer'>> = [
  'base',
  'robinhood',
  'solana',
  'bsc',
];

const NETWORK_NAMES: Record<Exclude<DestinationNetworkId, 'stellar' | 'xlayer'>, string> = {
  solana: 'Solana',
  bsc: 'Binance (BSC)',
  base: 'Base',
  robinhood: 'Robinhood',
};

const RECIPIENT_LABELS: Record<Exclude<DestinationNetworkId, 'stellar' | 'xlayer'>, string> = {
  solana: 'Solana wallet address',
  bsc: 'Binance / BNB Chain wallet (0x…)',
  base: 'Base wallet address (0x…)',
  robinhood: 'Robinhood Chain (4663) wallet (0x…)',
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
  xlmPriceSource?: string;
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
  liveRobinhoodMarket?: {
    tool: string;
    symbol: string;
    tokenAddress: string;
    rawTokensOut: number;
    uiMultiplier: number;
    outShares: number;
    executionDurationSec: number;
    isTradingHalt: boolean;
  } | null;
  quotes: CrossChainQuoteBreakdown[];
}

interface RegionEligibility {
  country: string | null;
  robinhoodStockTokenEligible: boolean;
  restrictedReason: string | null;
  prospectusUrl: string;
}

interface RecipientCheck {
  valid: boolean;
  usdcTokenAccount?: string | null;
  stockTokenAccount?: string | null;
  hasStockAccount?: 'exists' | 'missing' | 'unknown';
  recipientState?: string;
  note?: string;
  error?: string;
}

interface LegStatus {
  txHash: string;
  explorerUrl: string;
  destinationMintTxHash?: string | null;
  destinationExplorerUrl?: string | null;
  autoSettle?: boolean;
  signedIntent?: { message: string; signatureBase64: string; signerAddress: string } | null;
  settleState?: string | null;
  settleNote?: string | null;
  stockSymbol?: string | null;
  stockAmount?: string | null;
  stockExplorerUrl?: string | null;
  walletTokenUrl?: string | null;
  steps: Array<{ id: string; label: string; status: string }>;
  note: string;
}

interface SettlerReadiness {
  ok?: boolean;
  baseSettlerAddress: string | null;
  baseAutoSettleReady: boolean;
  solanaSettlerAddress: string | null;
  solanaAutoSettleReady: boolean;
}

export function CrossChainBuyClient({ embeddedTicker }: { embeddedTicker?: string } = {}) {
  const isEmbedded = Boolean(embeddedTicker);
  const matchedFlagship =
    embeddedTicker && (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(embeddedTicker.toUpperCase())
      ? (embeddedTicker.toUpperCase() as FlagshipStockTicker)
      : null;

  const {
    wallet,
    balances,
    busy: walletBusy,
    statusMsg: walletStatusMsg,
    error: walletError,
    clearError: clearWalletError,
    connectFreighter,
    connectInstantWallet,
    disconnect,
    refreshBalances,
  } = useStellarWallet();

  const [ticker, setTicker] = useState<FlagshipStockTicker>(matchedFlagship ?? 'NVDA');
  const [networkId, setNetworkId] = useState<Exclude<DestinationNetworkId, 'stellar' | 'xlayer'>>('base');
  const [payAsset, setPayAsset] = useState<'USDC' | 'XLM'>('USDC');
  const [amountStr, setAmountStr] = useState('100');
  const [minSharesStr, setMinSharesStr] = useState('');
  const [minSharesEdited, setMinSharesEdited] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [recipientCheck, setRecipientCheck] = useState<RecipientCheck | null>(null);
  const [checkingRecipient, setCheckingRecipient] = useState(false);

  const [quoteData, setQuoteData] = useState<QuoteApiResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [txBusy, setTxBusy] = useState(false);
  const [txStep, setTxStep] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [legStatus, setLegStatus] = useState<LegStatus | null>(null);
  const [settlerInfo, setSettlerInfo] = useState<SettlerReadiness | null>(null);
  const [regionInfo, setRegionInfo] = useState<RegionEligibility | null>(null);

  const [solSwapBusy, setSolSwapBusy] = useState(false);
  const [solSwapError, setSolSwapError] = useState<string | null>(null);
  const [solSwapResult, setSolSwapResult] = useState<SolanaSwapResult | null>(null);

  // One-click Passkey Smart Wallet / Base EVM auto-fill (removes 2-wallet friction for Stellar-only users)
  const { address: connectedEvmAddress } = useAccount();
  const { connectors: evmConnectors, connectAsync: connectEvmAsync, isPending: evmConnecting } = useConnect();
  const { openConnectModal } = useConnectModal();
  const [awaitingPasskeyFill, setAwaitingPasskeyFill] = useState(false);

  useEffect(() => {
    if (connectedEvmAddress && (networkId === 'base' || networkId === 'bsc' || networkId === 'robinhood')) {
      if (awaitingPasskeyFill || !recipient.trim()) {
        setRecipient(connectedEvmAddress);
        setAwaitingPasskeyFill(false);
      }
    }
  }, [connectedEvmAddress, awaitingPasskeyFill, networkId, recipient]);

  useEffect(() => {
    fetch('/api/region', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: RegionEligibility & { ok?: boolean }) => {
        if (d.ok) setRegionInfo(d);
      })
      .catch(() => {});
  }, []);

  async function handleConnectPasskeyBaseWallet() {
    if (connectedEvmAddress) {
      setRecipient(connectedEvmAddress);
      return;
    }
    const smartWalletConnector = evmConnectors.find((c) =>
      /coinbase/i.test(c.id) || /coinbase/i.test(c.name)
    );
    if (smartWalletConnector) {
      setAwaitingPasskeyFill(true);
      try {
        const res = await connectEvmAsync({ connector: smartWalletConnector });
        const addr = res?.accounts?.[0];
        if (addr) {
          setRecipient(addr);
          setAwaitingPasskeyFill(false);
        }
        return;
      } catch {
        setAwaitingPasskeyFill(false);
      }
    }
    setAwaitingPasskeyFill(true);
    openConnectModal?.();
  }

  useEffect(() => {
    if (!isMainnetMode()) return;
    fetch('/api/cctp/settle', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: SettlerReadiness) => {
        if (d.ok) setSettlerInfo(d);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (matchedFlagship) {
      setTicker(matchedFlagship);
    }
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (!matchedFlagship) {
        const q = sp.get('ticker')?.toUpperCase();
        if (q && (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(q)) {
          setTicker(q as FlagshipStockTicker);
        }
      }
      const ch = sp.get('chain')?.toLowerCase();
      if (ch === 'base' || ch === 'robinhood' || ch === 'solana' || ch === 'bsc') {
        setNetworkId(ch);
      }
      const pay = sp.get('pay')?.toUpperCase();
      if (pay === 'USDC' || pay === 'XLM') setPayAsset(pay);
      const amt = sp.get('amount');
      if (amt && Number(amt) > 0) setAmountStr(amt);
      const rec = sp.get('recipient');
      if (rec) setRecipient(rec);
    }
  }, [matchedFlagship]);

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
      fetch(`/api/recipient?network=${networkId}&address=${encodeURIComponent(addr)}&ticker=${ticker}`)
        .then((r) => r.json())
        .then((d: RecipientCheck) => setRecipientCheck(d))
        .catch(() => setRecipientCheck(null))
        .finally(() => setCheckingRecipient(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [recipient, networkId, ticker]);

  // Debounced live quote refresh from Jupiter + LI.FI + CoinGecko + Circle Iris
  useEffect(() => {
    const amt = Number(amountStr);
    if (!Number.isFinite(amt) || amt <= 0) return;
    let cancelled = false;
    setQuoteLoading(true);
    const timer = setTimeout(() => {
      fetch(
        `/api/cctp/quote?ticker=${ticker}&payAsset=${payAsset}&amount=${encodeURIComponent(String(amt))}`,
        { cache: 'no-store' }
      )
        .then((r) => r.json())
        .then((d: QuoteApiResponse) => {
          if (!cancelled && d.ok) {
            setQuoteData(d);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setQuoteLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ticker, payAsset, amountStr]);

  // Instant 0ms reactive recalculation whenever amount, USDC/XLM, or network changes
  const parsedAmount = Number(amountStr);
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;

  const liveQuotes = useMemo<Record<Exclude<DestinationNetworkId, 'stellar' | 'xlayer'>, CrossChainQuoteBreakdown> | null>(() => {
    if (!quoteData || validAmount <= 0) return null;
    const out = {} as Record<Exclude<DestinationNetworkId, 'stellar' | 'xlayer'>, CrossChainQuoteBreakdown>;
    for (const id of DESTINATIONS) {
      const apiRow = quoteData.quotes.find((q) => q.networkId === id);
      const exactMatch =
        apiRow &&
        quoteData.payAsset === payAsset &&
        Math.abs(quoteData.payAmount - validAmount) < 1e-6 &&
        quoteData.ticker === ticker;
      if (exactMatch && apiRow) {
        out[id] = apiRow;
      } else {
        out[id] = computeCrossChainStockQuote({
          ticker,
          payAsset,
          payAmount: validAmount,
          xlmPriceUsd: quoteData.xlmPriceUsd,
          networkId: id,
          stockPriceUsd: quoteData.stockPriceUsd,
        });
      }
    }
    return out;
  }, [quoteData, validAmount, payAsset, ticker]);

  const activeQuote = liveQuotes ? liveQuotes[networkId] : null;
  const activeSpec = DESTINATION_NETWORKS[networkId];

  // On Solana, require verified stock ATA before auto-settle so first-time buyers never strand USDC.
  const useAutoStockSettle =
    isMainnetMode() &&
    ((networkId === 'bsc' || networkId === 'base' || networkId === 'robinhood')
      ? Boolean(settlerInfo?.baseAutoSettleReady && settlerInfo?.baseSettlerAddress)
      : networkId === 'solana'
        ? Boolean(
            settlerInfo?.solanaAutoSettleReady &&
              settlerInfo?.solanaSettlerAddress &&
              recipientCheck?.hasStockAccount === 'exists'
          )
        : false);

  const robinhoodGeoBlocked =
    networkId === 'robinhood' && regionInfo !== null && !regionInfo.robinhoodStockTokenEligible;
  const robinhoodHalted =
    networkId === 'robinhood' && Boolean(quoteData?.liveRobinhoodMarket?.isTradingHalt);
  const rhConnectUrl =
    isRobinhoodConnectConfigured() && (connectedEvmAddress || recipient.startsWith('0x'))
      ? buildRobinhoodConnectUrl({
          walletAddress: connectedEvmAddress || recipient,
          assetCode: 'USDC',
          network: 'BASE',
        })
      : null;

  // Poll /api/cctp/settle automatically when an auto-delivery Mainnet burn is in flight
  useEffect(() => {
    if (
      !legStatus?.autoSettle ||
      legStatus.settleState === 'SETTLED' ||
      legStatus.settleState === 'REFUNDED'
    ) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const pollOnce = async () => {
      attempts += 1;
      try {
        const res = await fetch('/api/cctp/settle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            txHash: legStatus.txHash,
            ...(legStatus.signedIntent ? { signedIntent: legStatus.signedIntent } : {}),
          }),
        });
        const d = (await res.json()) as {
          state?: string;
          note?: string;
          error?: string;
          stockSymbol?: string;
          stockAmount?: string;
          stockExplorerUrl?: string;
          walletTokenUrl?: string;
        };
        if (cancelled) return;

        if (d.state === 'SETTLED' || d.state === 'REFUNDED') {
          const isRefunded = d.state === 'REFUNDED';
          setLegStatus((prev) =>
            prev
              ? {
                  ...prev,
                  settleState: d.state ?? 'SETTLED',
                  settleNote:
                    d.note ??
                    (isRefunded
                      ? 'Base stock swap was unavailable; refunded Base USDC directly to your wallet.'
                      : `Delivered ${d.stockAmount ?? ''} ${d.stockSymbol ?? ticker} to your wallet.`),
                  stockSymbol: d.stockSymbol ?? null,
                  stockAmount: d.stockAmount ?? null,
                  stockExplorerUrl: d.stockExplorerUrl ?? null,
                  walletTokenUrl: d.walletTokenUrl ?? null,
                  steps: prev.steps.map((s) =>
                    s.id === 'stellar_burn'
                      ? { ...s, status: 'done' }
                      : s.id === 'circle_attest'
                        ? { ...s, status: 'done' }
                        : {
                            ...s,
                            label: isRefunded
                              ? 'Refunded Base USDC to Wallet'
                              : `Delivered ${d.stockAmount ?? ''} ${d.stockSymbol ?? ticker} to Wallet`,
                            status: 'done',
                          }
                  ),
                }
              : prev
          );
          return;
        }

        if (d.state === 'WAITING_FOR_CIRCLE' || d.state === 'SETTLING') {
          setLegStatus((prev) =>
            prev ? { ...prev, settleState: d.state ?? 'WAITING_FOR_CIRCLE', settleNote: d.note ?? 'Waiting for Circle CCTP V2…' } : prev
          );
          if (attempts < 25) {
            timer = setTimeout(pollOnce, 8_000);
          }
        } else if (d.error || d.note) {
          setLegStatus((prev) =>
            prev ? { ...prev, settleState: d.state ?? 'ERROR', settleNote: d.error || d.note || null } : prev
          );
        }
      } catch {
        if (!cancelled && attempts < 25) {
          timer = setTimeout(pollOnce, 8_000);
        }
      }
    };

    timer = setTimeout(pollOnce, 5_000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [legStatus?.txHash, legStatus?.autoSettle, legStatus?.settleState, ticker]);

  // Auto-sync Min Shares whenever the quote changes unless user manually edited it (floor strictly downward!)
  useEffect(() => {
    if (!activeQuote || minSharesEdited) return;
    const floored = Math.floor(activeQuote.recommendedMinShares * 100_000) / 100_000;
    setMinSharesStr(floored > 0 ? floored.toFixed(5) : '0.00001');
  }, [activeQuote?.recommendedMinShares, activeQuote, minSharesEdited]);

  async function submitPreparedTx(
    preparedXdr: string
  ): Promise<{ hash: string; returnValue: unknown }> {
    if (!wallet) throw new Error('Connect your Stellar wallet first.');
    const server = new rpc.Server(getRpcUrl());
    const signedXdr = await signStellarTransactionXdr(preparedXdr, wallet);
    const signedTx = TransactionBuilder.fromXDR(signedXdr, getNetworkPassphrase());
    const sent = await server.sendTransaction(signedTx);
    if (sent.status === 'ERROR') {
      throw new Error(explainSorobanError(JSON.stringify(sent.errorResult ?? sent), 'cctp'));
    }
    const polled = await server.pollTransaction(sent.hash, { attempts: 20 });
    if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(explainSorobanError(`Transaction ${sent.hash}: ${polled.status}`, 'cctp'));
    }
    const returnValue =
      'returnValue' in polled && polled.returnValue
        ? scValToNative(polled.returnValue)
        : null;
    return { hash: sent.hash, returnValue };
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
    if (payAsset === 'USDC' && balances.usdc < payNum) {
      setTxError(
        `Insufficient Stellar USDC balance (${balances.usdc.toFixed(4)} USDC available, need ${payNum} USDC).`
      );
      return;
    }
    if (isMainnetMode() && payAsset === 'XLM' && balances.xlm < payNum + 0.5) {
      setTxError(
        `Insufficient Stellar XLM balance (${balances.xlm.toFixed(2)} XLM available; need ${(payNum + 0.5).toFixed(2)} XLM including 0.50 XLM reserve for network fees).`
      );
      return;
    }
    if (networkId === 'solana' && !useAutoStockSettle && !recipientCheck?.usdcTokenAccount) {
      setTxError(
        'Direct Solana CCTP delivery requires an existing Solana USDC token account (ATA) on that wallet. Open Phantom and hold/initialize USDC once, then retry.'
      );
      return;
    }

    const mainnet = isMainnetMode();
    const rpcUrl = getRpcUrl();
    const networkPassphrase = getNetworkPassphrase();
    const cctpEntryId =
      process.env.NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID ||
      (mainnet ? STELLAR_MAINNET.parallaxCctpEntryContractId! : STELLAR_TESTNET.parallaxCctpEntryContractId!);

    // Official @parallaxtoken/stellar-sdk client
    const cctpClient = new ParallaxCctpClient({
      contractId: cctpEntryId,
      rpcUrl,
      networkPassphrase,
    });

    setTxBusy(true);
    try {
      const deadlineSec = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const minSharesWad =
        BigInt(Math.max(1, Math.floor(minSharesNum * 1e6))) * 1_000_000_000_000n;
      const forwardFeeStroops = BigInt(
        Math.round((activeQuote?.forwardFeeUsd ?? activeSpec.estimatedForwardFeeUsd) * 1e7)
      );
      const maxWrapperFeeStroops = BigInt(
        Math.max(5_000_000, Math.round(((activeQuote?.totalFeeUsd ?? 0.5) + 0.5) * 1e7))
      );

      let signedIntentProof: { message: string; signatureBase64: string; signerAddress: string } | null = null;
      let preparedBurn: Awaited<ReturnType<ParallaxCctpClient['prepareBuyStockCrossChainTx']>>;

      if (mainnet) {
        let mintRecipient32: Uint8Array;
        let deliveryRecipient32: Uint8Array;
        if (activeSpec.addressKind === 'solana') {
          if (useAutoStockSettle) {
            mintRecipient32 = encodeSolanaRecipient32(settlerInfo!.solanaSettlerAddress!);
            deliveryRecipient32 = encodeSolanaRecipient32(recipient.trim());
          } else {
            const directSolanaRecipient = encodeSolanaRecipient32(
              recipientCheck?.usdcTokenAccount || recipient.trim()
            );
            mintRecipient32 = directSolanaRecipient;
            deliveryRecipient32 = directSolanaRecipient;
          }
        } else {
          deliveryRecipient32 = encodeEvmRecipient32(recipient.trim());
          mintRecipient32 = useAutoStockSettle
            ? encodeEvmRecipient32(settlerInfo!.baseSettlerAddress!)
            : deliveryRecipient32;
        }

        if (payAsset === 'XLM') {
          const xlmStroops = BigInt(Math.round(payNum * 1e7));
          let estimatedUsdcStroops = 0n;
          try {
            estimatedUsdcStroops = await estimateAquariusXlmToUsdc({
              rpcUrl,
              networkPassphrase,
              xlmStroops,
              sourceAccount: wallet.publicKey,
            });
          } catch {
            estimatedUsdcStroops = 0n;
          }
          if (estimatedUsdcStroops <= 0n) {
            if (
              typeof quoteData?.xlmPriceUsd === 'number' &&
              Number.isFinite(quoteData.xlmPriceUsd) &&
              quoteData.xlmPriceUsd > 0 &&
              quoteData.xlmPriceSource !== 'fallback'
            ) {
              estimatedUsdcStroops = BigInt(Math.floor(payNum * quoteData.xlmPriceUsd * 1e7));
            }
          }
          if (estimatedUsdcStroops <= 0n) {
            throw new Error(
              'Unable to fetch live Aquarius XLM/USDC quote right now — please wait a moment and retry.'
            );
          }

          const minUsdcOutStroops = (estimatedUsdcStroops * 98n) / 100n;
          const minRequiredStroops = networkId === 'solana' ? 17_000_000n : 10_000_000n;
          if (minUsdcOutStroops < minRequiredStroops) {
            const minUsd = networkId === 'solana' ? '1.70' : '1.00';
            const estMinUsd = (Number(minUsdcOutStroops) / 1e7).toFixed(2);
            throw new Error(
              `Minimum output after 2% slippage is $${minUsd} USDC for ${NETWORK_NAMES[networkId]} (estimated min: $${estMinUsd} USDC). Increase your XLM amount.`
            );
          }

          const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;
          setTxStep(
            useAutoStockSettle
              ? `Confirm in Freighter → Swapping XLM & buying ${ticker}…`
              : `Confirm in Freighter → Swapping XLM & bridging USDC to ${NETWORK_NAMES[networkId]}…`
          );
          preparedBurn = await cctpClient.prepareBuyStockCrossChainWithXlmTx({
            user: wallet.publicKey,
            xlmAmountStroops: xlmStroops,
            minUsdcOutStroops,
            destinationDomain: activeSpec.cctpDomain,
            routeMode: activeSpec.routeModeEnum,
            mintRecipient32,
            deliveryRecipient32,
            ticker,
            minSharesWad,
            maxFeeStroops: forwardFeeStroops,
            maxWrapperFeeStroops,
            minFinalityThreshold: 1000,
            approvalExpirationLedger: latestLedger + 60,
            deadlineSec,
            // Always use contract-intermediated atomic swap+burn for live Mainnet XLM:
            // Soroban user auth entries commit to exact nested args, so user-direct
            // swaps fail with Unauthorized if Aquarius reserves shift by even 1 stroop
            // between Freighter simulation and ledger inclusion. With useContractSwap: true,
            // user auth commits only to fixed xlm.transfer(user, entry, xlmAmountStroops).
            useContractSwap: true,
          });
        } else {
          // Canonical 10-stroop floor so exact 6-decimal Circle CCTP USDC burn loses zero dust
          const rawStroops = BigInt(Math.floor(payNum * 1e7));
          const usdcStroopsToSpend = (rawStroops / 10n) * 10n;
          const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;
          setTxStep(
            useAutoStockSettle
              ? `Confirm in Freighter → Auto-delivering ${ticker}…`
              : `Confirm in Freighter → Bridging USDC to ${NETWORK_NAMES[networkId]}…`
          );
          preparedBurn = await cctpClient.prepareBuyStockCrossChainV2Tx({
            user: wallet.publicKey,
            amountStroops: usdcStroopsToSpend,
            destinationDomain: activeSpec.cctpDomain,
            routeMode: activeSpec.routeModeEnum,
            mintRecipient32,
            deliveryRecipient32,
            ticker,
            minSharesWad,
            maxFeeStroops: forwardFeeStroops,
            maxWrapperFeeStroops,
            minFinalityThreshold: 1000,
            approvalExpirationLedger: latestLedger + 60,
            deadlineSec,
          });
        }
      } else {
        const routerId =
          process.env.NEXT_PUBLIC_STELLAR_ROUTER_ID || STELLAR_TESTNET.parallaxRouterContractId!;
        const xlmSac = STELLAR_TESTNET.nativeXlmContractId!;
        const routerClient = new ParallaxRouterClient({
          contractId: routerId,
          rpcUrl,
          networkPassphrase,
        });

        let usdcStroopsToSpend: bigint;
        if (payAsset === 'XLM') {
          const xlmStroops = BigInt(Math.round(payNum * 1e7));
          const liveRate = quoteData?.xlmPriceUsd ?? 0.1;
          const minOutStroops = BigInt(Math.max(10_000, Math.floor(payNum * liveRate * 0.85 * 1e7)));

          setTxStep('Swapping XLM → USDC on Stellar via @parallaxtoken/stellar-sdk…');
          const preparedSwap = await routerClient.prepareSwapAssetToUsdcTx({
            user: wallet.publicKey,
            assetInContractId: xlmSac,
            amountInStroops: xlmStroops,
            minUsdcOutStroops: minOutStroops,
          });
          const swapRes = await submitPreparedTx(preparedSwap.toXDR());
          // Use exact on-chain USDC output returned by ParallaxRouter.swap_asset_to_usdc
          const actualOut =
            swapRes.returnValue !== null && swapRes.returnValue !== undefined
              ? BigInt(String(swapRes.returnValue))
              : minOutStroops;
          usdcStroopsToSpend = actualOut;
        } else {
          // Canonical 10-stroop floor so exact 6-decimal Circle CCTP USDC burn loses zero dust
          const rawStroops = BigInt(Math.floor(payNum * 1e7));
          usdcStroopsToSpend = (rawStroops / 10n) * 10n;
        }

        // Circle CCTP V2 on Solana requires the user's USDC ATA PDA (not raw wallet owner pubkey!)
        const userRecipientBytes =
          activeSpec.addressKind === 'solana'
            ? encodeSolanaRecipient32(recipientCheck?.usdcTokenAccount || recipient)
            : encodeEvmRecipient32(recipient);

        if (useAutoStockSettle) {
          setTxStep('1/2 · Sign delivery wallet in Freighter…');
          const intentMessage = buildDeliveryIntentMessage({
            user: wallet.publicKey,
            ticker,
            destinationDomain: activeSpec.cctpDomain,
            recipient: recipient.trim(),
            amountStroops: usdcStroopsToSpend.toString(),
            deadlineSec: deadlineSec.toString(),
          });
          const sig = await signStellarMessageSep53(intentMessage, wallet);
          const intentRes = await fetch('/api/cctp/intent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: intentMessage,
              signatureBase64: sig.signatureBase64,
              signerAddress: sig.signerAddress,
            }),
          });
          const intentJson = (await intentRes.json()) as { ok?: boolean; error?: string };
          if (!intentRes.ok || !intentJson.ok) {
            throw new Error(intentJson.error || 'Could not verify delivery wallet signature.');
          }
          signedIntentProof = {
            message: intentMessage,
            signatureBase64: sig.signatureBase64,
            signerAddress: sig.signerAddress,
          };
        }

        const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;
        const recipientBytes = useAutoStockSettle
          ? networkId === 'solana'
            ? encodeSolanaRecipient32(settlerInfo!.solanaSettlerAddress!)
            : encodeEvmRecipient32(settlerInfo!.baseSettlerAddress!)
          : userRecipientBytes;

        setTxStep(
          useAutoStockSettle
            ? `2/2 · Confirm USDC burn in Freighter → Auto-delivering ${ticker}…`
            : `Burning USDC on Stellar → ${NETWORK_NAMES[networkId]}…`
        );
        preparedBurn = await cctpClient.prepareBuyStockCrossChainTx({
          user: wallet.publicKey,
          amountStroops: usdcStroopsToSpend,
          destinationDomain: activeSpec.cctpDomain,
          routeMode: activeSpec.routeModeEnum,
          mintRecipient32: recipientBytes,
          ticker,
          minSharesWad,
          maxFeeStroops: forwardFeeStroops,
          maxWrapperFeeStroops,
          minFinalityThreshold: 1000,
          approvalExpirationLedger: latestLedger + 60,
          deadlineSec,
        });
      }

      const burnRes = await submitPreparedTx(preparedBurn.toXDR());
      const burnHash = burnRes.hash;

      const statusRes = await fetch(`/api/cctp/status?txHash=${burnHash}`);
      const statusJson = (await statusRes.json()) as {
        explorerUrl?: string;
        steps?: Array<{ id: string; label: string; status: string }>;
        iris?: {
          note?: string;
          destinationMintTxHash?: string | null;
          destinationExplorerUrl?: string | null;
        };
      };

      setLegStatus({
        txHash: burnHash,
        explorerUrl:
          statusJson.explorerUrl ||
          `https://stellar.expert/explorer/${isMainnetMode() ? 'public' : 'testnet'}/tx/${burnHash}`,
        destinationMintTxHash: statusJson.iris?.destinationMintTxHash ?? null,
        destinationExplorerUrl: statusJson.iris?.destinationExplorerUrl ?? null,
        autoSettle: useAutoStockSettle,
        signedIntent: signedIntentProof,
        settleState: useAutoStockSettle ? 'WAITING_FOR_CIRCLE' : null,
        settleNote: useAutoStockSettle
          ? `Polling Circle CCTP V2 → auto-swapping into ${ticker} stock to your wallet…`
          : null,
        steps: statusJson.steps ?? [],
        note: statusJson.iris?.note || 'Stellar burn confirmed on-chain.',
      });

      await refreshBalances(wallet.publicKey);
    } catch (e) {
      setTxError(explainSorobanError(e instanceof Error ? e.message : String(e), 'cctp'));
    } finally {
      setTxBusy(false);
      setTxStep(null);
    }
  }

  async function handleFillPhantomAddress() {
    setSolSwapError(null);
    try {
      const pub = await connectSolanaWalletAddress();
      setRecipient(pub);
    } catch (e) {
      setSolSwapError(e instanceof Error ? e.message : 'Could not connect Solana wallet.');
    }
  }

  async function handleSolanaJupiterSwap() {
    setSolSwapError(null);
    setSolSwapResult(null);
    // Use post-bridge netUsdcBridged (not gross usdcEquivalent) so Jupiter swap doesn't fail insufficient balance
    const spendUsdc = activeQuote ? activeQuote.netUsdcBridged * 0.995 : validAmount * 0.98;
    if (!Number.isFinite(spendUsdc) || spendUsdc <= 0) {
      setSolSwapError('Enter a valid amount first.');
      return;
    }
    setSolSwapBusy(true);
    try {
      const res = await executeSolanaJupiterSwap({
        ticker,
        usdcAmount: Number(spendUsdc.toFixed(2)),
        slippageBps: 100,
      });
      setSolSwapResult(res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Jupiter swap failed.';
      if (msg === 'NO_WALLET') {
        setSolSwapError('No Solana browser wallet detected (Phantom/Solflare). Use the Jupiter link below.');
      } else {
        setSolSwapError(msg);
      }
    } finally {
      setSolSwapBusy(false);
    }
  }

  return (
    <div className={isEmbedded ? 'mt-4 space-y-4' : 'space-y-6'}>
      {/* Stellar Wallet Bar */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {wallet ? (
            <>
              <span className="flex-1 truncate rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-[11px] text-ink">
                {wallet.publicKey.slice(0, 5)}…{wallet.publicKey.slice(-4)} · {balances.xlm.toFixed(0)} XLM ·{' '}
                {balances.usdc.toFixed(1)} USDC
              </span>
              <button
                type="button"
                onClick={() => void refreshBalances(wallet.publicKey)}
                className="grid size-8 shrink-0 place-items-center rounded-xl border border-rule bg-paper text-graphite hover:text-ink"
                title="Refresh balances"
              >
                <RefreshCw className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={disconnect}
                className="text-[11px] text-graphite hover:text-gross"
              >
                Disconnect
              </button>
            </>
          ) : (
            <div className="grid w-full grid-cols-2 gap-2">
              {!isMainnetMode() && (
                <button
                  type="button"
                  disabled={walletBusy}
                  onClick={() => {
                    clearWalletError();
                    void connectInstantWallet();
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-net px-3 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {walletBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                  <span>{walletBusy ? 'Setting up…' : 'Instant Wallet'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={walletBusy}
                onClick={() => {
                  clearWalletError();
                  void connectFreighter();
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-rule bg-paper px-3 py-2.5 text-xs font-semibold text-ink hover:border-net disabled:opacity-50 ${
                  isMainnetMode() ? 'col-span-2' : ''
                }`}
              >
                <Wallet className="size-3.5" />
                <span>Connect Freighter</span>
              </button>
            </div>
          )}
        </div>

        {walletBusy && walletStatusMsg && (
          <p className="text-[11px] text-net">{walletStatusMsg}</p>
        )}

        {walletError && (
          <div className="rounded-xl border border-gross/30 bg-gross/10 p-2.5 text-[11px] text-gross space-y-1">
            <p>{walletError}</p>
            {walletError.toLowerCase().includes('freighter') && (
              <a
                href="https://www.freighter.app/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline"
              >
                Install Freighter <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Stock selector only when current ticker isn't in flagship cross-chain list */}
      {!matchedFlagship && (
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
            Stock
          </label>
          <select
            value={ticker}
            onChange={(e) => {
              setMinSharesEdited(false);
              setTicker(e.target.value as FlagshipStockTicker);
            }}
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
            const q = liveQuotes ? liveQuotes[id] : null;
            const selected = networkId === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMinSharesEdited(false);
                  setNetworkId(id);
                }}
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
                    ≈ {q.estimatedRealShares.toFixed(4)}{' '}
                    {id === 'base'
                      ? BASE_VERIFIED_STOCKS[ticker].symbol
                      : id === 'robinhood'
                        ? `${ticker} (RH)`
                        : ticker}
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
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="block text-xs font-semibold uppercase tracking-wider text-graphite">
            {RECIPIENT_LABELS[networkId]}
          </label>
          {networkId === 'solana' ? (
            <button
              type="button"
              onClick={() => void handleFillPhantomAddress()}
              className="text-[11px] font-semibold text-net hover:underline"
            >
              Connect Phantom
            </button>
          ) : (
            <button
              type="button"
              disabled={evmConnecting}
              onClick={() => void handleConnectPasskeyBaseWallet()}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-net hover:underline disabled:opacity-50"
              title="Create or connect a Coinbase Passkey Smart Wallet (no browser extension or seed phrase) — also enables 1-click EIP-5792 atomic Sell."
            >
              <KeyRound className="size-3" />
              <span>
                {evmConnecting
                  ? 'Opening Passkey…'
                  : connectedEvmAddress
                    ? `Use ${connectedEvmAddress.slice(0, 6)}…${connectedEvmAddress.slice(-4)}`
                    : 'Passkey Smart Wallet'}
              </span>
            </button>
          )}
        </div>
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
        {useAutoStockSettle && (
          <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-net/30 bg-net/10 px-2.5 py-0.5 text-[11px] font-medium text-net">
            <span>
              Auto-Delivery: Real{' '}
              {networkId === 'base'
                ? `${BASE_VERIFIED_STOCKS[ticker].symbol} (Base Mainnet)`
                : networkId === 'robinhood'
                  ? `${ticker} Stock Token (Robinhood Chain 4663 · LI.FI Intents)`
                  : networkId === 'solana'
                    ? `${ticker}x (Solana)`
                    : `${ticker}B (BNB Chain)`}{' '}
              lands directly in your wallet
            </span>
          </div>
        )}
        {rhConnectUrl && (
          <div className="mt-1.5">
            <a
              href={rhConnectUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-net hover:underline"
            >
              Fund wallet via Robinhood Connect ($0 buying power fee) <ExternalLink className="size-3" />
            </a>
          </div>
        )}
      </div>

      {/* Pay Asset + Amount */}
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
                  setMinSharesEdited(false);
                  setAmountStr(asset === 'XLM' ? (isMainnetMode() ? '25' : '400') : '100');
                }}
                className={`rounded-xl border py-2 text-xs font-semibold transition ${
                  payAsset === asset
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
            Amount ({payAsset})
          </label>
          <input
            type="number"
            min="1"
            step="any"
            value={amountStr}
            onChange={(e) => {
              setMinSharesEdited(false);
              setAmountStr(e.target.value);
            }}
            className="num w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
          />
        </div>
      </div>

      {payAsset === 'XLM' && quoteData && (
        <p className="text-[11px] text-graphite">
          1 XLM ≈ <span className="num font-mono text-ink">${quoteData.xlmPriceUsd.toFixed(4)}</span> ·{' '}
          {isMainnetMode()
            ? 'Swaps XLM → Circle USDC via Aquarius and bridges in 1 Freighter signature (no USDC trustline needed).'
            : (
              <>
                Swaps on-chain to USDC via <code className="font-mono">ParallaxRouter</code> before CCTP burn.
              </>
            )}
        </p>
      )}

      <div>
        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-graphite">
          Min {networkId === 'base' ? BASE_VERIFIED_STOCKS[ticker].symbol : ticker} Shares
        </label>
        <input
          type="number"
          min="0.00001"
          step="0.00001"
          value={minSharesStr}
          onChange={(e) => {
            setMinSharesEdited(true);
            setMinSharesStr(e.target.value);
          }}
          className="num w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
        />
      </div>

      {/* Live Quote Summary (instant 0ms update + live refresh indicator) */}
      <div className="rounded-xl border border-rule bg-paper p-3 space-y-1.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-graphite">You pay</span>
          <span className="num font-mono font-medium text-ink">
            {validAmount > 0 ? `${validAmount} ${payAsset}` : '–'}
            {activeQuote ? ` (≈ $${activeQuote.usdcEquivalent.toFixed(2)})` : ''}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-graphite">
            {networkId === 'base' ? BASE_VERIFIED_STOCKS[ticker].symbol : ticker} price
          </span>
          <span className="num font-mono text-ink">
            {quoteData
              ? `$${(networkId === 'base' && activeQuote && activeQuote.estimatedRealShares > 0
                  ? activeQuote.netUsdcBridged / activeQuote.estimatedRealShares
                  : quoteData.stockPriceUsd
                ).toFixed(2)}`
              : quoteLoading
                ? 'Loading…'
                : '–'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-graphite">Fees (Circle + Protocol)</span>
          <span className="num font-mono text-ink">
            {activeQuote ? `$${(activeQuote.forwardFeeUsd + activeQuote.wrapperFeeUsd).toFixed(4)}` : '–'}
          </span>
        </div>
        <div className="flex items-center justify-between border-t border-rule pt-1.5 font-semibold text-net">
          <span className="inline-flex items-center gap-1.5">
            Est. {networkId === 'base' ? BASE_VERIFIED_STOCKS[ticker].symbol : ticker} Shares
            {quoteLoading && <Loader2 className="size-3 animate-spin text-graphite" />}
          </span>
          <span className="num font-mono">
            {activeQuote ? activeQuote.estimatedRealShares.toFixed(4) : '–'}
          </span>
        </div>
      </div>

      {wallet && balances.allAssets.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-graphite">
          <span>Coins:</span>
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

      {robinhoodGeoBlocked && (
        <div className="flex items-start gap-2 rounded-xl border border-session/40 bg-session/10 p-3 text-xs text-ink">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-session" />
          <div className="space-y-1">
            <p className="font-semibold">
              Robinhood Stock Tokens unavailable in {regionInfo?.country} (View-Only Mode)
            </p>
            <p className="text-[11px] text-graphite">
              {regionInfo?.restrictedReason}{' '}
              <a
                href={regionInfo?.prospectusUrl || ROBINHOOD_CHAIN_SPEC.prospectusUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-net underline"
              >
                RHJ Prospectus &amp; Terms ↗
              </a>
            </p>
          </div>
        </div>
      )}

      {robinhoodHalted && !robinhoodGeoBlocked && (
        <div className="flex items-start gap-2 rounded-xl border border-gross/30 bg-gross/10 p-3 text-xs text-gross">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>Trading for {ticker} is currently halted on Robinhood Chain (RHJ). Execution paused until halt clears.</span>
        </div>
      )}

      <button
        type="button"
        disabled={
          txBusy ||
          !wallet ||
          validAmount <= 0 ||
          robinhoodGeoBlocked ||
          robinhoodHalted ||
          (recipientCheck !== null && !recipientCheck.valid)
        }
        onClick={() => void handleExecute()}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
      >
        {txBusy ? (
          <span>{txStep || 'Signing on Stellar…'}</span>
        ) : (
          <>
            <span>
              {robinhoodGeoBlocked
                ? `Unavailable in ${regionInfo?.country ?? 'Region'} (Read-Only)`
                : `Buy ${networkId === 'base' ? BASE_VERIFIED_STOCKS[ticker].symbol : ticker} on ${NETWORK_NAMES[networkId]}`}
            </span>
            <ArrowRight className="size-4" />
          </>
        )}
      </button>

      <p className="text-[10px] leading-relaxed text-graphite">
        {networkId === 'robinhood' ? (
          <>
            Robinhood Stock Tokens (Chain 4663) are ERC-20 debt securities issued by Robinhood Assets (Jersey) Limited (no voting rights; restricted in US, UK, CA, CH).{' '}
            <a href={ROBINHOOD_CHAIN_SPEC.prospectusUrl} target="_blank" rel="noreferrer" className="underline">
              docs.robinhood.com/rhj
            </a>
            .
          </>
        ) : (
          'Non-custodial execution. Tokenized stocks are issuer-backed certificates subject to issuer terms and regional eligibility; not investment advice.'
        )}
      </p>

      {networkId === 'solana' && (
        <div className="rounded-xl border border-rule bg-paper p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-graphite">
              Solana Swap (Jupiter)
            </span>
            <a
              href={getJupiterFallbackUrl(ticker)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-graphite hover:text-ink"
            >
              jup.ag <ExternalLink className="size-3" />
            </a>
          </div>
          <button
            type="button"
            disabled={solSwapBusy || validAmount <= 0}
            onClick={() => void handleSolanaJupiterSwap()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-net/50 bg-net/10 px-3 py-2 text-xs font-semibold text-net transition hover:bg-net/15 disabled:opacity-50"
          >
            {solSwapBusy ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                <span>Building &amp; signing Jupiter swap…</span>
              </>
            ) : (
              <span>
                Swap {activeQuote ? `$${(activeQuote.netUsdcBridged * 0.995).toFixed(2)}` : ''} USDC → {ticker}x in Solana Wallet
              </span>
            )}
          </button>
          {solSwapError && (
            <p className="text-[11px] text-gross">{solSwapError}</p>
          )}
          {solSwapResult && (
            <div className="flex items-center justify-between rounded-lg bg-net/10 px-2.5 py-2 text-[11px] text-net">
              <span>
                ✓ Swapped ≈ {solSwapResult.expectedOutTokens.toFixed(4)} {solSwapResult.outputSymbol}
              </span>
              <a
                href={solSwapResult.solscanUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline"
              >
                Solscan <ExternalLink className="size-3" />
              </a>
            </div>
          )}
        </div>
      )}

      {legStatus && (
        <div className="rounded-xl border border-net/40 bg-paper p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-net">Receipt</span>
            <div className="flex items-center gap-3">
              <a
                href={legStatus.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-net hover:underline"
              >
                Stellar <ExternalLink className="size-3" />
              </a>
              {legStatus.destinationExplorerUrl && (
                <a
                  href={legStatus.destinationExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-net hover:underline"
                >
                  Destination Mint <ExternalLink className="size-3" />
                </a>
              )}
            </div>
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
          {legStatus.settleNote && (
            <div className="border-t border-rule pt-2 text-[11px] text-graphite space-y-1.5">
              <p className={legStatus.settleState === 'SETTLED' ? 'font-medium text-net' : ''}>
                {legStatus.settleNote}
              </p>
              {(legStatus.stockExplorerUrl || legStatus.walletTokenUrl) && (
                <div className="flex items-center gap-3">
                  {legStatus.stockExplorerUrl && (
                    <a
                      href={legStatus.stockExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-net hover:underline"
                    >
                      Track Delivery <ExternalLink className="size-3" />
                    </a>
                  )}
                  {legStatus.walletTokenUrl && (
                    <a
                      href={legStatus.walletTokenUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-net hover:underline"
                    >
                      View {legStatus.stockSymbol ?? ticker} in Wallet <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
