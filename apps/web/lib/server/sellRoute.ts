import 'server-only';
import { ROBINHOOD_CHAIN_SPEC, bscTokenFor, robinhoodTokenFor, solanaTokenFor } from '@parallax/registry';
import { createPublicClient, encodeFunctionData, erc20Abi, formatUnits, http, isAddress, type Address, type Hex } from 'viem';
import { KYBER_ROUTER, kyberBuild, kyberRoute } from './kyber';
import { PriceBusyError, lifiQuote } from './lifi';
import { quotePayout, type PayoutAsset } from './payout';
import { fetchRobinhoodAsset, marketShareUsd } from './robinhood';
import { addSolTransfer, solanaSucceeds } from './solanaTx';
import { refuseThinMarket } from './thinMarket';

/**
 * Robinhood, Binance and Solana sales. One transaction swaps the stock and hands the proceeds to a one-time
 * payout address, which pays USDC or XLM to the seller's Stellar wallet. Base sells through its own router.
 */
export type SellVenue = 'robinhood' | 'bsc' | 'solana';
type EvmVenue = Exclude<SellVenue, 'solana'>;

export const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const WSOL = 'So11111111111111111111111111111111111111112';

/** LI.FI's contract on each chain. Only this and KyberSwap's router are ever approved or called. */
const LIFI_ROUTER: Record<EvmVenue, Address> = {
  robinhood: '0xB477751B76CF82d00a686A1232f5fCD772414Af3',
  bsc: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
};
const CHAIN_ID: Record<EvmVenue, string> = { robinhood: '4663', bsc: '56' };
/** The dollar token each stock is sold into. It must match SOURCE_ASSET in payout.ts. */
const PROCEEDS: Record<EvmVenue, Address> = {
  robinhood: ROBINHOOD_CHAIN_SPEC.usdgAddress,
  bsc: '0x55d398326f99059fF775485246999027B3197955',
};
const PROCEEDS_DECIMALS: Record<EvmVenue, number> = { robinhood: 6, bsc: 18 };
const RPC: Record<EvmVenue, string> = {
  robinhood: process.env.NEXT_PUBLIC_ROBINHOOD_RPC || ROBINHOOD_CHAIN_SPEC.rpcUrl,
  bsc: process.env.NEXT_PUBLIC_BSC_RPC || 'https://bsc-dataseed1.defibit.io',
};
/** Narrower than the payout's own tolerance, so a completed swap is always a large enough deposit. */
const SWAP_SLIPPAGE_BPS = 150;

export const isSellVenue = (v: string | null | undefined): v is SellVenue => v === 'robinhood' || v === 'bsc' || v === 'solana';

export function sellToken(venue: SellVenue, ticker: string): { address: string; decimals: number } | null {
  if (venue === 'solana') {
    const t = solanaTokenFor(ticker);
    return t ? { address: t.mint, decimals: t.decimals } : null;
  }
  return venue === 'robinhood' ? robinhoodTokenFor(ticker) : bscTokenFor(ticker);
}

/** Robinhood tokens are quoted in shares; one token is `uiMultiplier` shares. */
async function sharesPerToken(venue: SellVenue, ticker: string): Promise<number> {
  const multiplier = venue === 'robinhood' ? Number((await fetchRobinhoodAsset(ticker))?.currentMultiplier ?? 1) : 1;
  return multiplier > 0 ? multiplier : 1;
}

export async function sharesToRaw(venue: SellVenue, ticker: string, shares: number, decimals: number): Promise<bigint> {
  const tokens = shares / (await sharesPerToken(venue, ticker));
  const scale = Math.min(decimals, 9);
  return BigInt(Math.floor(tokens * 10 ** scale)) * 10n ** BigInt(decimals - scale);
}

export interface SellCall {
  kind: 'approve_stock' | 'swap';
  to: Address;
  data: Hex;
  value: string;
}

export interface SellRoute {
  /** What reaches the Stellar wallet, after every fee. */
  out: number;
  outMin: number;
  /** Null on a preview. Identifies the payout afterwards. */
  depositAddress: string | null;
  /** What to sign on Robinhood or Binance: the swap, after an approval when one is needed. */
  calls: SellCall[];
  /** Base64 transaction to sign on Solana. */
  solanaTransaction: string | null;
}

interface SellParams {
  venue: SellVenue;
  ticker: string;
  token: string;
  decimals: number;
  amountRaw: bigint;
  from: string;
  to: string;
  receive: PayoutAsset;
  /** A preview prices the sale without opening a payout address. */
  preview: boolean;
}

async function getJson<T>(url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T | null> {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12_000),
    cache: 'no-store',
  }).catch(() => null);
  return res?.ok ? ((await res.json()) as T) : null;
}

