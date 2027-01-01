import 'server-only';
import { isAddress, type Address, type Hex } from 'viem';
import { PriceBusyError } from './lifi';

/** KyberSwap's router, at the same address on every chain. Nothing else is ever approved or called. */
export const KYBER_ROUTER: Address = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5';

export type KyberChain = 'base' | 'robinhood' | 'bsc';

export interface KyberRoute {
  amountOut?: string;
  amountInUsd?: string;
  amountOutUsd?: string;
}

/** KyberSwap allows only a few requests a minute per address, so previews share a short cache. */
const CACHE_MS = 20_000;
const cache = new Map<string, { at: number; route: KyberRoute }>();
let blockedUntil = 0;

async function call<T>(chain: KyberChain, path: string, body?: unknown): Promise<T | null> {
  const now = Date.now();
  if (blockedUntil > now) throw new PriceBusyError((blockedUntil - now) / 1000);
  const res = await fetch(`https://aggregator-api.kyberswap.com/${chain}/api/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  }).catch(() => null);
  if (res?.status === 429) {
    const seconds = Number(res.headers.get('x-ratelimit-reset-after')) || 60;
    blockedUntil = Date.now() + seconds * 1000;
    throw new PriceBusyError(seconds);
  }
  if (!res?.ok) return null;
  const json = (await res.json()) as { code?: number; data?: T };
  return json.code === 0 ? (json.data ?? null) : null;
}

/** The best swap right now, or null when there is none. `fresh` skips the cache: use it for anything that will be signed. */
export async function kyberRoute(
  chain: KyberChain,
  tokenIn: string,
  tokenOut: string,
  amountIn: bigint,
  fresh = false,
): Promise<KyberRoute | null> {
  const path = `routes?${new URLSearchParams({ tokenIn, tokenOut, amountIn: amountIn.toString() })}`;
  const key = `${chain}/${path}`;
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k);
  const hit = cache.get(key);
  if (hit && !fresh) return hit.route;
  const route = (await call<{ routeSummary?: KyberRoute }>(chain, path))?.routeSummary;
  if (!route || !/^[1-9]\d*$/.test(route.amountOut ?? '')) return null;
  cache.set(key, { at: Date.now(), route });
  return route;
}

/** Calldata for a route, or null if it would call anything but the pinned router or needs native coin. */
export async function kyberBuild(
  chain: KyberChain,
  params: { route: KyberRoute; sender: string; recipient: string; slippageBps: number },
): Promise<Hex | null> {
  const built = await call<{ data?: string; routerAddress?: string; transactionValue?: string }>(chain, 'route/build', {
    routeSummary: params.route,
    sender: params.sender,
    recipient: params.recipient,
    slippageTolerance: params.slippageBps,
  });
  if (!built?.data || !isAddress(built.routerAddress ?? '') || built.routerAddress!.toLowerCase() !== KYBER_ROUTER.toLowerCase()) return null;
  return BigInt(built.transactionValue ?? 0) === 0n ? (built.data as Hex) : null;
}
