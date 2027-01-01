import { ROBINHOOD_CHAIN_SPEC } from '@parallax/registry';

/**
 * A wallet must hold its network's own coin before it can send anything, a sale included. A Robinhood buy
 * therefore delivers a little ETH beside the shares when the buyer's wallet has too little of it.
 */
export const GAS_TOP_UP_MICRO = 150_000n; // $0.15 of USDC
/** What a wallet sets aside before it will send a sale, measured at 0.0000442 ETH on 2027-01-01. */
export const MIN_GAS_WEI = 50_000_000_000_000n;
const MIN_STOCK_MICRO = 1_000_000n;

/** The part of an order to deliver as ETH: nothing when the wallet has enough, or the order is too small to split. */
export function gasTopUpMicro(netUsdcMicro: bigint, balanceWei: bigint | null): bigint {
  if (balanceWei !== null && balanceWei >= MIN_GAS_WEI) return 0n;
  return netUsdcMicro - GAS_TOP_UP_MICRO >= MIN_STOCK_MICRO ? GAS_TOP_UP_MICRO : 0n;
}

/** The wallet's ETH on Robinhood Chain, or null when it cannot be read. */
export async function robinhoodEthBalance(address: string): Promise<bigint | null> {
  try {
    const res = await fetch(ROBINHOOD_CHAIN_SPEC.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] }),
      signal: AbortSignal.timeout(5_000),
      cache: 'no-store',
    });
    const { result } = (await res.json()) as { result?: string };
    return result && /^0x[0-9a-f]+$/i.test(result) ? BigInt(result) : null;
  } catch {
    return null;
  }
}

/** The top-up's own row in the order log is named after the share delivery that it belongs to. */
export const gasRowKey = (swapHash: string) => `gas:${swapHash}`;

export type GasCoin = 'ETH' | 'USDC';
type Receipt = 'success' | 'reverted' | null;

export interface GasTopUpSteps<Tx> {
  /** The reserved row, or null when this order has no top-up. Throws when the log cannot be read. */
  read(): Promise<{ status: string; coin: string; hash: string; updatedAtMs: number } | null>;
  /** Atomic claim: only one caller ever gets `acquired`. */
  claim(): Promise<{ acquired: boolean; hash?: string; rawTx?: string }>;
  ethTransfer(): Promise<Tx | null>;
  usdcTransfer(): Tx;
  sign(tx: Tx): Promise<{ hash: string; rawTx: string }>;
  store(row: { status: 'SETTLING' | 'SETTLED' | 'FAILED'; coin: GasCoin; hash: string; rawTx?: string }): Promise<boolean>;
  broadcast(rawTx: string): Promise<void>;
  receipt(hash: string, wait: boolean): Promise<Receipt>;
}

const STUCK_MS = 5 * 60_000;

/**
 * Pays a reserved top-up once. Call it only after the shares have landed. Each transfer is stored before it is sent,
 * so a retry can only resend the same one. If ETH cannot be sent, the buyer gets the same amount as USDC on Base.
 */
export async function payGasTopUp<Tx>(steps: GasTopUpSteps<Tx>): Promise<GasCoin | 'none' | 'pending'> {
  try {
    const row = await steps.read();
    if (!row) return 'none';
    const coin: GasCoin = row.coin === 'USDC' ? 'USDC' : 'ETH';
    if (row.status === 'SETTLED') return coin;

    const settle = async (c: GasCoin, hash: string, outcome: Receipt): Promise<GasCoin | 'pending'> => {
      if (outcome === null) return 'pending';
      const stored = await steps.store({ status: outcome === 'success' ? 'SETTLED' : 'FAILED', coin: c, hash: outcome === 'success' ? hash : '' });
      return outcome === 'success' && stored ? c : 'pending';
    };

    const lock = await steps.claim();
    if (!lock.acquired) {
      if (!lock.hash?.startsWith('0x')) return 'pending';
      const outcome = await steps.receipt(lock.hash, false);
      if (outcome === null) {
        // Delivered shares are not held back for ever by a transfer that the network dropped.
        if (Date.now() - row.updatedAtMs > STUCK_MS) return 'none';
        if (lock.rawTx) await steps.broadcast(lock.rawTx).catch(() => undefined);
      }
      return await settle(coin, lock.hash, outcome);
    }

    const eth = row.status === 'FAILED' ? null : await steps.ethTransfer();
    const sent: GasCoin = eth ? 'ETH' : 'USDC';
    const { hash, rawTx } = await steps.sign(eth ?? steps.usdcTransfer());
    if (!(await steps.store({ status: 'SETTLING', coin: sent, hash, rawTx }))) return 'pending';
    await steps.broadcast(rawTx).catch(() => undefined);
    return await settle(sent, hash, await steps.receipt(hash, true));
  } catch {
    return 'pending';
  }
}