/** A live route for the sale, or null when there is none. */
export function findSellRoute(p: SellParams): Promise<SellRoute | null> {
  return p.venue === 'solana' ? solanaSale(p) : evmRoute(p, p.venue);
}

/** The first source with an answer. When none has one and a source was over its limit, that is the reason given. */
async function firstOf<T>(sources: Array<() => Promise<T | null>>): Promise<T | null> {
  let busy: PriceBusyError | null = null;
  for (const source of sources) {
    try {
      const found = await source();
      if (found) return found;
    } catch (e) {
      if (!(e instanceof PriceBusyError)) throw e;
      busy ??= e;
    }
  }
  if (busy) throw busy;
  return null;
}

interface LifiSwap {
  estimate?: { toAmount?: string; toAmountMin?: string; fromAmountUSD?: string; toAmountUSD?: string };
  transactionRequest?: { to?: string; data?: string; value?: string };
}

async function evmRoute(params: SellParams, venue: EvmVenue): Promise<SellRoute | null> {
  const { ticker, token, decimals, amountRaw, from, to, receive, preview } = params;
  const lifi = (toAddress: string, fresh: boolean) =>
    lifiQuote<LifiSwap>(
      {
        fromChain: CHAIN_ID[venue],
        toChain: CHAIN_ID[venue],
        fromToken: token,
        toToken: PROCEEDS[venue],
        fromAmount: amountRaw.toString(),
        fromAddress: from,
        toAddress,
        slippage: String(SWAP_SLIPPAGE_BPS / 10_000),
        // A preview may be for a wallet that has not approved or does not hold the stock yet.
        ...(fresh ? {} : { skipSimulation: 'true' }),
      },
      fresh,
    );

  const price = await firstOf([
    async () => {
      const r = await kyberRoute(venue, token, PROCEEDS[venue], amountRaw);
      return r && { out: BigInt(r.amountOut!), usdIn: Number(r.amountInUsd) || null, usdOut: Number(r.amountOutUsd) || null };
    },
    async () => {
      const e = (await lifi(from, false))?.estimate;
      if (!/^[1-9]\d*$/.test(e?.toAmount ?? '')) return null;
      return { out: BigInt(e!.toAmount!), usdIn: Number(e!.fromAmountUSD) || null, usdOut: Number(e!.toAmountUSD) || null };
    },
  ]);
  if (!price) return null;

  const [shareUsd, perToken] = await Promise.all([marketShareUsd(ticker), sharesPerToken(venue, ticker)]);
  refuseThinMarket({
    ticker,
    venue,
    side: 'sell',
    valueIn: shareUsd ? Number(formatUnits(amountRaw, decimals)) * perToken * shareUsd : price.usdIn,
    valueOut: shareUsd ? Number(formatUnits(price.out, PROCEEDS_DECIMALS[venue])) : price.usdOut,
  });

  const payout = await quotePayout({ source: venue, amountRaw: price.out, refundTo: from, to, receive, preview });
  if (!payout) return null;
  const { out, outMin, depositAddress, minDeposit } = payout;
  if (preview) return { out, outMin, depositAddress: null, calls: [], solanaTransaction: null };
  if (!depositAddress || !isAddress(depositAddress)) return null;

  // Each candidate must revert rather than deliver a deposit the payout would bounce.
  const fromLifi = async () => {
    const q = await lifi(depositAddress, true);
    const tx = q?.transactionRequest;
    if (!tx?.data || tx.to?.toLowerCase() !== LIFI_ROUTER[venue].toLowerCase() || BigInt(tx.value ?? 0) !== 0n) return null;
    if (!/^\d+$/.test(q?.estimate?.toAmountMin ?? '') || BigInt(q!.estimate!.toAmountMin!) < minDeposit) return null;
    return checked(LIFI_ROUTER[venue], tx.data as Hex);
  };
  const fromKyber = async () => {
    const route = await kyberRoute(venue, token, PROCEEDS[venue], amountRaw, true);
    if (!route || (BigInt(route.amountOut!) * BigInt(10_000 - SWAP_SLIPPAGE_BPS)) / 10_000n < minDeposit) return null;
    const data = await kyberBuild(venue, { route, sender: from, recipient: depositAddress, slippageBps: SWAP_SLIPPAGE_BPS });
    return data && checked(KYBER_ROUTER, data);
  };
  /** The full set of calls, only if the payout address is written into the swap and the live chain accepts them. */
  const checked = async (router: Address, data: Hex): Promise<SellCall[] | null> => {
    if (!data.toLowerCase().includes(depositAddress.slice(2).toLowerCase())) return null;
    const approval = await approvalFor(venue, token as Address, from as Address, router, amountRaw);
    const calls: SellCall[] = [...(approval ? [approval] : []), { kind: 'swap', to: router, data, value: '0' }];
    return (await succeeds(venue, from as Address, calls)) ? calls : null;
  };
  // Binance stock pools often reject LI.FI's swap, so KyberSwap goes first there.
  const calls = await firstOf(venue === 'bsc' ? [fromKyber, fromLifi] : [fromLifi, fromKyber]);
  return calls && { out, outMin, depositAddress, calls, solanaTransaction: null };
}

