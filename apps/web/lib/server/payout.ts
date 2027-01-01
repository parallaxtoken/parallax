import 'server-only';

/**
 * NEAR Intents (1Click): money sent to a one-time deposit address is paid out on Stellar.
 * If a payout cannot be made, it goes back to the seller's own wallet on the network it came from.
 */
const API = 'https://1click.chaindefuser.com/v0';

export type PayoutAsset = 'USDC' | 'XLM';
export type PayoutSource = 'robinhood' | 'bsc' | 'solana';

/** Both have 7 decimals on Stellar. */
const STELLAR_ASSET: Record<PayoutAsset, string> = {
  USDC: 'nep245:v2_1.omni.hot.tg:1100_111bzQBB65GxAPAVoxqmMcgYo5oS3txhqs1Uh1cgahKQUeTUq1TJu',
  XLM: 'nep245:v2_1.omni.hot.tg:1100_111bzQBB5v7AhLyPMDwS8uJgQV24KaAPXtwyVWu2KXbbfQU6NXRCz',
};
/** What each stock is sold into first: USDG on Robinhood, USDT on Binance, SOL on Solana. */
const SOURCE_ASSET: Record<PayoutSource, string> = {
  robinhood: 'nep141:hood-0x5fc5360d0400a0fd4f2af552add042d716f1d168.omft.near',
  bsc: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near',
  solana: 'nep141:sol.omft.near',
};

/** The deposit may differ from the quote by this much. It must stay wider than the stock swap's own slippage. */
export const PAYOUT_SLIPPAGE_BPS = 200;

const headers = (): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(process.env.NEAR_INTENTS_API_KEY ? { 'X-API-Key': process.env.NEAR_INTENTS_API_KEY } : {}),
});

export interface PayoutQuote {
  out: number;
  outMin: number;
  /** Least the deposit address accepts. Anything smaller is refunded. */
  minDeposit: bigint;
  /** Null on a preview. */
  depositAddress: string | null;
}

/** Quotes a payout of `receive` to the Stellar wallet `to`. Only a quote that is not a preview opens a deposit address. */
export async function quotePayout(params: {
  source: PayoutSource;
  amountRaw: bigint;
  refundTo: string;
  to: string;
  receive: PayoutAsset;
  preview: boolean;
}): Promise<PayoutQuote | null> {
  const { source, amountRaw, refundTo, to, receive, preview } = params;
  const request = {
    dry: preview,
    swapType: 'FLEX_INPUT',
    slippageTolerance: PAYOUT_SLIPPAGE_BPS,
    originAsset: SOURCE_ASSET[source],
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: STELLAR_ASSET[receive],
    amount: amountRaw.toString(),
    refundTo,
    refundType: 'ORIGIN_CHAIN',
    recipient: to,
    recipientType: 'DESTINATION_CHAIN',
    deadline: new Date(Date.now() + 2 * 3_600_000).toISOString(),
  };
  const res = await fetch(`${API}/quote`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  }).catch(() => null);
  if (!res?.ok) return null;
  const json = (await res.json()) as {
    quoteRequest?: Partial<typeof request>;
    quote?: {
      amountOut?: string;
      minAmountOut?: string;
      minAmountIn?: string;
      depositAddress?: string;
      depositMemo?: string;
    };
  };
  const { quote: q, quoteRequest: echo } = json;
  if (!q || !/^\d+$/.test(q.amountOut ?? '') || !/^\d+$/.test(q.minAmountOut ?? '') || !/^\d+$/.test(q.minAmountIn ?? '')) return null;
  // The address must belong to exactly this payout.
  if (
    echo?.recipient !== to ||
    echo.refundTo?.toLowerCase() !== refundTo.toLowerCase() ||
    echo.originAsset !== request.originAsset ||
    echo.destinationAsset !== request.destinationAsset
  ) {
    return null;
  }
  // A swap cannot attach a memo, so an address that needs one is unusable.
  if (q.depositMemo || (!preview && !q.depositAddress)) return null;
  return {
    out: Number(q.amountOut) / 1e7,
    outMin: Number(q.minAmountOut) / 1e7,
    minDeposit: BigInt(q.minAmountIn!),
    depositAddress: q.depositAddress ?? null,
  };
}

export type PayoutState =
  | { state: 'pending' }
  | { state: 'done'; asset: PayoutAsset; amount: number; txHash: string | null }
  | { state: 'failed'; message: string };

interface StatusReply {
  status?: string;
  quoteResponse?: { quoteRequest?: { destinationAsset?: string } };
  swapDetails?: { amountOut?: string | null; destinationChainTxHashes?: Array<{ hash?: string }> };
}

/** Reads the service's answer. Anything unknown stays pending, so a payout is never declared lost too early. */
export function readPayoutState(s: StatusReply | null): PayoutState {
  if (s?.status === 'REFUNDED') {
    return { state: 'failed', message: 'The payout could not be made, so the money was returned to the wallet you sold from.' };
  }
  if (s?.status === 'FAILED') {
    return { state: 'failed', message: 'The payout stopped before it reached Stellar. Keep the sale receipt: NEAR Intents support can trace it.' };
  }
  const wanted = s?.quoteResponse?.quoteRequest?.destinationAsset;
  const asset = (Object.keys(STELLAR_ASSET) as PayoutAsset[]).find((a) => STELLAR_ASSET[a] === wanted);
  if (s?.status !== 'SUCCESS' || !asset) return { state: 'pending' };
  return {
    state: 'done',
    asset,
    amount: Number(s.swapDetails?.amountOut ?? 0) / 1e7,
    txHash: s.swapDetails?.destinationChainTxHashes?.[0]?.hash ?? null,
  };
}

/** Where a payout is. Telling the service the sale's hash makes it look for the deposit sooner. */
export async function payoutState(depositAddress: string, saleTx: string): Promise<PayoutState> {
  const res = await fetch(`${API}/status?${new URLSearchParams({ depositAddress })}`, {
    headers: headers(),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  }).catch(() => null);
  const s = res?.ok ? ((await res.json()) as StatusReply) : null;
  if (s?.status === 'PENDING_DEPOSIT') {
    await fetch(`${API}/deposit/submit`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ txHash: saleTx, depositAddress }),
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
  }
  return readPayoutState(s);
}
