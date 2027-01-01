import { mutation, query } from './_generated/server';
import { v } from 'convex/values';

function assertSecret(provided: string): void {
  const expected = process.env.IRIS_BUDGET_SECRET;
  if (!expected || provided !== expected) {
    throw new Error('Unauthorized transfer write');
  }
}

const transferReturnValidator = v.object({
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
  updatedAtMs: v.number(),
});

/**
 * Indexed O(1) lookup by transferId (stellarTxHash or intentId).
 * Replaces listRecent(50) scans so settled records can NEVER be evicted by intent flooding.
 */
export const getByTransferId = query({
  args: { transferId: v.string() },
  returns: v.union(v.null(), transferReturnValidator),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query('cctpTransfers')
      .withIndex('by_transferId', (q) => q.eq('transferId', args.transferId))
      .unique();
    if (!row) return null;
    return {
      transferId: row.transferId,
      stellarTxHash: row.stellarTxHash,
      userAddress: row.userAddress,
      ticker: row.ticker,
      destinationNetwork: row.destinationNetwork,
      destinationDomain: row.destinationDomain,
      routeMode: row.routeMode,
      mintRecipient: row.mintRecipient,
      amountUsdc: row.amountUsdc,
      minSharesWad: row.minSharesWad,
      status: row.status,
      updatedAtMs: row.updatedAtMs,
    };
  },
});

/**
 * Atomic serializable compare-and-set claim for cross-chain settlement.
 * Guarantees at-most-once execution across concurrent Vercel lambdas:
 *  - Refuses if already SETTLED or REFUNDED
 *  - Refuses if SETTLING with a broadcast swapHash (caller must reconcile on-chain)
 *  - Refuses if SETTLING and fresh (< 90s)
 */
export const claimSettlement = mutation({
  args: {
    secret: v.string(),
    stellarTxHash: v.string(),
    userAddress: v.string(),
    ticker: v.string(),
    destinationNetwork: v.string(),
    destinationDomain: v.number(),
    settlerAddress: v.string(),
    amountUsdc: v.number(),
  },
  returns: v.object({
    acquired: v.boolean(),
    existingStatus: v.optional(v.string()),
    existingSwapHash: v.optional(v.string()),
    existingStockAmount: v.optional(v.string()),
    existingRecipient: v.optional(v.string()),
    existingDestinationNetwork: v.optional(v.string()),
    existingAmountUsdc: v.optional(v.number()),
    existingRawTx: v.optional(v.string()),
    existingTxExpiry: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    assertSecret(args.secret);
    const now = Date.now();
    const existing = await ctx.db
      .query('cctpTransfers')
      .withIndex('by_transferId', (q) => q.eq('transferId', args.stellarTxHash))
      .unique();

    if (existing) {
      if (existing.status === 'SETTLED' || existing.status === 'REFUNDED') {
        return {
          acquired: false,
          existingStatus: existing.status,
          existingSwapHash: existing.routeMode,
          existingStockAmount: existing.minSharesWad,
          existingRecipient: existing.userAddress,
          existingDestinationNetwork: existing.destinationNetwork,
          existingAmountUsdc: existing.amountUsdc,
        };
      }
      if (existing.status === 'SETTLING' || existing.status === 'REFUNDING') {
        const isRefunding = existing.status === 'REFUNDING';
        // If a swap or refund tx was already broadcast, NEVER allow a second tx; caller must reconcile on-chain!
        if (existing.routeMode && existing.routeMode.length > 10) {
          return {
            acquired: false,
            existingStatus: isRefunding ? 'REFUNDING_WITH_TX' : 'SETTLING_WITH_TX',
            existingSwapHash: existing.routeMode,
            existingStockAmount: existing.minSharesWad,
            existingRecipient: existing.userAddress,
            existingDestinationNetwork: existing.destinationNetwork,
            existingAmountUsdc: existing.amountUsdc,
            existingRawTx: existing.rawTx,
            existingTxExpiry: existing.txExpiry,
          };
        }
        if (now - existing.updatedAtMs < 90_000) {
          return {
            acquired: false,
            existingStatus: existing.status,
            existingSwapHash: existing.routeMode,
            existingRecipient: existing.userAddress,
            existingDestinationNetwork: existing.destinationNetwork,
            existingAmountUsdc: existing.amountUsdc,
          };
        }
      }

      // Take over stale lock or FAILED row cleanly
      await ctx.db.patch(existing._id, {
        userAddress: args.userAddress,
        ticker: args.ticker.toUpperCase(),
        destinationNetwork: args.destinationNetwork,
        destinationDomain: args.destinationDomain,
        routeMode: '',
        mintRecipient: args.settlerAddress,
        amountUsdc: args.amountUsdc,
        minSharesWad: '0',
        status: 'SETTLING',
        rawTx: undefined,
        txExpiry: undefined,
        updatedAtMs: now,
      });
      return { acquired: true };
    }

    await ctx.db.insert('cctpTransfers', {
      transferId: args.stellarTxHash,
      stellarTxHash: args.stellarTxHash,
      userAddress: args.userAddress,
      ticker: args.ticker.toUpperCase(),
      destinationNetwork: args.destinationNetwork,
      destinationDomain: args.destinationDomain,
      routeMode: '',
      mintRecipient: args.settlerAddress,
      amountUsdc: args.amountUsdc,
      minSharesWad: '0',
      status: 'SETTLING',
      updatedAtMs: now,
    });
    return { acquired: true };
  },
});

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
    rawTx: v.optional(v.string()),
    txExpiry: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    assertSecret(args.secret);
    const now = Date.now();
    const existing = await ctx.db
      .query('cctpTransfers')
      .withIndex('by_transferId', (q) => q.eq('transferId', args.transferId))
      .unique();

    // Terminal states (SETTLED / REFUNDED) are immutable once written
    if (existing && (existing.status === 'SETTLED' || existing.status === 'REFUNDED')) {
      return args.transferId;
    }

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
      rawTx: args.rawTx,
      txExpiry: args.txExpiry,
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
