'use client';

import { portionOf } from '@/lib/spendable';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  AlertTriangle,
  Wallet,
} from 'lucide-react';
import {
  DESTINATION_NETWORKS,
  STELLAR_MAINNET,
  STELLAR_TESTNET,
  orderSymbol,
  ORDER_VENUE_LABELS,
  type OrderVenue,
  encodeEvmRecipient32,
  encodeSolanaRecipient32,
  type CrossChainQuoteBreakdown,
  type FlagshipStockTicker,
} from '@parallax/registry';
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
import type { VenueListing } from '@/lib/server/venueListings';
import { useStellarWallet } from './StellarWalletProvider';
import { explainSorobanError } from '@/lib/errors';
import { VenueSelect } from './VenueSelect';
import {
  executeSolanaJupiterSwap,
  type SolanaSwapResult,
} from '@/lib/solanaSwap';

const RECIPIENT_LABELS: Record<OrderVenue, string> = {
  base: 'Base wallet address',
  solana: 'Solana wallet address',
  robinhood: 'Robinhood wallet address',
  bsc: 'Binance wallet address',
};

interface QuoteApiResponse {
  ok: boolean;
  venue?: OrderVenue;
  mode: 'testnet' | 'mainnet';
  ticker: string;
  payAsset: 'XLM' | 'USDC';
  payAmount: number;
  xlmPriceUsd: number;
  xlmPriceSource?: string;
  stockPriceUsd: number;
  /** The part of a Robinhood order that arrives as ETH, when the wallet has too little for gas. */
  gasTopUpUsd?: number;
  recipient?: string;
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
  solanaSettlerUsdcAccount: string | null;
  solanaAutoSettleReady: boolean;
}

const PORTIONS = [50, 100] as const;
type Portion = (typeof PORTIONS)[number];

