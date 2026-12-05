import { mutation, query } from './_generated/server';
import { v } from 'convex/values';

function assertSecret(provided: string): void {
  const expected = process.env.IRIS_BUDGET_SECRET;
  if (!expected || provided !== expected) {
    throw new Error('Unauthorized transfer write');
  }
}

export const record = mutation({
  args: {
    secret: v.string(),
    transferId: v.string(),
    stellarTxHash: v.string(),
    userAddress: v.string(),
    ticker: v.string(),
    destinationNetwork: v.string(),
    destinationDomain: v.number(),
    routeMode: v.string(),
    mintRecipient: v.string(),
    amountUsdc: v.number(),
    minSharesWad: v.string(),
    status: v.string(),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    assertSecret(args.secret);
    const now = Date.now();
    const existing = await ctx.db
      .query('cctpTransfers')
      .withIndex('by_transferId', (q) => q.eq('transferId', args.transferId))
      .unique();

    const doc = {
      transferId: args.transferId,
      stellarTxHash: args.stellarTxHash,
      userAddress: args.userAddress,
      ticker: args.ticker.toUpperCase(),
      destinationNetwork: args.destinationNetwork,
      destinationDomain: args.destinationDomain,
      routeMode: args.routeMode,
      mintRecipient: args.mintRecipient,
      amountUsdc: args.amountUsdc,
      minSharesWad: args.minSharesWad,
      status: args.status,
      updatedAtMs: now,
    };

    if (existing) {
      await ctx.db.patch(existing._id, doc);
    } else {
      await ctx.db.insert('cctpTransfers', doc);
    }
    return args.transferId;
  },
});

export const listRecent = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      transferId: v.string(),
      stellarTxHash: v.string(),
      userAddress: v.string(),
      ticker: v.string(),
      destinationNetwork: v.string(),
      destinationDomain: v.number(),
      routeMode: v.string(),
      amountUsdc: v.number(),
      minSharesWad: v.string(),
      status: v.string(),
      updatedAtMs: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    const n = Math.min(50, Math.max(1, Math.floor(args.limit ?? 20)));
    const rows = await ctx.db.query('cctpTransfers').order('desc').take(n);
    return rows.map((r) => ({
      transferId: r.transferId,
      stellarTxHash: r.stellarTxHash,
      userAddress: r.userAddress,
      ticker: r.ticker,
      destinationNetwork: r.destinationNetwork,
      destinationDomain: r.destinationDomain,
      routeMode: r.routeMode,
      amountUsdc: r.amountUsdc,
      minSharesWad: r.minSharesWad,
      status: r.status,
      updatedAtMs: r.updatedAtMs,
    }));
  },
});
