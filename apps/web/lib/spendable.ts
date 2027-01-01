/** What a Stellar account can really pay with, in stroops (1 XLM or USDC = 10,000,000). */

export interface HorizonAccount {
  subentry_count?: number;
  num_sponsoring?: number;
  num_sponsored?: number;
  balances?: Array<{
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
    balance: string;
    selling_liabilities?: string;
  }>;
}

const BASE_RESERVE = 5_000_000n;
/** Kept back for network fees. The dearest recorded order allowed for 0.141 XLM. */
const FEE_ROOM = 5_000_000n;

export function toStroops(amount: string | undefined): bigint {
  const [whole = '0', frac = ''] = (amount ?? '0').split('.');
  return BigInt(whole || '0') * 10_000_000n + BigInt(frac.slice(0, 7).padEnd(7, '0'));
}

/** XLM left after the reserve Stellar locks in the account, open offers and network fees. */
export function spendableXlm(account: HorizonAccount): bigint {
  const native = account.balances?.find((b) => b.asset_type === 'native');
  if (!native) return 0n;
  const entries = 2 + (account.subentry_count ?? 0) + (account.num_sponsoring ?? 0) - (account.num_sponsored ?? 0);
  const free = toStroops(native.balance) - toStroops(native.selling_liabilities) - BigInt(Math.max(0, entries)) * BASE_RESERVE - FEE_ROOM;
  return free > 0n ? free : 0n;
}

/** A share of an amount, rounded down to the six decimals USDC keeps across networks. Never more than there is. */
export function portionOf(stroops: bigint, percent: number): string {
  const micro = (stroops * BigInt(percent)) / 1000n;
  const frac = (micro % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${micro / 1_000_000n}${frac && `.${frac}`}`;
}
