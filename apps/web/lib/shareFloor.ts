const WAD = 10n ** 18n;

/** Smallest raw token amount that still meets the user's signed `min_shares_wad`. Rounds up. */
export function minRawForShares(minSharesWad: bigint, decimals: number, multiplierWad: bigint = WAD): bigint {
  if (minSharesWad <= 0n) return 0n;
  const mult = multiplierWad > 0n ? multiplierWad : WAD;
  const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b;
  const tokenWad = ceil(minSharesWad * WAD, mult);
  return decimals <= 18 ? ceil(tokenWad, 10n ** BigInt(18 - decimals)) : tokenWad * 10n ** BigInt(decimals - 18);
}

/**
 * Slippage tolerance whose on-chain minimum output cannot fall below `floorRaw`.
 * Returns null when the quote itself is already under the floor.
 */
export function slippageBpsForFloor(expectedRaw: bigint, floorRaw: bigint, maxBps: number): number | null {
  if (expectedRaw <= 0n || expectedRaw < floorRaw) return null;
  const room = ((expectedRaw - floorRaw) * 10_000n) / expectedRaw;
  return room < BigInt(maxBps) ? Number(room) : maxBps;
}
