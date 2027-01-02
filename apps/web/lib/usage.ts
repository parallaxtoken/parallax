import { scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  PARALLAX_TEAM_WALLETS,
  resolveTeamWallets,
  type TeamWalletEntry,
} from './teamWallets';

export const DEFAULT_STELLAR_MAINNET_RPC = 'https://mainnet.sorobanrpc.com';
export const DEFAULT_PARALLAX_CCTP_ENTRY_ID =
  'CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3';

export const USDC_DECIMALS = 7;
export const USDC_STROOPS_PER_UNIT = 10_000_000n;

const EVENT_TOPIC_V1 = 'cross_chain_stock_initiated';
const EVENT_TOPIC_V2 = 'cross_chain_stock_initiated_v2';

export interface RawSorobanEvent {
  readonly id: string;
  readonly type?: string;
  readonly ledger: number;
  readonly ledgerClosedAt: string;
  readonly contractId?: string;
  readonly txHash?: string;
  readonly topic?: readonly string[];
  readonly value?: string;
}

export interface DecodedPurchaseEvent {
  readonly id: string;
  readonly ledger: number;
  readonly ledgerClosedAt: string;
  readonly txHash: string;
  readonly version: 'v1' | 'v2';
  readonly user: string;
  readonly ticker: string;
  readonly amountStroops: bigint;
  readonly netBurnedStroops: bigint;
  readonly feeStroops: bigint;
  readonly xlmSpentStroops: bigint | null;
  readonly destinationDomain: number | null;
  readonly seq: bigint | null;
}

export interface TickerUsageSummary {
  readonly ticker: string;
  readonly purchases: number;
  readonly distinctWallets: number;
  readonly totalUsdcStroops: string;
  readonly totalUsdc: string;
  readonly netBurnedUsdcStroops: string;
  readonly netBurnedUsdc: string;
}

export interface RecentPurchaseSummary {
  readonly id: string;
  readonly ledger: number;
  readonly ledgerClosedAt: string;
  readonly txHash: string;
  readonly version: 'v1' | 'v2';
  readonly user: string;
  readonly ticker: string;
  readonly amountUsdc: string;
  readonly netBurnedUsdc: string;
}

export interface ExcludedTeamSummary {
  readonly walletCount: number;
  readonly activeTeamWallets: number;
  readonly purchases: number;
  readonly totalUsdcStroops: string;
  readonly totalUsdc: string;
  readonly netBurnedUsdcStroops: string;
  readonly netBurnedUsdc: string;
  readonly wallets: readonly TeamWalletEntry[];
}

export interface UsageScanMeta {
  readonly rpcUrl: string;
  readonly contractId: string;
  readonly oldestLedger: number;
  readonly latestLedger: number;
  readonly startLedger: number;
  readonly pagesScanned: number;
  readonly rawEventsScanned: number;
  readonly truncated: boolean;
  readonly fetchedAt: string;
}

export interface UsageReport {
  readonly distinctWallets: number;
  readonly completedPurchases: number;
  readonly totalUsdcStroops: string;
  readonly totalUsdc: string;
  readonly netBurnedUsdcStroops: string;
  readonly netBurnedUsdc: string;
  readonly byTicker: readonly TickerUsageSummary[];
  readonly recentPurchases: readonly RecentPurchaseSummary[];
  readonly excludedTeam: ExcludedTeamSummary;
  readonly meta: UsageScanMeta;
}

export interface FetchUsageOptions {
  readonly rpcUrl?: string;
  readonly contractId?: string;
  readonly startLedger?: number;
  readonly teamWallets?: readonly TeamWalletEntry[];
  readonly extraTeamWalletsCsv?: string;
  readonly pageLimit?: number;
  readonly maxPages?: number;
  readonly fetchImpl?: typeof fetch;
  readonly now?: Date;
}

