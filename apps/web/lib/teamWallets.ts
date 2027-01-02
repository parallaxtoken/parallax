export interface TeamWalletEntry {
  readonly address: string;
  readonly label: string;
  readonly reason: string;
}

/**
 * Single source of truth for Parallax team and operator Stellar wallets
 * excluded from public protocol usage counters.
 *
 * Every address listed here is filtered out of distinct wallet, completed
 * purchase, and USDC volume totals on `/app/usage` and in `scripts/recount_usage.ts`,
 * and the complete list is displayed transparently on the usage page.
 */
export const PARALLAX_TEAM_WALLETS: readonly TeamWalletEntry[] = [
  {
    address: 'GAUHMVC66PDC2XMHLRE6PSKU3MDUIE3CO67EQUFL7WYSILJ3GZSPOIKH',
    label: 'Parallax Mainnet operator & QA wallet',
    reason:
      'Used for live Mainnet round-trip verification burns documented in AGENTS.md and README.md.',
  },
] as const;

export interface ResolvedTeamWallets {
  readonly entries: readonly TeamWalletEntry[];
  readonly addressSet: ReadonlySet<string>;
}

/**
 * Merges the checked-in team wallet list with any optional comma-separated
 * environment overrides (e.g. `PARALLAX_TEAM_WALLETS`).
 */
export function resolveTeamWallets(
  base: readonly TeamWalletEntry[] = PARALLAX_TEAM_WALLETS,
  extraCsv?: string
): ResolvedTeamWallets {
  const seen = new Set<string>();
  const entries: TeamWalletEntry[] = [];

  for (const item of base) {
    const normalized = item.address.trim().toUpperCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    entries.push({
      address: normalized,
      label: item.label,
      reason: item.reason,
    });
  }

  if (extraCsv) {
    for (const raw of extraCsv.split(',')) {
      const normalized = raw.trim().toUpperCase();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      entries.push({
        address: normalized,
        label: 'Additional team wallet (env)',
        reason: 'Configured via environment override.',
      });
    }
  }

  return { entries, addressSet: seen };
}
