import { openTokenAccount, solanaUsdcAccount } from './solanaTx';
import 'server-only';
import { createHash, createPrivateKey, createPublicKey, sign as cryptoSign } from 'node:crypto';
import {
  ROBINHOOD_CHAIN_SPEC,
  SOLANA_USDC_MINT,
  SOLANA_VERIFIED_STOCKS,
  STELLAR_MAINNET_CCTP,
  encodeSolanaRecipient32,
  robinhoodRawToUnderlyingSharesWad,
  type FlagshipStockTicker,
  parseOrderSymbol,
  baseTokenFor,
  robinhoodTokenFor,
  bscTokenFor,
} from '@parallax/registry';
import { wadFromDecimal } from '@parallax/kernel';
import { fetchRobinhoodAsset } from './robinhood';
import { Keypair, StrKey, rpc } from '@stellar/stellar-sdk';
import {
  PLAIN_ACCOUNT_ONLY,
  isValidStellarAddress,
  validateStellarAddress,
} from '@/lib/stellarAddress';
import {
  base58Encode,
  decodeRecipient32,
  extractBuyIntentFromStellarEnvelope,
} from '@/lib/cctpEnvelope';
import {
  SEP53_PREFIX,
  deliveryIntentTransferId,
  parseDeliveryIntentMessage,
  type DeliveryIntentPayload,
  type DeliveryIntentTicker,
} from '@/lib/deliveryIntent';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  formatEther,
  getAddress,
  http,
  keccak256,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { acquireIrisBudget } from './iris';
import { minRawForShares, slippageBpsForFloor } from '@/lib/shareFloor';
import { GAS_TOP_UP_MICRO, MIN_GAS_WEI, gasRowKey, gasTopUpMicro, payGasTopUp, robinhoodEthBalance } from './gasTopUp';

const STELLAR_MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const STELLAR_MAINNET_RPC = 'https://mainnet.sorobanrpc.com';
const BASE_MAINNET_RPC = process.env.BASE_MAINNET_RPC_URL || 'https://mainnet.base.org';
const SOLANA_MAINNET_RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const;
const BSC_USDC_ADDRESS = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' as const;
const PARALLAX_CCTP_ENTRY_ID =
  process.env.NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID ||
  'CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3';
// Strict allowlist of official Base Mainnet swap/bridge routers (never approve or call arbitrary API targets)
const BASE_ALLOWED_SWAP_ROUTERS = new Set<string>([
  '0x6131b5fae19ea4f9d964eac0408e4408b66337b5', // KyberSwap MetaAggregationRouterV2 (Base)
  '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae', // LI.FI Diamond (Base)
]);
const MAX_BRIDGE_ETH_VALUE_WEI = 5_000_000_000_000_000n; // 0.005 ETH max for Base->BSC bridge fee
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

export interface SettlerStatusSummary {
  ok: true;
  baseSettlerAddress: string | null;
  baseAutoSettleReady: boolean;
  baseEthBalance: number;
  solanaSettlerAddress: string | null;
  solanaSettlerUsdcAccount: string | null;
  solanaAutoSettleReady: boolean;
  solanaSolBalance: number;
}

export interface SettleResult {
  ok: boolean;
  state:
    | 'SETTLED'
    | 'SETTLING'
    | 'REFUNDED'
    | 'WAITING_FOR_CIRCLE'
    | 'DIRECT_USDC_DELIVERED'
    | 'SWAP_ROUTE_UNAVAILABLE'
    | 'INSUFFICIENT_SETTLER_BALANCE'
    | 'ERROR';
  txHash: string;
  ticker?: DeliveryIntentTicker;
  destinationDomain?: number;
  destinationChain?: string;
  recipient?: string;
  netUsdcAmount?: string;
  stockSymbol?: string;
  stockTokenAddress?: string;
  stockAmount?: string;
  settlementTxHash?: string;
  stockExplorerUrl?: string;
  walletTokenUrl?: string;
  note?: string;
  error?: string;
}

const recordTransferRef = makeFunctionReference<
  'mutation',
  {
    secret: string;
    transferId: string;
    stellarTxHash: string;
    userAddress: string;
    ticker: string;
    destinationNetwork: string;
    destinationDomain: number;
    routeMode: string;
    mintRecipient: string;
    amountUsdc: number;
    minSharesWad: string;
    status: string;
    rawTx?: string;
    txExpiry?: number;
  },
  string
>('transfers:record');

const getTransferByIdRef = makeFunctionReference<
  'query',
  { transferId: string },
  {
    transferId: string;
    stellarTxHash: string;
    userAddress: string;
    ticker: string;
    destinationNetwork: string;
    destinationDomain: number;
    routeMode: string;
    mintRecipient: string;
    amountUsdc: number;
    minSharesWad: string;
    status: string;
    updatedAtMs: number;
  } | null
>('transfers:getByTransferId');

const claimSettlementRef = makeFunctionReference<
  'mutation',
  {
    secret: string;
    stellarTxHash: string;
    userAddress: string;
    ticker: string;
    destinationNetwork: string;
    destinationDomain: number;
    settlerAddress: string;
    amountUsdc: number;
  },
  {
    acquired: boolean;
    existingStatus?: string;
    existingSwapHash?: string;
    existingStockAmount?: string;
    existingRecipient?: string;
    existingDestinationNetwork?: string;
    existingAmountUsdc?: number;
    existingRawTx?: string;
    existingTxExpiry?: number;
  }
>('transfers:claimSettlement');

// Per-instance in-memory guard preventing concurrent duplicate swaps in the same lambda
const localSettlementCache = new Map<string, SettleResult>();
const localIntentCache = new Map<string, DeliveryIntentPayload>();

export interface SignedIntentInput {
  message: string;
  signatureBase64: string;
  signerAddress: string;
}

/**
 * Verifies a Stellar SEP-53 Ed25519 signature over `SHA256("Stellar Signed Message:\n" + message)`.
 * Handles both standard 64-byte base64 signatures and older Freighter v3 double-base64 Buffers.
 */
export function verifySep53Signature(
  userPublicKey: string,
  message: string,
  signatureBase64: string
): boolean {
  if (!isValidStellarAddress(userPublicKey, PLAIN_ACCOUNT_ONLY)) return false;
  const cleanSig = signatureBase64.trim();
  if (!cleanSig) return false;

  let sigBuf: Buffer;
  try {
    sigBuf = Buffer.from(cleanSig, 'base64');
    // Older Freighter builds returned a Buffer containing an ASCII base64 string (88 bytes)
    if (sigBuf.length === 88) {
      const inner = Buffer.from(sigBuf.toString('utf8'), 'base64');
      if (inner.length === 64) sigBuf = inner;
    }
  } catch {
    return false;
  }
  if (sigBuf.length !== 64) return false;

  const sep53Digest = createHash('sha256')
    .update(Buffer.concat([Buffer.from(SEP53_PREFIX, 'utf8'), Buffer.from(message, 'utf8')]))
    .digest();

  try {
    const kp = Keypair.fromPublicKey(userPublicKey);
    return kp.verify(sep53Digest, sigBuf);
  } catch {
    return false;
  }
}

function validateAndNormalizeIntent(
  input: SignedIntentInput
): { ok: true; payload: DeliveryIntentPayload; intentId: string } | { ok: false; error: string } {
  const payload = parseDeliveryIntentMessage(input.message);
  if (!payload) {
    return { ok: false, error: 'Malformed Parallax Auto-Delivery Intent message.' };
  }
  const userCheck = validateStellarAddress(payload.user, {
    allowedKinds: PLAIN_ACCOUNT_ONLY,
    fieldLabel: 'Stellar intent account',
  });
  if (!userCheck.valid) {
    return { ok: false, error: userCheck.error! };
  }
  if (input.signerAddress.trim() && input.signerAddress.trim() !== payload.user) {
    return { ok: false, error: 'Signer address does not match Stellar Account in intent.' };
  }
  if (payload.destinationDomain !== 6 && payload.destinationDomain !== 5) {
    return { ok: false, error: `Auto-delivery is only supported for domain 6 (BSC) and domain 5 (Solana).` };
  }

  let normalizedRecipient = payload.recipient.trim();
  if (payload.destinationDomain === 6) {
    try {
      normalizedRecipient = getAddress(normalizedRecipient);
    } catch {
      return { ok: false, error: 'Invalid EVM 0x recipient address in signed intent.' };
    }
  } else {
    try {
      encodeSolanaRecipient32(normalizedRecipient);
    } catch {
      return { ok: false, error: 'Invalid Solana Base58 recipient address in signed intent.' };
    }
  }

  const deadlineNum = Number(payload.deadlineSec);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(deadlineNum) || deadlineNum < nowSec - 300 || deadlineNum > nowSec + 21_600) {
    return { ok: false, error: 'Intent deadline is expired or too far in the future.' };
  }

  if (!verifySep53Signature(payload.user, input.message, input.signatureBase64)) {
    return { ok: false, error: 'Invalid SEP-53 Ed25519 signature for this Stellar account.' };
  }

  const normalized: DeliveryIntentPayload = { ...payload, recipient: normalizedRecipient };
  const intentId = deliveryIntentTransferId(normalized);
  return { ok: true, payload: normalized, intentId };
}