function toBigInt(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  return null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function decodeScValBase64(b64: string): unknown {
  return scValToNative(xdr.ScVal.fromXDR(b64, 'base64'));
}

/**
 * Formats 7-decimal Stellar USDC stroops as a fixed decimal string without
 * floating-point precision loss.
 */
export function formatUsdcStroops(stroops: bigint, fractionDigits = 2): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / USDC_STROOPS_PER_UNIT;
  const fracRaw = (abs % USDC_STROOPS_PER_UNIT)
    .toString()
    .padStart(USDC_DECIMALS, '0');

  if (fractionDigits <= 0) {
    return `${negative ? '-' : ''}${whole.toString()}`;
  }

  const clampedDigits = Math.min(fractionDigits, USDC_DECIMALS);
  const frac = fracRaw.slice(0, clampedDigits);
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

/**
 * Decodes a raw Stellar RPC `getEvents` entry emitted by `ParallaxCctpEntry`.
 * Returns `null` for non-purchase events (such as `cctp_entry_upgraded`,
 * `xlm_swap_pool_updated`, or `cctp_fees_withdrawn`).
 */
export function decodePurchaseEvent(raw: RawSorobanEvent): DecodedPurchaseEvent | null {
  if (!raw.topic || raw.topic.length < 3 || !raw.value) {
    return null;
  }

  let eventName: unknown;
  let userRaw: unknown;
  let tickerRaw: unknown;
  let payload: unknown;

  try {
    eventName = decodeScValBase64(raw.topic[0]!);
    if (eventName !== EVENT_TOPIC_V1 && eventName !== EVENT_TOPIC_V2) {
      return null;
    }
    userRaw = decodeScValBase64(raw.topic[1]!);
    tickerRaw = decodeScValBase64(raw.topic[2]!);
    payload = decodeScValBase64(raw.value);
  } catch {
    return null;
  }

  if (typeof userRaw !== 'string' || typeof tickerRaw !== 'string') {
    return null;
  }
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const amountStroops = toBigInt(record.amount);
  const netBurnedStroops = toBigInt(record.net_burned);
  const feeStroops = toBigInt(record.fee) ?? 0n;

  if (amountStroops === null || netBurnedStroops === null) {
    return null;
  }

  const user = userRaw.trim().toUpperCase();
  const ticker = tickerRaw.trim().toUpperCase();
  if (!user || !ticker) {
    return null;
  }

  return {
    id: raw.id,
    ledger: raw.ledger,
    ledgerClosedAt: raw.ledgerClosedAt,
    txHash: raw.txHash ?? '',
    version: eventName === EVENT_TOPIC_V2 ? 'v2' : 'v1',
    user,
    ticker,
    amountStroops,
    netBurnedStroops,
    feeStroops,
    xlmSpentStroops: toBigInt(record.xlm_spent),
    destinationDomain: toNumber(record.destination_domain),
    seq: toBigInt(record.seq),
  };
}

/**
 * Aggregates decoded `ParallaxCctpEntry` purchase events into public usage
 * metrics, excluding all wallets in `teamWallets` while tracking excluded team
 * totals separately for auditability.
 */
export function aggregateUsage(
  events: readonly DecodedPurchaseEvent[],
  teamWallets: readonly TeamWalletEntry[] = PARALLAX_TEAM_WALLETS,
  meta: UsageScanMeta,
  extraTeamWalletsCsv?: string
): UsageReport {
  const resolvedTeam = resolveTeamWallets(teamWallets, extraTeamWalletsCsv);
  const seenIds = new Set<string>();

  const externalWallets = new Set<string>();
  const externalPurchases: DecodedPurchaseEvent[] = [];
  let totalUsdcStroops = 0n;
  let netBurnedUsdcStroops = 0n;

  const tickerBuckets = new Map<
    string,
    {
      purchases: number;
      wallets: Set<string>;
      totalStroops: bigint;
      netBurnedStroops: bigint;
    }
  >();

  const activeTeamWallets = new Set<string>();
  let teamPurchases = 0;
  let teamTotalUsdcStroops = 0n;
  let teamNetBurnedUsdcStroops = 0n;

  for (const ev of events) {
    if (seenIds.has(ev.id)) continue;
    seenIds.add(ev.id);

    const normalizedUser = ev.user.trim().toUpperCase();
    if (resolvedTeam.addressSet.has(normalizedUser)) {
      activeTeamWallets.add(normalizedUser);
      teamPurchases += 1;
      teamTotalUsdcStroops += ev.amountStroops;
      teamNetBurnedUsdcStroops += ev.netBurnedStroops;
      continue;
    }

    externalWallets.add(normalizedUser);
    externalPurchases.push(ev);
    totalUsdcStroops += ev.amountStroops;
    netBurnedUsdcStroops += ev.netBurnedStroops;

    let bucket = tickerBuckets.get(ev.ticker);
    if (!bucket) {
      bucket = {
        purchases: 0,
        wallets: new Set<string>(),
        totalStroops: 0n,
        netBurnedStroops: 0n,
      };
      tickerBuckets.set(ev.ticker, bucket);
    }
    bucket.purchases += 1;
    bucket.wallets.add(normalizedUser);
    bucket.totalStroops += ev.amountStroops;
    bucket.netBurnedStroops += ev.netBurnedStroops;
  }

  const byTicker: TickerUsageSummary[] = Array.from(tickerBuckets.entries())
    .map(([ticker, bucket]) => ({
      ticker,
      purchases: bucket.purchases,
      distinctWallets: bucket.wallets.size,
      totalUsdcStroops: bucket.totalStroops.toString(),
      totalUsdc: formatUsdcStroops(bucket.totalStroops, 2),
      netBurnedUsdcStroops: bucket.netBurnedStroops.toString(),
      netBurnedUsdc: formatUsdcStroops(bucket.netBurnedStroops, 2),
    }))
    .sort((a, b) => {
      const diff = BigInt(b.totalUsdcStroops) - BigInt(a.totalUsdcStroops);
      if (diff !== 0n) return diff > 0n ? 1 : -1;
      return a.ticker.localeCompare(b.ticker);
    });

  const recentPurchases: RecentPurchaseSummary[] = [...externalPurchases]
    .sort((a, b) => b.ledger - a.ledger || b.id.localeCompare(a.id))
    .slice(0, 25)
    .map((ev) => ({
      id: ev.id,
      ledger: ev.ledger,
      ledgerClosedAt: ev.ledgerClosedAt,
      txHash: ev.txHash,
      version: ev.version,
      user: ev.user,
      ticker: ev.ticker,
      amountUsdc: formatUsdcStroops(ev.amountStroops, 2),
      netBurnedUsdc: formatUsdcStroops(ev.netBurnedStroops, 2),
    }));

  return {
    distinctWallets: externalWallets.size,
    completedPurchases: externalPurchases.length,
    totalUsdcStroops: totalUsdcStroops.toString(),
    totalUsdc: formatUsdcStroops(totalUsdcStroops, 2),
    netBurnedUsdcStroops: netBurnedUsdcStroops.toString(),
    netBurnedUsdc: formatUsdcStroops(netBurnedUsdcStroops, 2),
    byTicker,
    recentPurchases,
    excludedTeam: {
      walletCount: resolvedTeam.entries.length,
      activeTeamWallets: activeTeamWallets.size,
      purchases: teamPurchases,
      totalUsdcStroops: teamTotalUsdcStroops.toString(),
      totalUsdc: formatUsdcStroops(teamTotalUsdcStroops, 2),
      netBurnedUsdcStroops: teamNetBurnedUsdcStroops.toString(),
      netBurnedUsdc: formatUsdcStroops(teamNetBurnedUsdcStroops, 2),
      wallets: resolvedTeam.entries,
    },
    meta,
  };
}

interface JsonRpcResponse<T> {
  result?: T;
  error?: { code: number; message: string };
}

interface GetLatestLedgerResult {
  sequence: number;
}

interface GetEventsResult {
  events?: RawSorobanEvent[];
  latestLedger?: number;
  oldestLedger?: number;
  cursor?: string;
}

async function rpcCall<T>(
  fetchImpl: typeof fetch,
  rpcUrl: string,
  method: string,
  params?: Record<string, unknown>
): Promise<T> {
  const body: Record<string, unknown> = {
    jsonrpc: '2.0',
    id: 1,
    method,
  };
  if (params !== undefined) {
    body.params = params;
  }

  const res = await fetchImpl(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Stellar RPC ${method} returned HTTP ${res.status}`);
  }

  const json = (await res.json()) as JsonRpcResponse<T>;
  if (json.error) {
    throw new Error(`Stellar RPC ${method} error (${json.error.code}): ${json.error.message}`);
  }
  if (!json.result) {
    throw new Error(`Stellar RPC ${method} returned an empty result`);
  }
  return json.result;
}

/**
 * Reads `ParallaxCctpEntry` contract events from Stellar RPC `getEvents` across
 * the full available retention window (or from `startLedger`), advancing through
 * empty ledger chunks via cursor pagination, and returns the aggregated report.
 */
export async function fetchParallaxUsage(
  options: FetchUsageOptions = {}
): Promise<UsageReport> {
  const rpcUrl = options.rpcUrl ?? DEFAULT_STELLAR_MAINNET_RPC;
  const contractId = options.contractId ?? DEFAULT_PARALLAX_CCTP_ENTRY_ID;
  const pageLimit = Math.min(Math.max(options.pageLimit ?? 200, 1), 1000);
  const maxPages = Math.max(options.maxPages ?? 100, 1);
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? new Date();

  const latestInfo = await rpcCall<GetLatestLedgerResult>(
    fetchImpl,
    rpcUrl,
    'getLatestLedger'
  );
  const latestLedger = latestInfo.sequence;

  const probe = await rpcCall<GetEventsResult>(fetchImpl, rpcUrl, 'getEvents', {
    startLedger: Math.max(1, latestLedger - 10),
    filters: [{ type: 'contract', contractIds: [contractId] }],
    pagination: { limit: 1 },
  });

  const oldestLedger = probe.oldestLedger ?? Math.max(1, latestLedger - 17_280);
  const effectiveLatest = probe.latestLedger ?? latestLedger;
  const startLedger =
    options.startLedger !== undefined
      ? Math.max(options.startLedger, oldestLedger)
      : oldestLedger;

  const decoded: DecodedPurchaseEvent[] = [];
  let cursor: string | undefined;
  let pagesScanned = 0;
  let rawEventsScanned = 0;
  let truncated = false;

  while (pagesScanned < maxPages) {
    pagesScanned += 1;
    const params: Record<string, unknown> = {
      filters: [{ type: 'contract', contractIds: [contractId] }],
      pagination: cursor ? { cursor, limit: pageLimit } : { limit: pageLimit },
    };
    if (!cursor) {
      params.startLedger = startLedger;
    }

    const page = await rpcCall<GetEventsResult>(fetchImpl, rpcUrl, 'getEvents', params);
    const rawEvents = page.events ?? [];
    rawEventsScanned += rawEvents.length;

    for (const raw of rawEvents) {
      const parsed = decodePurchaseEvent(raw);
      if (parsed) {
        decoded.push(parsed);
      }
    }

    const nextCursor = page.cursor;
    if (!nextCursor || nextCursor === cursor) {
      break;
    }
    cursor = nextCursor;

    if (pagesScanned === maxPages) {
      truncated = true;
    }
  }

  return aggregateUsage(
    decoded,
    options.teamWallets ?? PARALLAX_TEAM_WALLETS,
    {
      rpcUrl,
      contractId,
      oldestLedger,
      latestLedger: effectiveLatest,
      startLedger,
      pagesScanned,
      rawEventsScanned,
      truncated,
      fetchedAt: now.toISOString(),
    },
    options.extraTeamWalletsCsv ??
      process.env.PARALLAX_TEAM_WALLETS ??
      process.env.NEXT_PUBLIC_PARALLAX_TEAM_WALLETS
  );
}