/** Runs the calls against the live chain without sending them, so nobody is asked to sign a sale that would fail. */
async function succeeds(venue: EvmVenue, from: Address, calls: SellCall[]): Promise<boolean> {
  const json = await getJson<{ result?: Array<{ calls: Array<{ status: string }> }> }>(RPC[venue], {
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_simulateV1',
    params: [{ blockStateCalls: [{ calls: calls.map(({ to, data }) => ({ from, to, data })) }] }, 'latest'],
  });
  const results = json?.result?.[0]?.calls;
  return results?.length === calls.length && results.every((c) => c.status === '0x1');
}

/** The price can move while a sale is being built, so one that would fail on the live chain is rebuilt once. */
async function solanaSale(p: SellParams): Promise<SellRoute | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const route = await solanaRoute(p);
    if (!route?.solanaTransaction || (await solanaSucceeds(route.solanaTransaction))) return route;
  }
  return null;
}

async function solanaRoute({ ticker, token, amountRaw, from, to, receive, preview }: SellParams): Promise<SellRoute | null> {
  const key: Record<string, string> = process.env.JUPITER_API_KEY ? { 'x-api-key': process.env.JUPITER_API_KEY } : {};
  const quote = await getJson<{ otherAmountThreshold?: string; priceImpactPct?: string }>(
    `https://api.jup.ag/swap/v1/quote?${new URLSearchParams({
      inputMint: token,
      outputMint: WSOL,
      amount: amountRaw.toString(),
      slippageBps: '100',
    })}`,
    undefined,
    key,
  );
  if (!/^[1-9]\d*$/.test(quote?.otherAmountThreshold ?? '')) return null;
  refuseThinMarket({ ticker, venue: 'solana', side: 'sell', valueIn: 1, valueOut: 1 - (Number(quote!.priceImpactPct) || 0) });
  // Exactly the guaranteed proceeds are paid in. Anything the swap earns above that stays in the wallet as SOL.
  const proceeds = BigInt(quote!.otherAmountThreshold!);
  const payout = await quotePayout({ source: 'solana', amountRaw: proceeds, refundTo: from, to, receive, preview });
  if (!payout) return null;
  const { out, outMin, depositAddress } = payout;
  if (preview) return { out, outMin, depositAddress: null, calls: [], solanaTransaction: null };
  if (!depositAddress) return null;
  const swap = await getJson<{ swapTransaction?: string }>(
    'https://api.jup.ag/swap/v1/swap',
    { quoteResponse: quote, userPublicKey: from, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: false, prioritizationFeeLamports: 'auto' },
    key,
  );
  if (!swap?.swapTransaction) return null;
  return {
    out,
    outMin,
    depositAddress,
    calls: [],
    solanaTransaction: await addSolTransfer(swap.swapTransaction, { from, to: depositAddress, lamports: proceeds }),
  };
}

/** What an EVM wallet holds of one token, in raw units. */
export function evmBalance(venue: EvmVenue, token: Address, owner: Address): Promise<bigint> {
  return createPublicClient({ transport: http(RPC[venue]) }).readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [owner] });
}

/** An approval for exactly the amount sold, or null when the contract may already move that much. */
async function approvalFor(venue: EvmVenue, token: Address, owner: Address, spender: Address, amountRaw: bigint): Promise<SellCall | null> {
  const allowance = await createPublicClient({ transport: http(RPC[venue]) }).readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [owner, spender],
  });
  if (allowance >= amountRaw) return null;
  return {
    kind: 'approve_stock',
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amountRaw] }),
    value: '0',
  };
}

/** What a Solana wallet holds of one token, in raw units. Null when it could not be read. */
export async function solanaBalance(owner: string, mint: string): Promise<bigint | null> {
  const json = await getJson<{
    result?: { value?: Array<{ account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }> };
  }>(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {
    jsonrpc: '2.0',
    id: 1,
    method: 'getTokenAccountsByOwner',
    params: [owner, { mint }, { encoding: 'jsonParsed' }],
  });
  return json?.result?.value?.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n) ?? null;
}
