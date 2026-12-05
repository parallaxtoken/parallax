import 'server-only';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

export interface IrisSlotResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
  source: 'convex' | 'local-fallback';
}

const takeSlotRef = makeFunctionReference<
  'mutation',
  { secret: string; cost?: number },
  { allowed: boolean; remaining: number; retryAfterMs: number; windowCount: number }
>('irisBudget:takeSlot');

// Local per-instance fallback if CONVEX_URL or IRIS_BUDGET_SECRET is temporarily unreachable
let localWindowStart = 0;
let localCount = 0;
const LOCAL_MAX = 25;

function localTakeSlot(cost = 1): IrisSlotResult {
  const now = Date.now();
  if (now - localWindowStart >= 1000) {
    localWindowStart = now;
    localCount = cost;
    return { allowed: true, remaining: LOCAL_MAX - cost, retryAfterMs: 0, source: 'local-fallback' };
  }
  if (localCount + cost > LOCAL_MAX) {
    return {
      allowed: false,
      remaining: Math.max(0, LOCAL_MAX - localCount),
      retryAfterMs: Math.max(50, 1000 - (now - localWindowStart)),
      source: 'local-fallback',
    };
  }
  localCount += cost;
  return {
    allowed: true,
    remaining: Math.max(0, LOCAL_MAX - localCount),
    retryAfterMs: 0,
    source: 'local-fallback',
  };
}

/**
 * Acquires a rate-limit slot before calling Circle's Iris API (40 req/sec ceiling).
 * Uses Convex's serializable `irisBudget:takeSlot` mutation across all Vercel instances,
 * falling back cleanly to a local per-instance budget if Convex is unset/unreachable.
 */
export async function acquireIrisBudget(cost = 1): Promise<IrisSlotResult> {
  const convexUrl = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
  const secret = process.env.IRIS_BUDGET_SECRET;

  if (!convexUrl || !secret) {
    return localTakeSlot(cost);
  }

  try {
    const client = new ConvexHttpClient(convexUrl);
    const res = await client.mutation(takeSlotRef, { secret, cost });
    return {
      allowed: res.allowed,
      remaining: res.remaining,
      retryAfterMs: res.retryAfterMs,
      source: 'convex',
    };
  } catch {
    return localTakeSlot(cost);
  }
}