export async function registerSignedDeliveryIntent(
  input: SignedIntentInput
): Promise<{ status: number; body: { ok: boolean; intentId?: string; recipient?: string; error?: string } }> {
  const check = validateAndNormalizeIntent(input);
  if (!check.ok) {
    return { status: 400, body: { ok: false, error: check.error } };
  }
  const { payload, intentId } = check;

  localIntentCache.set(intentId, payload);
  const persisted = await writeConvexSettlement({
    txHash: intentId,
    userAddress: payload.user,
    ticker: payload.ticker,
    destinationNetwork: payload.destinationDomain === 5 ? 'Solana' : 'Base',
    destinationDomain: payload.destinationDomain,
    stockTxHash: payload.recipient, // `routeMode` stores the verified user recipient wallet
    settlerAddress: payload.recipient,
    amountUsdc: Number(payload.amountStroops) / 1e7,
    stockAmount: payload.amountStroops, // `minSharesWad` stores exact stroops for strict on-chain match
    status: 'INTENT_SIGNED',
  });
  if (!persisted) {
    return {
      status: 503,
      body: {
        ok: false,
        error: 'Could not durably persist signed delivery intent (Convex unavailable). Retry before burning.',
      },
    };
  }

  return { status: 200, body: { ok: true, intentId, recipient: payload.recipient } };
}

async function lookupVerifiedIntent(params: {
  user: string;
  ticker: DeliveryIntentTicker;
  destinationDomain: number;
  amountStroops: string;
  deadlineSec: string;
  fallbackSignedIntent?: SignedIntentInput;
}): Promise<DeliveryIntentPayload | null> {
  const intentId = deliveryIntentTransferId(params);

  const cached = localIntentCache.get(intentId);
  if (
    cached &&
    cached.user === params.user &&
    cached.ticker === params.ticker &&
    cached.destinationDomain === params.destinationDomain &&
    cached.amountStroops === params.amountStroops
  ) {
    return cached;
  }

  const convexUrl = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
  if (convexUrl) {
    try {
      const client = new ConvexHttpClient(convexUrl);
      const match = await client.query(getTransferByIdRef, { transferId: intentId });
      if (
        match &&
        match.status === 'INTENT_SIGNED' &&
        match.userAddress === params.user &&
        match.ticker === params.ticker &&
        match.destinationDomain === params.destinationDomain &&
        match.minSharesWad === params.amountStroops &&
        match.routeMode
      ) {
        const recovered: DeliveryIntentPayload = {
          user: match.userAddress,
          ticker: match.ticker as DeliveryIntentTicker,
          destinationDomain: match.destinationDomain,
          recipient: match.routeMode,
          amountStroops: match.minSharesWad,
          deadlineSec: params.deadlineSec,
        };
        localIntentCache.set(intentId, recovered);
        return recovered;
      }
    } catch {
      /* fallback below */
    }
  }

  if (params.fallbackSignedIntent) {
    const check = validateAndNormalizeIntent(params.fallbackSignedIntent);
    if (
      check.ok &&
      check.intentId === intentId &&
      check.payload.amountStroops === params.amountStroops
    ) {
      localIntentCache.set(intentId, check.payload);
      return check.payload;
    }
  }

  return null;
}

function hex32ToBytes(hex: string): Uint8Array | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) return null;
  return Buffer.from(hex.slice(2), 'hex');
}

function getBaseSettlerAccount() {
  const raw = (process.env.BASE_SETTLER_PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY || '').trim();
  if (!raw) return null;
  const normalized = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
  try {
    return privateKeyToAccount(normalized);
  } catch {
    return null;
  }
}

function getSolanaSettlerKeys(): {
  address: string;
  publicKeyBytes: Uint8Array;
  seed: Uint8Array;
  /** Where Circle mints this wallet's USDC. */
  usdcAccount: string;
  privateKey: ReturnType<typeof createPrivateKey>;
} | null {
  const raw = (process.env.SOLANA_SETTLER_PRIVATE_KEY || '').trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) return null;
  try {
    const seed = Buffer.from(raw, 'hex');
    const privateKey = createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
      format: 'der',
      type: 'pkcs8',
    });
    const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
    const publicKeyBytes = new Uint8Array(spki.subarray(-32));
    const address = base58Encode(publicKeyBytes);
    return {
      address,
      publicKeyBytes,
      seed: new Uint8Array(seed),
      usdcAccount: solanaUsdcAccount(address),
      privateKey,
    };
  } catch {
    return null;
  }
}

function readCompactU16(buf: Uint8Array, offset: number): { value: number; nextOffset: number } {
  let len = 0;
  let size = 0;
  for (;;) {
    const elem = buf[offset + size]!;
    len |= (elem & 0x7f) << (size * 7);
    size += 1;
    if ((elem & 0x80) === 0) break;
  }
  return { value: len, nextOffset: offset + size };
}

function signSolanaTransactionBase64(
  base64Tx: string,
  signerPubkey: Uint8Array,
  privateKey: ReturnType<typeof createPrivateKey>
): string {
  const raw = Buffer.from(base64Tx, 'base64');
  const { value: numSigs, nextOffset: sigsStart } = readCompactU16(raw, 0);
  const msgStart = sigsStart + numSigs * 64;
  const messageBytes = raw.subarray(msgStart);

  // Locate signer key index inside message (handles both legacy and v0 versioned txs)
  const isV0 = (messageBytes[0]! & 0x80) !== 0;
  const headerLen = isV0 ? 4 : 3;
  const { value: numKeys, nextOffset: keysStart } = readCompactU16(messageBytes, headerLen);

  let signerIndex = 0;
  for (let i = 0; i < Math.min(numKeys, numSigs); i += 1) {
    const keySlice = messageBytes.subarray(keysStart + i * 32, keysStart + (i + 1) * 32);
    if (Buffer.compare(keySlice, signerPubkey) === 0) {
      signerIndex = i;
      break;
    }
  }

  const signature = cryptoSign(null, messageBytes, privateKey);
  signature.copy(raw, sigsStart + signerIndex * 64);
  return raw.toString('base64');
}

async function solanaRpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(SOLANA_MAINNET_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (json.error || json.result === undefined) {
    throw new Error(json.error?.message || `Solana RPC ${method} failed`);
  }
  return json.result;
}

export async function getSettlerReadiness(): Promise<SettlerStatusSummary> {
  const baseAcc = getBaseSettlerAccount();
  const solKeys = getSolanaSettlerKeys();

  let baseEthBalance = 0;
  let solanaSolBalance = 0;
  let solanaUsdcOpen = false;

  await Promise.all([
    baseAcc
      ? (async () => {
          try {
            const client = createPublicClient({ chain: base, transport: http(BASE_MAINNET_RPC) });
            const wei = await client.getBalance({ address: baseAcc.address });
            baseEthBalance = Number(formatEther(wei));
          } catch {
            baseEthBalance = 0;
          }
        })()
      : Promise.resolve(),
    solKeys
      ? (async () => {
          try {
            const [r, usdc] = await Promise.all([
              solanaRpc<{ value?: number }>('getBalance', [solKeys.address]),
              solanaRpc<{ value?: unknown }>('getAccountInfo', [solKeys.usdcAccount, { encoding: 'base64' }]),
            ]);
            solanaSolBalance = Number(r.value ?? 0) / 1_000_000_000;
            solanaUsdcOpen = Boolean(usdc.value);
            // Opened once, as soon as the delivery wallet has SOL. Solana orders stay manual until it exists.
            if (!solanaUsdcOpen && solanaSolBalance >= 0.01) {
              solanaUsdcOpen = Boolean(await openTokenAccount(solKeys.seed, solKeys.address, SOLANA_USDC_MINT).catch(() => null));
            }
          } catch {
            solanaSolBalance = 0;
          }
        })()
      : Promise.resolve(),
  ]);

  return {
    ok: true,
    baseSettlerAddress: baseAcc?.address ?? null,
    baseAutoSettleReady: Boolean(baseAcc && baseEthBalance >= 0.0004),
    baseEthBalance,
    solanaSettlerAddress: solKeys?.address ?? null,
    solanaSettlerUsdcAccount: solKeys?.usdcAccount ?? null,
    solanaAutoSettleReady: Boolean(solKeys && solanaUsdcOpen && solanaSolBalance >= 0.01),
    solanaSolBalance,
  };
}

function normalizeEvmAddressHex(raw: string): string {
  const hex = raw.trim().replace(/^0x/i, '').toLowerCase();
  if (hex.length >= 40) return `0x${hex.slice(-40)}`;
  return `0x${hex}`;
}