export function CrossChainBuyClient({
  ticker,
  venues,
  venue,
  onVenueChange,
}: {
  ticker: string;
  venues: VenueListing[];
  venue: VenueListing;
  onVenueChange: (id: OrderVenue) => void;
}) {
  const params = useSearchParams();

  const {
    wallet,
    balances,
    busy: walletBusy,
    statusMsg: walletStatusMsg,
    error: walletError,
    clearError: clearWalletError,
    connectFreighter,
    disconnect,
    refreshBalances,
  } = useStellarWallet();

  const networkId = venue.id;
  // A link can fill in the order: ?pay=XLM&amount=25&recipient=0x…
  const [payAsset, setPayAsset] = useState<'USDC' | 'XLM'>(params.get('pay')?.toUpperCase() === 'XLM' ? 'XLM' : 'USDC');
  const [amountStr, setAmountStr] = useState(Number(params.get('amount')) > 0 ? params.get('amount')! : '');
  const [portion, setPortion] = useState<Portion | null>(null);
  const [minSharesStr, setMinSharesStr] = useState('');
  const [minSharesEdited, setMinSharesEdited] = useState(false);
  const [recipient, setRecipient] = useState(params.get('recipient') ?? '');
  const [recipientCheck, setRecipientCheck] = useState<RecipientCheck | null>(null);
  const [checkingRecipient, setCheckingRecipient] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);

  const [quoteData, setQuoteData] = useState<QuoteApiResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [txBusy, setTxBusy] = useState(false);
  const [txStep, setTxStep] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [legStatus, setLegStatus] = useState<LegStatus | null>(null);
  const [settlerInfo, setSettlerInfo] = useState<SettlerReadiness | null>(null);
  const [regionInfo, setRegionInfo] = useState<RegionEligibility | null>(null);

  const [solSwapBusy, setSolSwapBusy] = useState(false);
  const [solSwapError, setSolSwapError] = useState<string | null>(null);
  const [solSwapResult, setSolSwapResult] = useState<SolanaSwapResult | null>(null);

  useEffect(() => {
    fetch('/api/region', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: RegionEligibility & { ok?: boolean }) => {
        if (d.ok) setRegionInfo(d);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isMainnetMode()) return;
    fetch('/api/cctp/settle', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: SettlerReadiness) => {
        if (d.ok) setSettlerInfo(d);
      })
      .catch(() => {});
  }, []);

  // Each address is judged on its own: an answer about an earlier one is dropped.
  useEffect(() => {
    setRecipientCheck(null);
    setCheckFailed(false);
    const addr = recipient.trim();
    setCheckingRecipient(Boolean(addr));
    if (!addr) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(`/api/recipient?network=${networkId}&address=${encodeURIComponent(addr)}&ticker=${ticker}`)
        .then((r) => r.json())
        .then((d: RecipientCheck) => {
          if (!cancelled) setRecipientCheck(d);
        })
        .catch(() => {
          if (!cancelled) setCheckFailed(true);
        })
        .finally(() => {
          if (!cancelled) setCheckingRecipient(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [recipient, networkId, ticker, checkAttempt]);
  const addressReady = Boolean(recipientCheck?.valid);

  // Debounced live quote from the venue that would deliver. On Robinhood it depends on the wallet too.
  const quoteRecipient = networkId === 'robinhood' && addressReady ? recipient.trim() : '';
  useEffect(() => {
    const amt = Number(amountStr);
    setQuoteError(null);
    if (!Number.isFinite(amt) || amt <= 0) {
      setQuoteLoading(false);
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    const timer = setTimeout(() => {
      fetch(
        `/api/cctp/quote?ticker=${encodeURIComponent(ticker)}&venue=${networkId}&payAsset=${payAsset}&amount=${encodeURIComponent(String(amt))}${quoteRecipient && `&recipient=${quoteRecipient}`}`,
        { cache: 'no-store' }
      )
        .then((r) => r.json())
        .then((d: QuoteApiResponse & { error?: string }) => {
          if (cancelled) return;
          if (d.ok) setQuoteData({ ...d, venue: networkId, recipient: quoteRecipient });
          else setQuoteError(d.error ?? 'No live price right now.');
        })
        .catch(() => {
          if (!cancelled) setQuoteError('No live price right now.');
        })
        .finally(() => {
          if (!cancelled) setQuoteLoading(false);
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ticker, networkId, payAsset, amountStr, quoteRecipient]);

  /** Fills in a share of what the wallet can spend, or clears the amount. */
  const payPortion = (p: Portion | null, asset: 'USDC' | 'XLM') => {
    setMinSharesEdited(false);
    setPortion(p);
    setAmountStr(p && balances.spendable[asset] > 0n ? portionOf(balances.spendable[asset], p) : '');
  };

  const parsedAmount = Number(amountStr);
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;

  // Only a quote for exactly what is on screen counts: no estimate is ever signed against.
  const activeQuote =
    quoteData &&
    quoteData.venue === networkId &&
    quoteData.ticker === ticker &&
    quoteData.payAsset === payAsset &&
    quoteData.recipient === quoteRecipient &&
    Math.abs(quoteData.payAmount - validAmount) < 1e-6
      ? (quoteData.quotes.find((q) => q.networkId === networkId) ?? null)
      : null;
  const activeSpec = DESTINATION_NETWORKS[networkId];

  const useAutoStockSettle =
    isMainnetMode() &&
    ((networkId === 'bsc' || networkId === 'base' || networkId === 'robinhood')
      ? Boolean(settlerInfo?.baseAutoSettleReady && settlerInfo?.baseSettlerAddress)
      : networkId === 'solana'
        ? Boolean(settlerInfo?.solanaAutoSettleReady && settlerInfo?.solanaSettlerUsdcAccount)
        : false);

  const robinhoodGeoBlocked =
    networkId === 'robinhood' && regionInfo !== null && !regionInfo.robinhoodStockTokenEligible;
  const robinhoodHalted =
    networkId === 'robinhood' && Boolean(quoteData?.liveRobinhoodMarket?.isTradingHalt);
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
    if (isMainnetMode() && payAsset === 'XLM' && Number(balances.spendable.XLM) < Math.round(payNum * 1e7)) {
      setTxError(
        `This wallet can spend ${portionOf(balances.spendable.XLM, 100)} XLM. The rest covers Stellar's account reserve and network fees.`
      );
      return;
    }
    if (networkId === 'solana' && !useAutoStockSettle && !recipientCheck?.usdcTokenAccount) {
      setTxError(
        'Direct Solana CCTP delivery requires an existing Solana USDC token account (ATA) on that wallet. Open Phantom and hold/initialize USDC once, then retry.'
      );
      return;
    }

    if (!activeQuote) {
      setTxError(quoteError ?? 'Waiting for a live price. Try again in a moment.');
      return;
    }

    const orderName = orderSymbol(ticker);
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
            mintRecipient32 = encodeSolanaRecipient32(settlerInfo!.solanaSettlerUsdcAccount!);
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
              `Minimum output after 2% slippage is $${minUsd} USDC for ${ORDER_VENUE_LABELS[networkId]} (estimated min: $${estMinUsd} USDC). Increase your XLM amount.`
            );
          }

          const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;
          setTxStep(
            useAutoStockSettle
              ? `Confirm in Freighter → Swapping XLM & buying ${ticker}…`
              : `Confirm in Freighter → Swapping XLM & bridging USDC to ${ORDER_VENUE_LABELS[networkId]}…`
          );
          preparedBurn = await cctpClient.prepareBuyStockCrossChainWithXlmTx({
            user: wallet.publicKey,
            xlmAmountStroops: xlmStroops,
            minUsdcOutStroops,
            destinationDomain: activeSpec.cctpDomain,
            routeMode: activeSpec.routeModeEnum,
            mintRecipient32,
            deliveryRecipient32,
            ticker: orderName,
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
              : `Confirm in Freighter → Bridging USDC to ${ORDER_VENUE_LABELS[networkId]}…`
          );
          preparedBurn = await cctpClient.prepareBuyStockCrossChainV2Tx({
            user: wallet.publicKey,
            amountStroops: usdcStroopsToSpend,
            destinationDomain: activeSpec.cctpDomain,
            routeMode: activeSpec.routeModeEnum,
            mintRecipient32,
            deliveryRecipient32,
            ticker: orderName,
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
            ticker: orderName,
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
            ? encodeSolanaRecipient32(settlerInfo!.solanaSettlerUsdcAccount!)
            : encodeEvmRecipient32(settlerInfo!.baseSettlerAddress!)
          : userRecipientBytes;

        setTxStep(
          useAutoStockSettle
            ? `2/2 · Confirm USDC burn in Freighter → Auto-delivering ${ticker}…`
            : `Burning USDC on Stellar → ${ORDER_VENUE_LABELS[networkId]}…`
        );
        preparedBurn = await cctpClient.prepareBuyStockCrossChainTx({
          user: wallet.publicKey,
          amountStroops: usdcStroopsToSpend,
          destinationDomain: activeSpec.cctpDomain,
          routeMode: activeSpec.routeModeEnum,
          mintRecipient32: recipientBytes,
          ticker: orderName,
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
        ticker: ticker as FlagshipStockTicker,
        usdcAmount: Number(spendUsdc.toFixed(2)),
        slippageBps: 100,
      });
      setSolSwapResult(res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'The swap did not go through.';
      if (msg === 'NO_WALLET') {
        setSolSwapError('No Solana browser wallet detected (Phantom/Solflare). Install one, then try again.');
      } else {
        setSolSwapError(msg);
      }
    } finally {
      setSolSwapBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-3">
      {/* Stellar Wallet Bar */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {wallet ? (
            <>
              <span className="flex-1 truncate rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-[11px] text-ink">
                {wallet.publicKey.slice(0, 5)}…{wallet.publicKey.slice(-4)}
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
            <button
              type="button"
              disabled={walletBusy}
              onClick={() => {
                clearWalletError();
                void connectFreighter();
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            >
              <Wallet className="size-4" />
              <span>Connect Stellar wallet</span>
            </button>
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

      <VenueSelect
        venues={venues}
        value={venue.id}
        onChange={(id) => {
          setMinSharesEdited(false);
          setMinSharesStr('');
          // Solana addresses and 0x addresses never fit each other's networks.
          if ((id === 'solana') !== (networkId === 'solana')) setRecipient('');
          onVenueChange(id);
        }}
      />

      {/* Destination Wallet */}
      <div>
        <label htmlFor="buy-recipient" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
          {RECIPIENT_LABELS[networkId]}
        </label>
        <input
          id="buy-recipient"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder={networkId === 'solana' ? 'Paste your Solana address' : 'Paste your 0x… address'}
          className="w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-xs text-ink outline-none focus:border-net"
        />
        {checkingRecipient && <p className="mt-1 text-[11px] text-graphite">Checking wallet…</p>}
        {checkFailed && (
          <p className="mt-1 text-[11px] text-gross">
            Could not check this address.{' '}
            <button type="button" onClick={() => setCheckAttempt((n) => n + 1)} className="font-semibold underline">
              Try again
            </button>
          </p>
        )}
        {recipientCheck && !checkingRecipient && (
          <p className={`mt-1 text-[11px] ${recipientCheck.valid ? 'text-net' : 'text-gross'}`}>
            {recipientCheck.valid ? '✓ Address is valid' : `✗ ${recipientCheck.error}`}
          </p>
        )}
      </div>

      {/* Everything below follows from a good address, so it appears once there is one. */}
      {addressReady && (
        <>
          {/* Amount and what it is paid in */}
          <div>
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
              <label htmlFor="buy-amount" className="font-semibold uppercase tracking-wider text-graphite">
                Amount
              </label>
              {wallet && (
                <span className="flex min-w-0 items-center gap-1.5 text-graphite">
                  <span className="num truncate font-mono">You can spend {portionOf(balances.spendable[payAsset], 100)}</span>
                  {balances.spendable[payAsset] > 0n &&
                    PORTIONS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={portion === p}
                        onClick={() => payPortion(p, payAsset)}
                        className={`rounded-md px-2 py-1 font-mono font-semibold transition ${
                          portion === p ? 'bg-net text-white' : 'bg-net/15 text-net hover:bg-net/25'
                        }`}
                      >
                        {p}%
                      </button>
                    ))}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-rule bg-paper p-1 focus-within:border-net">
              <input
                id="buy-amount"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                placeholder="0.00"
                value={amountStr}
                onChange={(e) => {
                  setMinSharesEdited(false);
                  setPortion(null);
                  setAmountStr(e.target.value);
                }}
                className="num w-full min-w-0 bg-transparent px-2 font-mono text-sm text-ink outline-none"
              />
              {(['USDC', 'XLM'] as const).map((asset) => (
                <button
                  key={asset}
                  type="button"
                  aria-pressed={payAsset === asset}
                  onClick={() => {
                    if (asset === payAsset) return;
                    setPayAsset(asset);
                    // The same share of the other balance, or nothing: an amount in USDC means nothing in XLM.
                    payPortion(portion, asset);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    payAsset === asset ? 'bg-net/15 text-net' : 'text-graphite hover:text-ink'
                  }`}
                >
                  {asset}
                </button>
              ))}
            </div>
          </div>

          {/* Live quote */}
          {validAmount > 0 && <div className="rounded-xl border border-rule bg-paper px-3 py-2 space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-graphite">{ticker} price</span>
              <span className="num font-mono text-ink">
                {activeQuote ? `$${activeQuote.referenceSharePriceUsd.toFixed(2)}` : quoteLoading ? 'Loading…' : '–'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-graphite">Fees</span>
              <span className="num font-mono text-ink">
                {activeQuote ? `$${(activeQuote.forwardFeeUsd + activeQuote.wrapperFeeUsd).toFixed(4)}` : '–'}
              </span>
            </div>
            {activeQuote && Boolean(quoteData?.gasTopUpUsd) && (
              <div className="flex items-center justify-between">
                <span className="text-graphite">ETH for gas, sent to you</span>
                <span className="num font-mono text-ink">${quoteData!.gasTopUpUsd!.toFixed(2)}</span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-rule pt-1.5 text-sm font-semibold text-net">
              <span className="inline-flex items-center gap-1.5">
                You get about
                {quoteLoading && <Loader2 className="size-3 animate-spin text-graphite" />}
              </span>
              <span className="num font-mono">
                {activeQuote ? `${activeQuote.estimatedRealShares.toFixed(4)} ${ticker}` : '–'}
              </span>
            </div>
          </div>}

          {validAmount > 0 && <details className="text-xs text-graphite">
            <summary className="cursor-pointer select-none hover:text-ink">
              You will get at least <span className="num font-mono text-ink">{minSharesStr || '–'}</span> shares
            </summary>
            <input
              type="number"
              min="0.00001"
              step="0.00001"
              aria-label="Fewest shares you will accept"
              value={minSharesStr}
              onChange={(e) => {
                setMinSharesEdited(true);
                setMinSharesStr(e.target.value);
              }}
              className="num mt-2 w-full rounded-xl border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink outline-none focus:border-net"
            />
          </details>}
          {quoteError && !quoteLoading && (
            <p role="status" className="rounded-xl border border-rule bg-paper p-3 text-xs text-ink">{quoteError}</p>
          )}

        </>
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
            <p className="text-[11px] text-graphite">{regionInfo?.restrictedReason}</p>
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
            !wallet ||
            !addressReady ||
            txBusy ||
            validAmount <= 0 ||
            !activeQuote ||
            // A Base, BNB Chain or Robinhood order must deliver the stock, never just USDC.
            (isMainnetMode() && networkId !== 'solana' && !useAutoStockSettle) ||
            robinhoodGeoBlocked ||
            robinhoodHalted ||
            (recipientCheck !== null && !recipientCheck.valid)
          }
          onClick={() => void handleExecute()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {txBusy ? (
            <span>{txStep || 'Signing on Stellar…'}</span>
          ) : (
            <>
              <span>
                {robinhoodGeoBlocked
                  ? `Unavailable in ${regionInfo?.country ?? 'your region'}`
                  : isMainnetMode() && networkId === 'solana' && !useAutoStockSettle
                    ? 'Send USDC to Solana'
                    : `Buy ${ticker}`}
              </span>
              <ArrowRight className="size-4" />
            </>
          )}
        </button>

      {addressReady && networkId === 'solana' && !useAutoStockSettle && (
        <div className="rounded-xl border border-rule bg-paper p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-graphite">
              Then swap the USDC
            </span>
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
                <span>Confirm in your Solana wallet…</span>
              </>
            ) : (
              <span>
                Swap {activeQuote ? `$${(activeQuote.netUsdcBridged * 0.995).toFixed(2)}` : ''} USDC for {ticker}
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
