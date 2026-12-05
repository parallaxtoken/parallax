import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export default defineSchema({
  /**
   * Shared serializable rate-limit counter protecting Circle Iris (40 req/sec ceiling)
   * across all Vercel serverless instances.
   */
  irisBudget: defineTable({
    bucketKey: v.string(),
    windowStartMs: v.number(),
    count: v.number(),
  }).index('by_bucketKey', ['bucketKey']),

  /**
   * Durable log of Stellar-origin CCTP V2 cross-chain stock purchases & claim states.
   */
  cctpTransfers: defineTable({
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
  })
    .index('by_transferId', ['transferId'])
    .index('by_stellarTxHash', ['stellarTxHash'])
    .index('by_userAddress', ['userAddress']),
});
