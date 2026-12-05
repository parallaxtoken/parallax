import { mutation, query } from './_generated/server';
import { v } from 'convex/values';

const WINDOW_MS = 1000;
const MAX_REQUESTS_PER_WINDOW = 30; // Strict headroom below Circle Iris 40 req/s ban threshold
const BUCKET_KEY = 'circle_iris_global';

function assertSecret(provided: string): void {
  const expected = process.env.IRIS_BUDGET_SECRET;
  if (!expected || provided !== expected) {
    throw new Error('Unauthorized irisBudget call');
  }
}

export const takeSlot = mutation({
  args: {
    secret: v.string(),
    cost: v.optional(v.number()),
  },
  returns: v.object({
    allowed: v.boolean(),
    remaining: v.number(),
    retryAfterMs: v.number(),
    windowCount: v.number(),
  }),
  handler: async (ctx, args) => {
    assertSecret(args.secret);
    const now = Date.now();
    const cost = Math.max(1, Math.min(10, Math.floor(args.cost ?? 1)));

    const existing = await ctx.db
      .query('irisBudget')
      .withIndex('by_bucketKey', (q) => q.eq('bucketKey', BUCKET_KEY))
      .unique();

    if (!existing) {
      await ctx.db.insert('irisBudget', {
        bucketKey: BUCKET_KEY,
        windowStartMs: now,
        count: cost,
      });
      return {
        allowed: true,
        remaining: Math.max(0, MAX_REQUESTS_PER_WINDOW - cost),
        retryAfterMs: 0,
        windowCount: cost,
      };
    }

    const elapsed = now - existing.windowStartMs;
    if (elapsed >= WINDOW_MS) {
      await ctx.db.patch(existing._id, {
        windowStartMs: now,
        count: cost,
      });
      return {
        allowed: true,
        remaining: Math.max(0, MAX_REQUESTS_PER_WINDOW - cost),
        retryAfterMs: 0,
        windowCount: cost,
      };
    }

    if (existing.count + cost > MAX_REQUESTS_PER_WINDOW) {
      return {
        allowed: false,
        remaining: Math.max(0, MAX_REQUESTS_PER_WINDOW - existing.count),
        retryAfterMs: Math.max(50, WINDOW_MS - elapsed),
        windowCount: existing.count,
      };
    }

    const nextCount = existing.count + cost;
    await ctx.db.patch(existing._id, { count: nextCount });
    return {
      allowed: true,
      remaining: Math.max(0, MAX_REQUESTS_PER_WINDOW - nextCount),
      retryAfterMs: 0,
      windowCount: nextCount,
    };
  },
});

export const status = query({
  args: {},
  returns: v.object({
    maxPerSecond: v.number(),
    windowCount: v.number(),
    windowStartMs: v.number(),
  }),
  handler: async (ctx) => {
    const existing = await ctx.db
      .query('irisBudget')
      .withIndex('by_bucketKey', (q) => q.eq('bucketKey', BUCKET_KEY))
      .unique();
    return {
      maxPerSecond: MAX_REQUESTS_PER_WINDOW,
      windowCount: existing?.count ?? 0,
      windowStartMs: existing?.windowStartMs ?? 0,
    };
  },
});
