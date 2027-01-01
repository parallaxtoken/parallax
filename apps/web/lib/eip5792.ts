import { numberToHex, type Address, type Hex } from 'viem';

export interface Eip5792Call {
  to: Address;
  data: Hex;
  /** Native coin to send, in wei, as a decimal string. */
  value?: string;
}

export interface Eip5792BatchResult {
  /** True when the wallet accepted EIP-5792 atomic batching (1 signature). */
  batched: boolean;
  /** True when the batch was submitted but polling timed out before receipt arrived (do NOT auto-retry!). */
  pendingHashless: boolean;
  /** Final confirmed transaction hash from the batch receipts (empty if !batched or pendingHashless). */
  txHash: string;
}

interface Eip1193WalletClient {
  request: (args: { method: string; params: unknown[] }) => Promise<unknown>;
}

export type Eip5792CapabilityState = 'atomic' | 'sequential' | 'unknown';

/**
 * Probes `wallet_getCapabilities` (EIP-5792 v2.0.0 & v1.0) so the UI can honestly display
 * whether the connected Base wallet batches `[approve, sell]` into 1 atomic signature
 * (Coinbase Smart Wallet, MetaMask EIP-7702 Smart Accounts, etc.) or executes 2 EOA steps.
 */
export async function detectEip5792AtomicSupport(params: {
  walletClient: unknown;
  from: Address;
  chainIdHex?: Hex;
}): Promise<Eip5792CapabilityState> {
  const { walletClient, from, chainIdHex = '0x2105' } = params;
  if (!walletClient || !from) return 'unknown';

  const client = walletClient as Eip1193WalletClient;
  const targetHex = chainIdHex.toLowerCase();
  const paramVariants: unknown[][] = [[from, [chainIdHex]], [from]];

  for (const reqParams of paramVariants) {
    try {
      const raw = (await client.request({
        method: 'wallet_getCapabilities',
        params: reqParams,
      })) as Record<string, { atomic?: { status?: string }; atomicBatch?: { supported?: boolean } }> | null;

      if (!raw || typeof raw !== 'object') continue;
      const entryKey = Object.keys(raw).find((k) => k.toLowerCase() === targetHex);
      const cap = entryKey ? raw[entryKey] : undefined;
      if (!cap) return 'sequential';

      const status = cap.atomic?.status?.toLowerCase();
      if (status === 'supported' || status === 'ready' || cap.atomicBatch?.supported === true) {
        return 'atomic';
      }
      return 'sequential';
    } catch {
      // Try the next parameter shape, then fall back cleanly to 'sequential'
    }
  }

  return 'sequential';
}

function isUserRejection(err: unknown): boolean {
  const errObj = err as { code?: number; message?: string; shortMessage?: string; cause?: { code?: number } };
  if (errObj?.code === 4001 || errObj?.cause?.code === 4001) return true;
  const msg = `${errObj?.shortMessage || ''} ${errObj?.message || ''}`;
  return /user rejected|user denied|cancelled|canceled|rejected the request/i.test(msg);
}

/**
 * Attempts EIP-5792 atomic batch execution (1 single wallet popup for `[approve, sell/burn]`).
 *
 * Tries finalized **EIP-5792 v2.0.0** (`atomicRequired: true`) first — required by MetaMask
 * EIP-7702 Smart Accounts, Rabby, and modern Rainbow/WalletConnect wallets — and falls back to
 * legacy **v1.0** only if the wallet rejects `2.0.0` (never after a user rejection `code 4001`).
 *
 * Returns `{ batched: false }` only when the wallet genuinely does not support EIP-5792, so the
 * caller can safely fall back to sequential EOA transactions.
 */
export async function sendEip5792AtomicBatch(params: {
  walletClient: unknown;
  from: Address;
  chainIdHex?: Hex;
  calls: Eip5792Call[];
  onSubmitted?: () => void;
  revertLabel?: string;
}): Promise<Eip5792BatchResult> {
  const {
    walletClient,
    from,
    chainIdHex = '0x2105', // Base Mainnet (8453)
    calls,
    onSubmitted,
    revertLabel = 'Base atomic batch transaction',
  } = params;

  if (!walletClient || calls.length <= 1) {
    return { batched: false, pendingHashless: false, txHash: '' };
  }

  const client = walletClient as Eip1193WalletClient;
  const formattedCalls = calls.map((c) => ({
    to: c.to,
    data: c.data,
    ...(BigInt(c.value ?? 0) > 0n ? { value: numberToHex(BigInt(c.value!)) } : {}),
  }));

  // Try EIP-5792 v2.0.0 (MetaMask EIP-7702 / modern smart accounts) first, then v1.0 fallback.
  const payloads: Array<Record<string, unknown>> = [
    {
      version: '2.0.0',
      from,
      chainId: chainIdHex,
      atomicRequired: true,
      calls: formattedCalls,
    },
    {
      version: '1.0',
      from,
      chainId: chainIdHex,
      calls: formattedCalls.map((c) => ({ value: '0x0', ...c })),
    },
  ];

  let batchId: string | undefined;
  for (const payload of payloads) {
    try {
      const batchResult = (await client.request({
        method: 'wallet_sendCalls',
        params: [payload],
      })) as string | { id?: string };
      batchId = typeof batchResult === 'string' ? batchResult : batchResult?.id;
      if (batchId) break;
    } catch (err) {
      if (isUserRejection(err)) {
        // User explicitly cancelled — stop immediately, never open a 2nd popup!
        throw err;
      }
      // Otherwise try next EIP-5792 version (or fall back to sequential EOA txs if both fail)
    }
  }

  if (!batchId) {
    return { batched: false, pendingHashless: false, txHash: '' };
  }

  onSubmitted?.();

  for (let i = 0; i < 35; i += 1) {
    await new Promise((r) => setTimeout(r, 2_000));
    const st = (await client.request({
      method: 'wallet_getCallsStatus',
      params: [batchId],
    })) as {
      status?: string | number;
      receipts?: Array<{ transactionHash?: string; status?: string }>;
    };

    const statusNum = typeof st?.status === 'number' ? st.status : Number(st?.status);
    const isConfirmed = st?.status === 'CONFIRMED' || statusNum === 200;
    const isFailed = st?.status === 'FAILED' || (Number.isFinite(statusNum) && statusNum >= 400);

    if (isFailed) {
      throw new Error(`${revertLabel} reverted on-chain.`);
    }
    if (isConfirmed && st.receipts?.length) {
      const lastReceipt = st.receipts[st.receipts.length - 1];
      if (lastReceipt?.status && lastReceipt.status !== '0x1' && lastReceipt.status !== 'success') {
        throw new Error(`${revertLabel} reverted inside atomic batch.`);
      }
      return {
        batched: true,
        pendingHashless: false,
        txHash: lastReceipt?.transactionHash ?? '',
      };
    }
  }

  // Batch was submitted to the wallet — never allow caller to silently send duplicate sequential txs.
  return { batched: true, pendingHashless: true, txHash: '' };
}