async function readConvexSettlement(txHash: string): Promise<SettleResult | null> {
  const convexUrl = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) return null;
  try {
    const client = new ConvexHttpClient(convexUrl);
    const match = await client.query(getTransferByIdRef, { transferId: txHash });
    if (!match) return null;
    if (match.status === 'SETTLED') {
      return {
        ok: true,
        state: 'SETTLED',
        txHash,
        ticker: match.ticker as DeliveryIntentTicker,
        destinationDomain: match.destinationDomain,
        destinationChain: match.destinationNetwork,
        recipient: match.userAddress,
        netUsdcAmount: match.amountUsdc.toFixed(6),
        stockAmount: match.minSharesWad,
        settlementTxHash: match.routeMode,
        stockExplorerUrl:
          match.destinationDomain === 5
            ? `https://solscan.io/tx/${match.routeMode}`
            : match.destinationNetwork === 'Base'
              ? `https://basescan.org/tx/${match.routeMode}`
              : `https://scan.li.fi/tx/${match.routeMode}`,
      };
    }
    if (match.status === 'REFUNDED') {
      return {
        ok: true,
        state: 'REFUNDED',
        txHash,
        ticker: match.ticker as DeliveryIntentTicker,
        destinationDomain: match.destinationDomain,
        destinationChain: match.destinationNetwork,
        recipient: match.userAddress,
        netUsdcAmount: match.amountUsdc.toFixed(6),
        settlementTxHash: match.routeMode,
        stockExplorerUrl: `https://basescan.org/tx/${match.routeMode}`,
        note: `Base stock swap was unavailable or missed slippage; refunded ${match.amountUsdc.toFixed(6)} Base USDC directly to ${match.userAddress}.`,
      };
    }
    if (match.status === 'SETTLING' && (!match.routeMode || match.routeMode.length <= 10) && Date.now() - match.updatedAtMs < 90_000) {
      return {
        ok: true,
        state: 'SETTLING',
        txHash,
        note: 'Auto-settlement is currently in progress.',
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function acquireConvexSettlementLock(params: {
  txHash: string;
  userAddress: string;
  ticker: string;
  destinationNetwork: string;
  destinationDomain: number;
  settlerAddress: string;
  amountUsdc: number;
}): Promise<
  | { ok: true }
  | {
      ok: false;
      reason: 'CONFLICT' | 'UNAVAILABLE';
      existingStatus?: string;
      existingSwapHash?: string;
      existingStockAmount?: string;
      existingRecipient?: string;
      existingDestinationNetwork?: string;
      existingAmountUsdc?: number;
      existingRawTx?: string;
      existingTxExpiry?: number;
      error?: string;
    }
> {
  const convexUrl = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
  const secret = process.env.IRIS_BUDGET_SECRET;
  if (!convexUrl || !secret) {
    return {
      ok: false,
      reason: 'UNAVAILABLE',
      error: 'Durable Convex settlement lock is not configured (fail-closed to prevent double-settlement).',
    };
  }
  try {
    const client = new ConvexHttpClient(convexUrl);
    const res = await client.mutation(claimSettlementRef, {
      secret,
      stellarTxHash: params.txHash,
      userAddress: params.userAddress,
      ticker: params.ticker,
      destinationNetwork: params.destinationNetwork,
      destinationDomain: params.destinationDomain,
      settlerAddress: params.settlerAddress,
      amountUsdc: params.amountUsdc,
    });
    if (res.acquired) return { ok: true };
    return {
      ok: false,
      reason: 'CONFLICT',
      existingStatus: res.existingStatus,
      existingSwapHash: res.existingSwapHash,
      existingStockAmount: res.existingStockAmount,
      existingRecipient: res.existingRecipient,
      existingDestinationNetwork: res.existingDestinationNetwork,
      existingAmountUsdc: res.existingAmountUsdc,
      existingRawTx: res.existingRawTx,
      existingTxExpiry: res.existingTxExpiry,
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'UNAVAILABLE',
      error: `Failed to acquire durable settlement lock: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function writeConvexSettlement(params: {
  txHash: string;
  userAddress: string;
  ticker: string;
  destinationNetwork: string;
  destinationDomain: number;
  stockTxHash: string;
  settlerAddress: string;
  amountUsdc: number;
  stockAmount: string;
  status: string;
  rawTx?: string;
  txExpiry?: number;
}): Promise<boolean> {
  const convexUrl = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
  const secret = process.env.IRIS_BUDGET_SECRET;
  if (!convexUrl || !secret) return false;
  try {
    const client = new ConvexHttpClient(convexUrl);
    await client.mutation(recordTransferRef, {
      secret,
      transferId: params.txHash,
      stellarTxHash: params.txHash,
      userAddress: params.userAddress,
      ticker: params.ticker,
      destinationNetwork: params.destinationNetwork,
      destinationDomain: params.destinationDomain,
      routeMode: params.stockTxHash,
      mintRecipient: params.settlerAddress,
      amountUsdc: params.amountUsdc,
      minSharesWad: params.stockAmount,
      status: params.status,
      rawTx: params.rawTx,
      txExpiry: params.txExpiry,
    });
    return true;
  } catch {
    return false;
  }
}

export async function settleCrossChainStockTx(
  txHash: string,
  signedIntent?: SignedIntentInput,
  { robinhoodBlocked = true }: { robinhoodBlocked?: boolean } = {}
): Promise<{ status: number; body: SettleResult }> {
  const cleanHash = txHash.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(cleanHash)) {
    return {
      status: 400,
      body: { ok: false, state: 'ERROR', txHash: cleanHash, error: 'Invalid 64-character Stellar txHash.' },
    };
  }

  const cached = localSettlementCache.get(cleanHash);
  if (cached && cached.state === 'SETTLED') {
    return { status: 200, body: cached };
  }

  const remote = await readConvexSettlement(cleanHash);
  if (remote) {
    localSettlementCache.set(cleanHash, remote);
    return { status: 200, body: remote };
  }

  // 1. Inspect on-chain Stellar Mainnet transaction (Soroban RPC with Horizon archival fallback)
  const rpcUrl = process.env.NEXT_PUBLIC_STELLAR_RPC_URL || STELLAR_MAINNET_RPC;
  const server = new rpc.Server(rpcUrl);
  const stellarTx = await server.getTransaction(cleanHash);

  let envelopeB64: string | null = null;
  if (stellarTx.status === rpc.Api.GetTransactionStatus.SUCCESS) {
    if ('envelopeXdr' in stellarTx && stellarTx.envelopeXdr) {
      envelopeB64 =
        typeof stellarTx.envelopeXdr === 'string'
          ? stellarTx.envelopeXdr
          : Buffer.from(stellarTx.envelopeXdr.toXDR()).toString('base64');
    }
  } else if (stellarTx.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    try {
      const hRes = await fetch(`https://horizon.stellar.org/transactions/${cleanHash}`, {
        signal: AbortSignal.timeout(8_000),
        cache: 'no-store',
      });
      if (hRes.ok) {
        const hTx = (await hRes.json()) as { successful?: boolean; envelope_xdr?: string };
        if (hTx.successful === true && typeof hTx.envelope_xdr === 'string') {
          envelopeB64 = hTx.envelope_xdr;
        }
      }
    } catch {
      /* fallback failed; handled below */
    }
  }

  if (!envelopeB64) {
    return {
      status: 202,
      body: {
        ok: true,
        state: 'WAITING_FOR_CIRCLE',
        txHash: cleanHash,
        note: `Stellar transaction status is ${stellarTx.status}.`,
      },
    };
  }

  const intent = extractBuyIntentFromStellarEnvelope(
    envelopeB64,
    PARALLAX_CCTP_ENTRY_ID,
    STELLAR_MAINNET_PASSPHRASE
  );
  if (
    !intent.intentVersion ||
    !intent.user ||
    !intent.ticker ||
    intent.destinationDomain === null ||
    intent.deadlineSec === null
  ) {
    return {
      status: 400,
      body: {
        ok: false,
        state: 'ERROR',
        txHash: cleanHash,
        error: 'Could not extract buy_stock_cross_chain fields from Stellar transaction.',
      },
    };
  }

  // 2. Verify recipient intent:
  //    - v2 / xlm_v2: delivery_recipient is cryptographically signed inside the Stellar envelope (no SEP-53 required).
  //    - v1 (legacy): require user-signed SEP-53 delivery intent matching this exact on-chain burn.
  let verifiedIntent: DeliveryIntentPayload | null;
  if (intent.intentVersion === 'v2' || intent.intentVersion === 'xlm_v2') {
    const validAmount =
      intent.intentVersion === 'v2'
        ? intent.amountStroops !== null && intent.amountStroops > 0n
        : intent.xlmAmountStroops !== null &&
          intent.xlmAmountStroops > 0n &&
          intent.minUsdcOutStroops !== null &&
          intent.minUsdcOutStroops > 0n;
    if (!validAmount || !intent.deliveryRecipient || !intent.mintRecipientHex) {
      return {
        status: 400,
        body: {
          ok: false,
          state: 'ERROR',
          txHash: cleanHash,
          error: 'Invalid or incomplete v2/XLM cross-chain envelope fields.',
        },
      };
    }
    // For xlm_v2, exact USDC burned is only known post-swap via Iris netUsdcMicro; store minUsdcOutStroops as floor.
    const floorStroops =
      intent.intentVersion === 'v2' ? intent.amountStroops! : intent.minUsdcOutStroops!;
    verifiedIntent = {
      user: intent.user,
      ticker: intent.ticker,
      destinationDomain: intent.destinationDomain,
      recipient: intent.deliveryRecipient,
      amountStroops: floorStroops.toString(),
      deadlineSec: intent.deadlineSec.toString(),
    };
  } else {
    if (intent.amountStroops === null) {
      return {
        status: 400,
        body: {
          ok: false,
          state: 'ERROR',
          txHash: cleanHash,
          error: 'Could not extract buy_stock_cross_chain fields from Stellar transaction.',
        },
      };
    }
    verifiedIntent = await lookupVerifiedIntent({
      user: intent.user,
      ticker: intent.ticker,
      destinationDomain: intent.destinationDomain,
      amountStroops: intent.amountStroops.toString(),
      deadlineSec: intent.deadlineSec.toString(),
      fallbackSignedIntent: signedIntent,
    });
  }

  if (!verifiedIntent) {
    return {
      status: 400,
      body: {
        ok: false,
        state: 'DIRECT_USDC_DELIVERED',
        txHash: cleanHash,
        error:
          'No verified SEP-53 delivery intent found for this burn (direct USDC delivery tx, or intent not registered).',
      },
    };
  }

  // 2. Check Circle Iris Mainnet attestation & forward confirmation
  const slot = await acquireIrisBudget(1);
  if (!slot.allowed) {
    return {
      status: 202,
      body: {
        ok: true,
        state: 'WAITING_FOR_CIRCLE',
        txHash: cleanHash,
        note: 'Circle Iris rate limit active; retrying automatically.',
      },
    };
  }

  const irisRes = await fetch(
    `${STELLAR_MAINNET_CCTP.irisApiBase}/v2/messages/${STELLAR_MAINNET_CCTP.domain}?transactionHash=${cleanHash}`,
    { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
  );
  if (!irisRes.ok) {
    return {
      status: 202,
      body: {
        ok: true,
        state: 'WAITING_FOR_CIRCLE',
        txHash: cleanHash,
        note: 'Waiting for Circle Iris to index the Stellar burn.',
      },
    };
  }

  const irisJson = (await irisRes.json()) as {
    messages?: Array<{
      status?: string;
      forwardState?: string;
      decodedMessage?: {
        destinationDomain?: string;
        decodedMessageBody?: {
          mintRecipient?: string;
          amount?: string;
          feeExecuted?: string;
        };
      };
    }>;
  };
  const msg = irisJson.messages?.[0];
  const isForwarded = msg?.forwardState === 'CONFIRMED' || msg?.forwardState === 'COMPLETE';
  if (!msg || msg.status !== 'complete' || !isForwarded) {
    return {
      status: 202,
      body: {
        ok: true,
        state: 'WAITING_FOR_CIRCLE',
        txHash: cleanHash,
        note: `Circle CCTP V2 forwardState is ${msg?.forwardState ?? 'PENDING'}. Polling until USDC mints…`,
      },
    };
  }

  const msgBody = msg.decodedMessage?.decodedMessageBody;
  const destDomain = Number(msg.decodedMessage?.destinationDomain ?? intent.destinationDomain);
  const netUsdcMicro = BigInt(msgBody?.amount ?? '0') - BigInt(msgBody?.feeExecuted ?? '0');
  if (netUsdcMicro <= 0n) {
    return {
      status: 400,
      body: { ok: false, state: 'ERROR', txHash: cleanHash, error: 'Net bridged USDC amount is zero.' },
    };
  }
  const netUsdcNum = Number(netUsdcMicro) / 1_000_000;
  const netUsdcStr = netUsdcNum.toFixed(6);

  // 3A. Domain 6: Pure Base Mainnet (routeMode === 0) OR Base -> BSC bStocks (routeMode === 2)
  if (destDomain === 6) {
    const baseAcc = getBaseSettlerAccount();
    if (!baseAcc) {
      return {
        status: 500,
        body: { ok: false, state: 'ERROR', txHash: cleanHash, error: 'Base settler wallet not configured.' },
      };
    }
    const irisRecipient = normalizeEvmAddressHex(msgBody?.mintRecipient ?? '');
    if (irisRecipient !== baseAcc.address.toLowerCase()) {
      return {
        status: 200,
        body: {
          ok: true,
          state: 'DIRECT_USDC_DELIVERED',
          txHash: cleanHash,
          recipient: msgBody?.mintRecipient,
          netUsdcAmount: netUsdcStr,
          note: 'USDC was minted directly to the user wallet rather than the auto-settler.',
        },
      };
    }

    if (intent.intentVersion === 'v2' || intent.intentVersion === 'xlm_v2') {
      const mintBytes = intent.mintRecipientHex ? hex32ToBytes(intent.mintRecipientHex) : null;
      const envelopeMintEvm = mintBytes ? decodeRecipient32(mintBytes, 6) : null;
      if (intent.destinationDomain !== destDomain || envelopeMintEvm !== baseAcc.address.toLowerCase()) {
        return {
          status: 400,
          body: {
            ok: false,
            state: 'ERROR',
            txHash: cleanHash,
            error: 'On-chain envelope mint_recipient or destination_domain does not match Circle Iris attestation.',
          },
        };
      }
    }

    const userEvmRecipient = getAddress(verifiedIntent.recipient);
    const isBsc = intent.routeMode === 2;
    const isRobinhood = intent.routeMode === 3;
    const isDirectBase = !isBsc && !isRobinhood;
    const isUsdcStablecoin = intent.ticker === 'USDC';

    const orderTicker = isUsdcStablecoin ? null : parseOrderSymbol(intent.ticker);
    const stockTicker = orderTicker ?? intent.ticker;
    const baseStock = isDirectBase && orderTicker ? baseTokenFor(orderTicker) : null;
    const robinhoodStock = isRobinhood && orderTicker ? robinhoodTokenFor(orderTicker) : null;
    const bstock = isBsc && orderTicker ? bscTokenFor(orderTicker) : null;
    if (isDirectBase && isUsdcStablecoin) {
      return {
        status: 400,
        body: {
          ok: false,
          state: 'ERROR',
          txHash: cleanHash,
          error: 'Direct Base USDC should be burned straight to the user wallet, not the auto-settler.',
        },
      };
    }
    if (isDirectBase && !baseStock) {
      return {
        status: 400,
        body: { ok: false, state: 'ERROR', txHash: cleanHash, error: `No Base Mainnet stock token mapped for ${intent.ticker}.` },
      };
    }
    if (isRobinhood && !isUsdcStablecoin && !robinhoodStock) {
      return {
        status: 400,
        body: { ok: false, state: 'ERROR', txHash: cleanHash, error: `No Robinhood Chain (4663) Stock Token mapped for ${intent.ticker}.` },
      };
    }
    if (isBsc && !isUsdcStablecoin && !bstock) {
      return {
        status: 400,
        body: { ok: false, state: 'ERROR', txHash: cleanHash, error: `No BNB Chain token is listed for ${intent.ticker}.` },
      };
    }

    const targetChainLabel = isDirectBase ? 'Base' : isRobinhood ? 'Robinhood Chain' : 'BSC';
    const targetSymbol = isUsdcStablecoin
      ? isRobinhood
        ? 'USDG'
        : 'USDC'
      : isDirectBase
        ? baseStock!.symbol
        : isRobinhood
          ? robinhoodStock!.symbol
          : bstock!.symbol;
    const targetTokenAddress = isUsdcStablecoin
      ? isRobinhood
        ? ROBINHOOD_CHAIN_SPEC.usdgAddress
        : BSC_USDC_ADDRESS
      : isDirectBase
        ? baseStock!.address
        : isRobinhood
          ? robinhoodStock!.address
          : bstock!.address;
    const targetDecimals = isUsdcStablecoin
      ? isRobinhood
        ? 6
        : 18
      : isDirectBase
        ? baseStock!.decimals
        : isRobinhood
          ? robinhoodStock!.decimals
          : bstock!.decimals;

    // C2 + C3: Atomic serializable Convex lock (fail-closed!) before quoting/swapping
    const publicClient = createPublicClient({ chain: base, transport: http(BASE_MAINNET_RPC) });
    const walletClient = createWalletClient({
      account: baseAcc,
      chain: base,
      transport: http(BASE_MAINNET_RPC),
    });

    // A USDC -> ETH transfer to the buyer on Robinhood Chain, or null when LI.FI has no route worth taking.
    const ethTopUpTransfer = async (): Promise<{ to: Address; data: Hex } | null> => {
      try {
        const params = new URLSearchParams({
          fromChain: '8453',
          toChain: '4663',
          fromToken: BASE_USDC_ADDRESS,
          toToken: '0x0000000000000000000000000000000000000000',
          fromAmount: GAS_TOP_UP_MICRO.toString(),
          fromAddress: baseAcc.address,
          toAddress: userEvmRecipient,
          slippage: '0.03',
        });
        const res = await fetch(`https://li.quest/v1/quote?${params}`, {
          headers: process.env.LIFI_API_KEY ? { 'x-lifi-api-key': process.env.LIFI_API_KEY } : {},
          signal: AbortSignal.timeout(10_000),
          cache: 'no-store',
        });
        if (!res.ok) return null;
        const quote = (await res.json()) as {
          estimate?: { approvalAddress?: string; toAmountMin?: string };
          transactionRequest?: { to?: string; data?: string; value?: string };
        };
        const { to, data, value } = quote.transactionRequest ?? {};
        const spender = quote.estimate?.approvalAddress;
        if (!to || !data || !spender || BigInt(value ?? '0') > 0n) return null;
        if (!BASE_ALLOWED_SWAP_ROUTERS.has(to.toLowerCase()) || !BASE_ALLOWED_SWAP_ROUTERS.has(spender.toLowerCase())) return null;
        if (BigInt(quote.estimate?.toAmountMin ?? '0') < MIN_GAS_WEI) return null;
        return { to: getAddress(to), data: data as Hex };
      } catch {
        return null;
      }
    };
    const writeGasRow = (swapHash: string, row: { status: string; coin: string; hash: string; rawTx?: string }) =>
      writeConvexSettlement({
        txHash: gasRowKey(swapHash),
        userAddress: userEvmRecipient,
        ticker: row.coin,
        destinationNetwork: targetChainLabel,
        destinationDomain: 6,
        stockTxHash: row.hash,
        settlerAddress: baseAcc.address,
        amountUsdc: Number(GAS_TOP_UP_MICRO) / 1e6,
        stockAmount: '0',
        status: row.status,
        rawTx: row.rawTx,
      });
    const payReservedGas = (swapHash: string) =>
      payGasTopUp<{ to: Address; data: Hex }>({
        read: async () => {
          const url = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
          if (!url) throw new Error('The order log is not configured.');
          const row = await new ConvexHttpClient(url).query(getTransferByIdRef, { transferId: gasRowKey(swapHash) });
          return row && { status: row.status, coin: row.ticker, hash: row.routeMode, updatedAtMs: row.updatedAtMs };
        },
        claim: async () => {
          const res = await acquireConvexSettlementLock({
            txHash: gasRowKey(swapHash),
            userAddress: userEvmRecipient,
            ticker: 'ETH',
            destinationNetwork: targetChainLabel,
            destinationDomain: 6,
            settlerAddress: baseAcc.address,
            amountUsdc: Number(GAS_TOP_UP_MICRO) / 1e6,
          });
          return res.ok ? { acquired: true } : { acquired: false, hash: res.existingSwapHash, rawTx: res.existingRawTx };
        },
        ethTransfer: async () => {
          const tx = await ethTopUpTransfer();
          if (!tx) return null;
          const allowance = await publicClient.readContract({
            address: BASE_USDC_ADDRESS,
            abi: erc20Abi,
            functionName: 'allowance',
            args: [baseAcc.address, tx.to],
          });
          if (allowance < GAS_TOP_UP_MICRO) {
            const approveHash = await walletClient.writeContract({
              address: BASE_USDC_ADDRESS,
              abi: erc20Abi,
              functionName: 'approve',
              args: [tx.to, GAS_TOP_UP_MICRO],
            });
            await publicClient.waitForTransactionReceipt({ hash: approveHash, timeout: 15_000 });
          }
          return tx;
        },
        usdcTransfer: () => ({
          to: BASE_USDC_ADDRESS,
          data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [userEvmRecipient, GAS_TOP_UP_MICRO] }),
        }),
        sign: async (tx) => {
          const rawTx = await walletClient.signTransaction(await walletClient.prepareTransactionRequest(tx));
          return { hash: keccak256(rawTx), rawTx };
        },
        store: (row) => writeGasRow(swapHash, row),
        broadcast: async (rawTx) => {
          await publicClient.sendRawTransaction({ serializedTransaction: rawTx as Hex });
        },
        receipt: async (hash, wait) => {
          try {
            const r = wait
              ? await publicClient.waitForTransactionReceipt({ hash: hash as Hex, timeout: 15_000 })
              : await publicClient.getTransactionReceipt({ hash: hash as Hex });
            return r.status;
          } catch {
            return null;
          }
        },
      });
    const gasNote = (coin: 'ETH' | 'USDC' | 'none') =>
      coin === 'none' ? '' : ` Also sent $${(Number(GAS_TOP_UP_MICRO) / 1e6).toFixed(2)} of ${coin === 'ETH' ? 'ETH for gas' : 'USDC on Base'}.`;
    const gasPending = (swapHash: string): { status: number; body: SettleResult } => ({
      status: 202,
      body: { ok: true, state: 'SETTLING', txHash: cleanHash, settlementTxHash: swapHash, note: 'Shares sent. Sending ETH for gas…' },
    });

    const lock = await acquireConvexSettlementLock({
      txHash: cleanHash,
      userAddress: userEvmRecipient,
      ticker: intent.ticker,
      destinationNetwork: targetChainLabel,
      destinationDomain: 6,
      settlerAddress: baseAcc.address,
      amountUsdc: netUsdcNum,
    });
    if (!lock.ok) {
      if (lock.reason === 'UNAVAILABLE') {
        return {
          status: 503,
          body: { ok: false, state: 'ERROR', txHash: cleanHash, error: lock.error },
        };
      }
      if (lock.existingStatus === 'SETTLED') {
        const settledExisting: SettleResult = {
          ok: true,
          state: 'SETTLED',
          txHash: cleanHash,
          ticker: intent.ticker,
          destinationDomain: 6,
          destinationChain: lock.existingDestinationNetwork || targetChainLabel,
          recipient: lock.existingRecipient || userEvmRecipient,
          netUsdcAmount: (lock.existingAmountUsdc ?? netUsdcNum).toFixed(6),
          stockAmount: lock.existingStockAmount,
          settlementTxHash: lock.existingSwapHash,
          stockExplorerUrl:
            (lock.existingDestinationNetwork || targetChainLabel) === 'Base'
              ? `https://basescan.org/tx/${lock.existingSwapHash}`
              : `https://scan.li.fi/tx/${lock.existingSwapHash}`,
        };
        localSettlementCache.set(cleanHash, settledExisting);
        return { status: 200, body: settledExisting };
      }
      if (lock.existingStatus === 'REFUNDED') {
        const refundedExisting: SettleResult = {
          ok: true,
          state: 'REFUNDED',
          txHash: cleanHash,
          ticker: intent.ticker,
          destinationDomain: 6,
          destinationChain: targetChainLabel,
          recipient: lock.existingRecipient || userEvmRecipient,
          netUsdcAmount: (lock.existingAmountUsdc ?? netUsdcNum).toFixed(6),
          settlementTxHash: lock.existingSwapHash,
          stockExplorerUrl: `https://basescan.org/tx/${lock.existingSwapHash}`,
          note: `Refunded Base USDC directly to ${lock.existingRecipient || userEvmRecipient}.`,
        };
        localSettlementCache.set(cleanHash, refundedExisting);
        return { status: 200, body: refundedExisting };
      }
      // C3: If a previous lambda already broadcast a swap or refund tx and timed out, reconcile it on-chain — NEVER re-send!
      if (
        (lock.existingStatus === 'SETTLING_WITH_TX' || lock.existingStatus === 'REFUNDING_WITH_TX') &&
        lock.existingSwapHash?.startsWith('0x')
      ) {
        const isRefundReconcile = lock.existingStatus === 'REFUNDING_WITH_TX';
        try {
          const prevReceipt = await publicClient.getTransactionReceipt({
            hash: lock.existingSwapHash as Hex,
          });
          if (prevReceipt.status === 'success') {
            const finalState = isRefundReconcile ? 'REFUNDED' : 'SETTLED';
            const gas = isRobinhood && !isRefundReconcile ? await payReservedGas(lock.existingSwapHash) : 'none';
            if (gas === 'pending') return gasPending(lock.existingSwapHash);
            const reconciled: SettleResult = {
              ok: true,
              state: finalState,
              txHash: cleanHash,
              ticker: intent.ticker,
              destinationDomain: 6,
              destinationChain: targetChainLabel,
              recipient: userEvmRecipient,
              netUsdcAmount: netUsdcStr,
              stockSymbol: isRefundReconcile ? undefined : targetSymbol,
              stockTokenAddress: isRefundReconcile ? undefined : targetTokenAddress,
              stockAmount: isRefundReconcile ? '0' : lock.existingStockAmount || '0',
              settlementTxHash: lock.existingSwapHash,
              stockExplorerUrl:
                isRefundReconcile || isDirectBase
                  ? `https://basescan.org/tx/${lock.existingSwapHash}`
                  : `https://scan.li.fi/tx/${lock.existingSwapHash}`,
              note: isRefundReconcile
                ? `Confirmed Base USDC refund tx ${lock.existingSwapHash.slice(0, 10)}… directly to ${userEvmRecipient}.`
                : `Confirmed previously broadcast settlement tx ${lock.existingSwapHash.slice(0, 10)}….${gasNote(gas)}`,
            };
            localSettlementCache.set(cleanHash, reconciled);
            await writeConvexSettlement({
              txHash: cleanHash,
              userAddress: userEvmRecipient,
              ticker: intent.ticker,
              destinationNetwork: targetChainLabel,
              destinationDomain: 6,
              stockTxHash: lock.existingSwapHash,
              settlerAddress: baseAcc.address,
              amountUsdc: netUsdcNum,
              stockAmount: isRefundReconcile ? '0' : lock.existingStockAmount || '0',
              status: finalState,
            });
            return { status: 200, body: reconciled };
          }
          // Reverted: final on chain, so release the row and let the next call retry or refund.
          await writeConvexSettlement({
            txHash: cleanHash,
            userAddress: userEvmRecipient,
            ticker: intent.ticker,
            destinationNetwork: targetChainLabel,
            destinationDomain: 6,
            stockTxHash: '',
            settlerAddress: baseAcc.address,
            amountUsdc: netUsdcNum,
            stockAmount: '0',
            status: 'FAILED',
          });
        } catch {
          // No receipt yet: resending the identical signed bytes cannot create a second payment.
          if (lock.existingRawTx) {
            await publicClient
              .sendRawTransaction({ serializedTransaction: lock.existingRawTx as Hex })
              .catch(() => undefined);
          }
        }
        return {
          status: 202,
          body: {
            ok: true,
            state: 'SETTLING',
            txHash: cleanHash,
            settlementTxHash: lock.existingSwapHash,
            note: `Awaiting confirmation of broadcast ${isRefundReconcile ? 'refund' : 'swap'} tx ${lock.existingSwapHash.slice(0, 10)}….`,
          },
        };
      }
      return {
        status: 202,
        body: { ok: true, state: 'SETTLING', txHash: cleanHash, note: 'Auto-settlement is currently in progress.' },
      };
    }

    // Sign, store the hash and raw bytes, then broadcast: a retry can only ever resend the same transaction.
    const sendStored = async (
      tx: { to: Address; data: Hex; value?: bigint },
      status: 'SETTLING' | 'REFUNDING',
      stockAmount: string,
      reserveGas = false
    ): Promise<Hex> => {
      const request = await walletClient.prepareTransactionRequest(tx);
      const rawTx = await walletClient.signTransaction(request);
      const hash = keccak256(rawTx);
      // Reserved under this exact delivery, so the top-up is owed only if these shares land.
      if (reserveGas && !(await writeGasRow(hash, { status: 'RESERVED', coin: 'ETH', hash: '' }))) {
        throw new Error('Could not reserve the ETH for gas; nothing was broadcast.');
      }
      const stored = await writeConvexSettlement({
        txHash: cleanHash,
        userAddress: userEvmRecipient,
        ticker: intent.ticker!,
        destinationNetwork: targetChainLabel,
        destinationDomain: 6,
        stockTxHash: hash,
        settlerAddress: baseAcc.address,
        amountUsdc: netUsdcNum,
        stockAmount,
        status,
        rawTx,
      });
      if (!stored) throw new Error('Could not store the transaction hash; nothing was broadcast.');
      try {
        await publicClient.sendRawTransaction({ serializedTransaction: rawTx });
      } catch {
        /* the stored transaction is rebroadcast on the next call */
      }
      return hash;
    };
    const awaiting = (hash: Hex): { status: number; body: SettleResult } => ({
      status: 202,
      body: {
        ok: true,
        state: 'SETTLING',
        txHash: cleanHash,
        settlementTxHash: hash,
        note: `Awaiting confirmation of ${hash.slice(0, 10)}….`,
      },
    });

    // H1: Automatic Base USDC refund fallback so funds NEVER strand in the hot settler EOA
    const refundBaseUsdc = async (reason: string): Promise<{ status: number; body: SettleResult }> => {
      try {
        const refundHash = await sendStored(
          {
            to: BASE_USDC_ADDRESS,
            data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [userEvmRecipient, netUsdcMicro] }),
          },
          'REFUNDING',
          '0'
        );
        let refundReceipt;
        try {
          refundReceipt = await publicClient.waitForTransactionReceipt({ hash: refundHash });
        } catch {
          return awaiting(refundHash); // outcome unknown: never clear the stored hash
        }
        if (refundReceipt.status === 'success') {
          const refunded: SettleResult = {
            ok: true,
            state: 'REFUNDED',
            txHash: cleanHash,
            ticker: intent.ticker!,
            destinationDomain: 6,
            destinationChain: targetChainLabel,
            recipient: userEvmRecipient,
            netUsdcAmount: netUsdcStr,
            settlementTxHash: refundHash,
            stockExplorerUrl: `https://basescan.org/tx/${refundHash}`,
            note: `${reason} Automatically refunded ${netUsdcStr} Base USDC directly to ${userEvmRecipient}.`,
          };
          localSettlementCache.set(cleanHash, refunded);
          await writeConvexSettlement({
            txHash: cleanHash,
            userAddress: userEvmRecipient,
            ticker: intent.ticker!,
            destinationNetwork: targetChainLabel,
            destinationDomain: 6,
            stockTxHash: refundHash,
            settlerAddress: baseAcc.address,
            amountUsdc: netUsdcNum,
            stockAmount: '0',
            status: 'REFUNDED',
          });
          return { status: 200, body: refunded };
        }
      } catch {
        /* fall through to error */
      }
      localSettlementCache.delete(cleanHash);
      await writeConvexSettlement({
        txHash: cleanHash,
        userAddress: userEvmRecipient,
        ticker: intent.ticker!,
        destinationNetwork: targetChainLabel,
        destinationDomain: 6,
        stockTxHash: '',
        settlerAddress: baseAcc.address,
        amountUsdc: netUsdcNum,
        stockAmount: '0',
        status: 'FAILED',
      });
      return {
        status: 500,
        body: { ok: false, state: 'ERROR', txHash: cleanHash, error: reason },
      };
    };

    try {
      const usdcBal = await publicClient.readContract({
        address: BASE_USDC_ADDRESS,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [baseAcc.address],
      });
      if (usdcBal < netUsdcMicro) {
        localSettlementCache.delete(cleanHash);
        await writeConvexSettlement({
          txHash: cleanHash,
          userAddress: userEvmRecipient,
          ticker: intent.ticker,
          destinationNetwork: targetChainLabel,
          destinationDomain: 6,
          stockTxHash: '',
          settlerAddress: baseAcc.address,
          amountUsdc: netUsdcNum,
          stockAmount: '0',
          status: 'FAILED',
        });
        return {
          status: 409,
          body: {
            ok: false,
            state: 'INSUFFICIENT_SETTLER_BALANCE',
            txHash: cleanHash,
            error: `Settler Base USDC balance (${(Number(usdcBal) / 1e6).toFixed(4)}) is lower than ${netUsdcStr}.`,
          },
        };
      }

      // Restricted region: never buy the Stock Token; return the USDC to the buyer instead.
      if (isRobinhood && !isUsdcStablecoin && robinhoodBlocked) {
        return await refundBaseUsdc('Robinhood Stock Tokens are not available in your region.');
      }

      let approvalAddr: Address | undefined;
      let txTo: Address | undefined;
      let txData: Hex | undefined;
      let txValue = 0n;
      let expectedOutRaw = '0';

      interface SwapRouteCandidate {
        venue: 'kyberswap' | 'lifi';
        approvalAddr?: Address;
        txTo: Address;
        txData: Hex;
        txValue: bigint;
        expectedOutRaw: string;
        expectedOutBig: bigint;
      }

      let multiplierWad = 10n ** 18n;
      if (isRobinhood && !isUsdcStablecoin) {
        const multStr = (await fetchRobinhoodAsset(stockTicker))?.currentMultiplier;
        if (multStr && /^\d+(\.\d+)?$/.test(multStr) && Number(multStr) > 0) multiplierWad = wadFromDecimal(multStr);
      }
      const floorRaw = isUsdcStablecoin ? 0n : minRawForShares(intent.minSharesWad ?? 0n, targetDecimals, multiplierWad);

      const fetchKyberCandidate = async (): Promise<SwapRouteCandidate | null> => {
        try {
          const routeRes = await fetch(
            `https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=${BASE_USDC_ADDRESS}&tokenOut=${targetTokenAddress}&amountIn=${netUsdcMicro.toString()}`,
            { signal: AbortSignal.timeout(10_000), cache: 'no-store' }
          );
          if (!routeRes.ok) return null;
          const routeJson = (await routeRes.json()) as {
            code?: number;
            data?: {
              routerAddress?: string;
              routeSummary?: { amountOut?: string };
            };
          };
          if (routeJson.code !== 0 || !routeJson.data?.routeSummary) return null;
          const bps = slippageBpsForFloor(BigInt(routeJson.data.routeSummary.amountOut ?? '0'), floorRaw, 300);
          if (bps === null) return null;
          const buildRes = await fetch('https://aggregator-api.kyberswap.com/base/api/v1/route/build', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              routeSummary: routeJson.data.routeSummary,
              sender: baseAcc.address,
              recipient: userEvmRecipient,
              slippageTolerance: bps,
            }),
            signal: AbortSignal.timeout(10_000),
            cache: 'no-store',
          });
          if (!buildRes.ok) return null;
          const built = (await buildRes.json()) as {
            code?: number;
            data?: { routerAddress?: string; data?: string; amountOut?: string };
          };
          if (built.code !== 0 || !built.data?.routerAddress || !built.data?.data) return null;
          const router = getAddress(built.data.routerAddress);
          if (!BASE_ALLOWED_SWAP_ROUTERS.has(router.toLowerCase())) return null;
          const outRaw = built.data.amountOut || routeJson.data.routeSummary.amountOut || '0';
          const outBig = /^\d+$/.test(outRaw) ? BigInt(outRaw) : 0n;
          if (outBig <= 0n) return null;
          if ((outBig * BigInt(10_000 - bps)) / 10_000n < floorRaw) return null;
          return {
            venue: 'kyberswap',
            approvalAddr: router,
            txTo: router,
            txData: built.data.data as Hex,
            txValue: 0n,
            expectedOutRaw: outRaw,
            expectedOutBig: outBig,
          };
        } catch {
          return null;
        }
      };

      const fetchLifiCandidate = async (slippageBps = 300, amountMicro = netUsdcMicro): Promise<SwapRouteCandidate | null> => {
        try {
          const lifiHeaders: Record<string, string> = process.env.LIFI_API_KEY
            ? { 'x-lifi-api-key': process.env.LIFI_API_KEY }
            : {};
          const toChainId = isDirectBase ? '8453' : isRobinhood ? '4663' : '56';
          const quoteUrl =
            `https://li.quest/v1/quote?fromChain=8453&toChain=${toChainId}` +
            `&fromToken=${BASE_USDC_ADDRESS}&toToken=${targetTokenAddress}` +
            `&fromAmount=${amountMicro.toString()}&fromAddress=${baseAcc.address}` +
            `&toAddress=${userEvmRecipient}&slippage=${slippageBps / 10_000}`;
          const quoteRes = await fetch(quoteUrl, {
            headers: lifiHeaders,
            signal: AbortSignal.timeout(10_000),
            cache: 'no-store',
          });
          if (!quoteRes.ok) return null;
          const quote = (await quoteRes.json()) as {
            estimate?: { approvalAddress?: string; toAmount?: string; toAmountMin?: string };
            transactionRequest?: { to?: string; data?: string; value?: string };
          };
          if (!quote.transactionRequest?.to || !quote.transactionRequest?.data) return null;
          const router = getAddress(quote.transactionRequest.to);
          const appr = quote.estimate?.approvalAddress ? getAddress(quote.estimate.approvalAddress) : undefined;
          const val = quote.transactionRequest.value ? BigInt(quote.transactionRequest.value) : 0n;
          if (!BASE_ALLOWED_SWAP_ROUTERS.has(router.toLowerCase())) return null;
          if (appr && !BASE_ALLOWED_SWAP_ROUTERS.has(appr.toLowerCase())) return null;
          if (isDirectBase && val > 0n) return null;
          if (!isDirectBase && val > MAX_BRIDGE_ETH_VALUE_WEI) return null;
          const outRaw = quote.estimate?.toAmount ?? '0';
          const outBig = /^\d+$/.test(outRaw) ? BigInt(outRaw) : 0n;
          if (outBig <= 0n) return null;
          if (BigInt(quote.estimate?.toAmountMin ?? '0') < floorRaw) {
            const tighter = slippageBpsForFloor(outBig, floorRaw, 300);
            return tighter !== null && tighter < slippageBps ? fetchLifiCandidate(tighter, amountMicro) : null;
          }
          return {
            venue: 'lifi',
            approvalAddr: appr,
            txTo: router,
            txData: quote.transactionRequest.data as Hex,
            txValue: val,
            expectedOutRaw: outRaw,
            expectedOutBig: outBig,
          };
        } catch {
          return null;
        }
      };

      // The shares come first: the ETH is left out when either route is missing or the signed floor would be missed.
      const gasMicro =
        isRobinhood && !isUsdcStablecoin ? gasTopUpMicro(netUsdcMicro, await robinhoodEthBalance(userEvmRecipient)) : 0n;
      const [withGas, gasRoute] =
        gasMicro > 0n
          ? await Promise.all([fetchLifiCandidate(300, netUsdcMicro - gasMicro), ethTopUpTransfer()])
          : [null, null];
      const reserveGas = withGas !== null && gasRoute !== null;

      // Best-execution multi-venue race: compare KyberSwap & LI.FI in parallel on Base and pick strictly MORE shares
      const candidates = isDirectBase
        ? (await Promise.all([fetchKyberCandidate(), fetchLifiCandidate()])).filter(
            (c): c is SwapRouteCandidate => c !== null
          )
        : [reserveGas ? withGas : await fetchLifiCandidate()].filter(
            (c): c is SwapRouteCandidate => c !== null
          );

      candidates.sort((a, b) => (b.expectedOutBig > a.expectedOutBig ? 1 : b.expectedOutBig < a.expectedOutBig ? -1 : 0));
      const best = candidates[0];
      if (!best) {
        return await refundBaseUsdc(
          `${targetChainLabel} swap quote meeting your minimum shares is unavailable from allowlisted venues (KyberSwap / LI.FI).`
        );
      }

      approvalAddr = best.approvalAddr;
      txTo = best.txTo;
      txData = best.txData;
      txValue = best.txValue;
      expectedOutRaw = best.expectedOutRaw;

      // H3: Enforce strict router allowlist & ETH value cap (never call/approve arbitrary API addresses)
      if (
        !BASE_ALLOWED_SWAP_ROUTERS.has(txTo.toLowerCase()) ||
        (approvalAddr && !BASE_ALLOWED_SWAP_ROUTERS.has(approvalAddr.toLowerCase()))
      ) {
        return await refundBaseUsdc(`Aggregator returned unallowlisted router ${txTo}.`);
      }
      if (isDirectBase && txValue > 0n) {
        return await refundBaseUsdc('Unexpected non-zero ETH value on Base stock swap.');
      }
      if (!isDirectBase && txValue > MAX_BRIDGE_ETH_VALUE_WEI) {
        return await refundBaseUsdc('Cross-chain bridge ETH fee exceeded safety cap.');
      }

      // H2: Enforce user's signed on-chain min_shares_wad floor (18-decimal WAD) — refund if breached
      // For Robinhood Chain (4663) ERC-8056 Stock Tokens, scale raw tokens by `uiMultiplier()` so
      // underlying shares are compared apples-to-apples (prevents false refunds after dividends/splits).
      if (intent.minSharesWad && intent.minSharesWad > 0n && /^\d+$/.test(expectedOutRaw)) {
        const outBig = BigInt(expectedOutRaw);
        let expectedWad =
          targetDecimals <= 18
            ? outBig * 10n ** BigInt(18 - targetDecimals)
            : outBig / 10n ** BigInt(targetDecimals - 18);
        if (isRobinhood && !isUsdcStablecoin) {
          expectedWad = robinhoodRawToUnderlyingSharesWad(expectedWad, multiplierWad);
        }
        if (expectedWad < intent.minSharesWad) {
          return await refundBaseUsdc(
            `Quote output (${(Number(expectedWad) / 1e18).toFixed(6)} ${targetSymbol} shares) fell below your signed min_shares_wad floor.`
          );
        }
      }

      // H3: Exact-amount USDC approval ONLY (never maxUint256 on hot settler wallet)
      if (approvalAddr) {
        const allowance = await publicClient.readContract({
          address: BASE_USDC_ADDRESS,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [baseAcc.address, approvalAddr],
        });
        if (allowance < netUsdcMicro) {
          const approveHash = await walletClient.writeContract({
            address: BASE_USDC_ADDRESS,
            abi: erc20Abi,
            functionName: 'approve',
            args: [approvalAddr, netUsdcMicro],
          });
          await publicClient.waitForTransactionReceipt({ hash: approveHash });
        }
      }

      const stockAmt = (Number(expectedOutRaw) / 10 ** targetDecimals).toFixed(6);
      const swapHash = await sendStored({ to: txTo, data: txData, value: txValue }, 'SETTLING', stockAmt, reserveGas);

      let receipt;
      try {
        receipt = await publicClient.waitForTransactionReceipt({ hash: swapHash });
      } catch {
        return awaiting(swapHash);
      }
      if (receipt.status !== 'success') {
        return await refundBaseUsdc(`${targetChainLabel} swap reverted on-chain (${swapHash.slice(0, 10)}…).`);
      }
      const gas = reserveGas ? await payReservedGas(swapHash) : 'none';
      if (gas === 'pending') return gasPending(swapHash);

      const stockExplorerUrl = isDirectBase
        ? `https://basescan.org/tx/${swapHash}`
        : `https://scan.li.fi/tx/${swapHash}`;
      const walletTokenUrl = isDirectBase
        ? `https://basescan.org/token/${targetTokenAddress}?a=${userEvmRecipient}`
        : isRobinhood
          ? `${ROBINHOOD_CHAIN_SPEC.explorerUrl}/token/${targetTokenAddress}?a=${userEvmRecipient}`
          : `https://bscscan.com/token/${targetTokenAddress}?a=${userEvmRecipient}`;
      const settled: SettleResult = {
        ok: true,
        state: 'SETTLED',
        txHash: cleanHash,
        ticker: intent.ticker,
        destinationDomain: 6,
        destinationChain: targetChainLabel,
        recipient: userEvmRecipient,
        netUsdcAmount: netUsdcStr,
        stockSymbol: targetSymbol,
        stockTokenAddress: targetTokenAddress,
        stockAmount: stockAmt,
        settlementTxHash: swapHash,
        stockExplorerUrl,
        walletTokenUrl,
        note: `Delivered ≈ ${stockAmt} ${targetSymbol} directly to ${userEvmRecipient} on ${isDirectBase ? 'Base Mainnet' : isRobinhood ? 'Robinhood Chain (4663)' : 'BNB Chain'}.${gasNote(gas)}`,
      };
      localSettlementCache.set(cleanHash, settled);
      await writeConvexSettlement({
        txHash: cleanHash,
        userAddress: userEvmRecipient,
        ticker: intent.ticker,
        destinationNetwork: targetChainLabel,
        destinationDomain: 6,
        stockTxHash: swapHash,
        settlerAddress: baseAcc.address,
        amountUsdc: netUsdcNum,
        stockAmount: stockAmt,
        status: 'SETTLED',
      });
      return { status: 200, body: settled };
    } catch (err) {
      localSettlementCache.delete(cleanHash);
      return {
        status: 500,
        body: {
          ok: false,
          state: 'ERROR',
          txHash: cleanHash,
          error: err instanceof Error ? err.message : `${targetChainLabel} auto-settlement failed.`,
        },
      };
    }
  }

  // 3B. Domain 5 (Solana USDC -> stock via Jupiter)
  if (destDomain === 5) {
    const solKeys = getSolanaSettlerKeys();
    if (!solKeys) {
      return {
        status: 500,
        body: { ok: false, state: 'ERROR', txHash: cleanHash, error: 'Solana settler wallet not configured.' },
      };
    }

    const rawRecipient = msgBody?.mintRecipient ?? '';
    const recipientBytes = hex32ToBytes(rawRecipient);
    const irisRecipient = recipientBytes ? base58Encode(recipientBytes) : rawRecipient;
    if (irisRecipient !== solKeys.usdcAccount) {
      return {
        status: 200,
        body: {
          ok: true,
          state: 'DIRECT_USDC_DELIVERED',
          txHash: cleanHash,
          recipient: irisRecipient,
          netUsdcAmount: netUsdcStr,
          note: 'USDC was minted directly to the user Solana wallet rather than the auto-settler.',
        },
      };
    }

    if (intent.intentVersion === 'v2' || intent.intentVersion === 'xlm_v2') {
      const mintBytes = intent.mintRecipientHex ? hex32ToBytes(intent.mintRecipientHex) : null;
      const envelopeMintSol = mintBytes ? decodeRecipient32(mintBytes, 5) : null;
      if (intent.destinationDomain !== destDomain || envelopeMintSol !== solKeys.usdcAccount) {
        return {
          status: 400,
          body: {
            ok: false,
            state: 'ERROR',
            txHash: cleanHash,
            error: 'On-chain envelope mint_recipient or destination_domain does not match Circle Iris attestation.',
          },
        };
      }
    }

    const userSolRecipient = verifiedIntent.recipient;
    if (intent.ticker === 'USDC') {
      return {
        status: 400,
        body: {
          ok: false,
          state: 'ERROR',
          txHash: cleanHash,
          error: 'Direct Solana USDC should be burned straight to the user Solana USDC ATA.',
        },
      };
    }
    const spec = SOLANA_VERIFIED_STOCKS[intent.ticker as FlagshipStockTicker];
    if (!spec) {
      return {
        status: 400,
        body: { ok: false, state: 'ERROR', txHash: cleanHash, error: `No Solana token is listed for ${intent.ticker}.` },
      };
    }
    const ticker = intent.ticker;

    // Opened before the order is claimed, so a slow confirmation is simply retried by the next poll.
    const buyerAccount = await openTokenAccount(solKeys.seed, userSolRecipient, spec.mint).catch(() => null);
    if (!buyerAccount) {
      return {
        status: 202,
        body: { ok: true, state: 'SETTLING', txHash: cleanHash, note: `Preparing your Solana wallet for ${spec.symbol}…` },
      };
    }

    const solLock = await acquireConvexSettlementLock({
      txHash: cleanHash,
      userAddress: userSolRecipient,
      ticker,
      destinationNetwork: 'Solana',
      destinationDomain: 5,
      settlerAddress: solKeys.address,
      amountUsdc: netUsdcNum,
    });
    const solRow = (stockTxHash: string, stockAmount: string, status: string, rawTx?: string, txExpiry?: number) =>
      writeConvexSettlement({
        txHash: cleanHash,
        userAddress: userSolRecipient,
        ticker,
        destinationNetwork: 'Solana',
        destinationDomain: 5,
        stockTxHash,
        settlerAddress: solKeys.address,
        amountUsdc: netUsdcNum,
        stockAmount,
        status,
        rawTx,
        txExpiry,
      });
    const solSettled = (signature: string, stockAmount?: string): { status: number; body: SettleResult } => ({
      status: 200,
      body: {
        ok: true,
        state: 'SETTLED',
        txHash: cleanHash,
        ticker,
        destinationDomain: 5,
        destinationChain: 'Solana',
        recipient: userSolRecipient,
        netUsdcAmount: netUsdcStr,
        stockSymbol: spec.symbol,
        stockTokenAddress: spec.mint,
        stockAmount,
        settlementTxHash: signature,
        stockExplorerUrl: `https://solscan.io/tx/${signature}`,
        walletTokenUrl: `https://solscan.io/account/${userSolRecipient}#portfolio`,
      },
    });
    const solPending = (signature?: string): { status: number; body: SettleResult } => ({
      status: 202,
      body: {
        ok: true,
        state: 'SETTLING',
        txHash: cleanHash,
        settlementTxHash: signature,
        note: 'Solana auto-settlement is currently in progress.',
      },
    });
    const solStatus = async (signature: string): Promise<'success' | 'failed' | 'pending'> => {
      const res = await solanaRpc<{ value: Array<{ err: unknown; confirmationStatus?: string } | null> }>(
        'getSignatureStatuses',
        [[signature], { searchTransactionHistory: true }]
      );
      const row = res.value[0];
      if (!row || (row.confirmationStatus !== 'confirmed' && row.confirmationStatus !== 'finalized')) return 'pending';
      return row.err ? 'failed' : 'success';
    };
    const broadcast = (rawTx: string) =>
      solanaRpc<string>('sendTransaction', [
        rawTx,
        { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 },
      ]).catch(() => undefined);

    if (!solLock.ok) {
      if (solLock.reason === 'UNAVAILABLE') {
        return { status: 503, body: { ok: false, state: 'ERROR', txHash: cleanHash, error: solLock.error } };
      }
      const signature = solLock.existingSwapHash;
      if (solLock.existingStatus === 'SETTLED' && signature) return solSettled(signature, solLock.existingStockAmount);
      if (solLock.existingStatus !== 'SETTLING_WITH_TX' || !signature) return solPending();
      // Read the block height first so an expired verdict cannot race a late landing.
      const height = await solanaRpc<number>('getBlockHeight', [{ commitment: 'finalized' }]);
      const seen = await solStatus(signature);
      if (seen === 'success') {
        await solRow(signature, solLock.existingStockAmount ?? '0', 'SETTLED');
        return solSettled(signature, solLock.existingStockAmount);
      }
      if (seen === 'failed' || (solLock.existingTxExpiry && height > solLock.existingTxExpiry)) {
        await solRow('', '0', 'FAILED');
      } else if (solLock.existingRawTx) {
        await broadcast(solLock.existingRawTx);
      }
      return solPending(signature);
    }

    const solBalRes = await solanaRpc<{ value?: number }>('getBalance', [solKeys.address]);
    if (Number(solBalRes.value ?? 0) < 5_000_000) {
      return {
        status: 409,
        body: {
          ok: false,
          state: 'INSUFFICIENT_SETTLER_BALANCE',
          txHash: cleanHash,
          error: `Solana settler ${solKeys.address} needs >= 0.005 SOL for Jupiter swap fees.`,
        },
      };
    }

    const usdcAccs = await solanaRpc<{
      value: Array<{ account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }>;
    }>('getTokenAccountsByOwner', [solKeys.address, { mint: SOLANA_USDC_MINT }, { encoding: 'jsonParsed' }]);
    const settlerUsdcMicro = usdcAccs.value.reduce(
      (sum, row) => sum + BigInt(row.account.data.parsed.info.tokenAmount.amount || '0'),
      0n
    );
    if (settlerUsdcMicro < netUsdcMicro) {
      return {
        status: 409,
        body: {
          ok: false,
          state: 'INSUFFICIENT_SETTLER_BALANCE',
          txHash: cleanHash,
          error: `Solana settler USDC (${(Number(settlerUsdcMicro) / 1e6).toFixed(4)}) is below ${netUsdcStr}.`,
        },
      };
    }

    try {
      const jupKey = process.env.JUPITER_API_KEY;
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...(jupKey ? { 'x-api-key': jupKey } : {}),
      };

      const jupQuote = (bps: number) =>
        fetch(
          `https://api.jup.ag/swap/v1/quote?inputMint=${SOLANA_USDC_MINT}&outputMint=${spec.mint}&amount=${netUsdcMicro.toString()}&slippageBps=${bps}`,
          { headers, signal: AbortSignal.timeout(10_000), cache: 'no-store' }
        );
      const quoteRes = await jupQuote(150);
      if (!quoteRes.ok) {
        localSettlementCache.delete(cleanHash);
        return {
          status: 422,
          body: { ok: false, state: 'SWAP_ROUTE_UNAVAILABLE', txHash: cleanHash, error: 'Jupiter quote failed.' },
        };
      }
      let quoteResponse = (await quoteRes.json()) as { outAmount?: string; otherAmountThreshold?: string };
      const floorRaw = minRawForShares(intent.minSharesWad ?? 0n, spec.decimals);
      const bps = slippageBpsForFloor(BigInt(quoteResponse.outAmount ?? '0'), floorRaw, 150);
      if (bps !== null && bps < 150) quoteResponse = (await (await jupQuote(bps)).json()) as typeof quoteResponse;
      if (bps === null || BigInt(quoteResponse.otherAmountThreshold ?? '0') < floorRaw) {
        return {
          status: 422,
          body: {
            ok: false,
            state: 'SWAP_ROUTE_UNAVAILABLE',
            txHash: cleanHash,
            error: 'No Jupiter route meets your signed minimum shares. Nothing was swapped.',
          },
        };
      }
      const swapRes = await fetch('https://api.jup.ag/swap/v1/swap', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteResponse,
          userPublicKey: solKeys.address,
          destinationTokenAccount: buyerAccount,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: 'auto',
        }),
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
      });
      if (!swapRes.ok) {
        localSettlementCache.delete(cleanHash);
        return {
          status: 422,
          body: { ok: false, state: 'SWAP_ROUTE_UNAVAILABLE', txHash: cleanHash, error: 'Jupiter swap build failed.' },
        };
      }
      const swapJson = (await swapRes.json()) as { swapTransaction?: string; lastValidBlockHeight?: number };
      if (!swapJson.swapTransaction || !swapJson.lastValidBlockHeight) {
        localSettlementCache.delete(cleanHash);
        return {
          status: 502,
          body: { ok: false, state: 'ERROR', txHash: cleanHash, error: 'Empty Jupiter swapTransaction.' },
        };
      }

      const signedB64 = signSolanaTransactionBase64(
        swapJson.swapTransaction,
        solKeys.publicKeyBytes,
        solKeys.privateKey
      );
      const signedBytes = Buffer.from(signedB64, 'base64');
      const { nextOffset } = readCompactU16(signedBytes, 0);
      const solSig = base58Encode(signedBytes.subarray(nextOffset, nextOffset + 64));
      const stockAmt = (Number(quoteResponse.outAmount ?? 0) / 10 ** spec.decimals).toFixed(6);
      if (!(await solRow(solSig, stockAmt, 'SETTLING', signedB64, swapJson.lastValidBlockHeight))) {
        throw new Error('Could not store the signature; nothing was broadcast.');
      }
      await broadcast(signedB64);

      for (let i = 0; i < 10; i += 1) {
        const seen = await solStatus(solSig);
        if (seen === 'success') {
          await solRow(solSig, stockAmt, 'SETTLED');
          return solSettled(solSig, stockAmt);
        }
        if (seen === 'failed') break;
        await new Promise((r) => setTimeout(r, 2_000));
      }
      return solPending(solSig);
    } catch (err) {
      localSettlementCache.delete(cleanHash);
      return {
        status: 500,
        body: {
          ok: false,
          state: 'ERROR',
          txHash: cleanHash,
          error: err instanceof Error ? err.message : 'Solana auto-settlement failed.',
        },
      };
    }
  }

  return {
    status: 400,
    body: {
      ok: false,
      state: 'DIRECT_USDC_DELIVERED',
      txHash: cleanHash,
      error: `Auto-settlement is active for Base->BSC (domain 6) and Solana (domain 5); received domain ${destDomain}.`,
    },
  };
}
