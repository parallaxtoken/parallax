import { mutation } from './_generated/server';
import { v } from 'convex/values';

const LEASE_MS = 90_000; // longer than the route's 60s maxDuration

function assertSecret(provided: string): void {
  const expected = process.env.IRIS_BUDGET_SECRET;
  if (!expected || provided !== expected) throw new Error('Unauthorized relay claim write');
}

const state = {
  mintTxHash: v.optional(v.string()),
  mintExpiresAtMs: v.optional(v.number()),
  deliveryTxHash: v.optional(v.string()),
  deliveryXdr: v.optional(v.string()),
  deliveryExpiresAtMs: v.optional(v.number()),
  deliveryKind: v.optional(v.string()),
  deliveryAmount: v.optional(v.number()),
  done: v.optional(v.boolean()),
};

/** One permanent row per CCTP message nonce. Only one request at a time may hold the lease. */
export const claim = mutation({
  args: { secret: v.string(), key: v.string() },
  returns: v.object({ acquired: v.boolean(), ...state }),
  handler: async (ctx, args) => {
    assertSecret(args.secret);
    const now = Date.now();
    const row = await ctx.db
      .query('relayClaims')
      .withIndex('by_key', (q) => q.eq('key', args.key))
      .unique();
    if (!row) {
      await ctx.db.insert('relayClaims', { key: args.key, leaseUntilMs: now + LEASE_MS });
      return { acquired: true };
    }
    const { _id, _creationTime, key, leaseUntilMs, ...rest } = row;
    if (rest.done) return { acquired: true, ...rest };
    if (leaseUntilMs > now) return { acquired: false };
    await ctx.db.patch(_id, { leaseUntilMs: now + LEASE_MS });
    return { acquired: true, ...rest };
  },
});

/** Replaces the transaction state. `release` frees the lease for the next retry. */
export const save = mutation({
  args: { secret: v.string(), key: v.string(), release: v.boolean(), ...state },
  returns: v.null(),
  handler: async (ctx, { secret, key, release, ...next }) => {
    assertSecret(secret);
    const row = await ctx.db
      .query('relayClaims')
      .withIndex('by_key', (q) => q.eq('key', key))
      .unique();
    if (!row) throw new Error('Relay claim not found');
    if (row.done) return null;
    await ctx.db.replace(row._id, { key, leaseUntilMs: release ? 0 : Date.now() + LEASE_MS, ...next });
    return null;
  },
});
