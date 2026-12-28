import { FLAGSHIP_STOCK_TICKERS } from '@parallax/registry';
import {
  Address as StellarAddress,
  FeeBumpTransaction,
  TransactionBuilder,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk';
import type { DeliveryIntentTicker } from './deliveryIntent';

const DEFAULT_STELLAR_MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const EVM_CCTP_DOMAINS = new Set<number>([0, 3, 6, 37]);
const SOLANA_CCTP_DOMAIN = 5;

export interface ExtractedStellarBuyIntent {
  intentVersion: 'v1' | 'v2' | 'xlm_v2' | null;
  user: string | null;
  ticker: DeliveryIntentTicker | null;
  destinationDomain: number | null;
  routeMode: number;
  amountStroops: bigint | null;
  xlmAmountStroops: bigint | null;
  minUsdcOutStroops: bigint | null;
  minSharesWad: bigint | null;
  deadlineSec: bigint | null;
  mintRecipientHex: string | null;
  deliveryRecipient: string | null;
  useContractSwap: boolean;
}

function emptyIntent(): ExtractedStellarBuyIntent {
  return {
    intentVersion: null,
    user: null,
    ticker: null,
    destinationDomain: null,
    routeMode: 0,
    amountStroops: null,
    xlmAmountStroops: null,
    minUsdcOutStroops: null,
    minSharesWad: null,
    deadlineSec: null,
    mintRecipientHex: null,
    deliveryRecipient: null,
    useContractSwap: false,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function toBigIntOrNull(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value);
  return null;
}

function parseTicker(value: unknown): DeliveryIntentTicker | null {
  if (typeof value !== 'string') return null;
  const upper = value.toUpperCase();
  if (upper === 'USDC' || (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(upper)) {
    return upper as DeliveryIntentTicker;
  }
  return null;
}

/** Encodes raw bytes using the Bitcoin/Solana Base58 alphabet (preserving leading zero bytes as '1'). */
export function base58Encode(bytes: Uint8Array): string {
  let num = 0n;
  for (const b of bytes) {
    num = num * 256n + BigInt(b);
  }
  let out = '';
  while (num > 0n) {
    out = BASE58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const b of bytes) {
    if (b === 0) out = '1' + out;
    else break;
  }
  return out || '1';
}

/**
 * Decodes a 32-byte Circle CCTP V2 recipient field into a canonical wallet address.
 * Rejects non-32-byte inputs, all-zero buffers, non-zero EVM prefixes, and unknown domains.
 */
export function decodeRecipient32(bytes: Uint8Array, destinationDomain: number): string | null {
  if (bytes.length !== 32) return null;

  let isAllZero = true;
  for (let i = 0; i < 32; i += 1) {
    if (bytes[i] !== 0) {
      isAllZero = false;
      break;
    }
  }
  if (isAllZero) return null;

  if (EVM_CCTP_DOMAINS.has(destinationDomain)) {
    for (let i = 0; i < 12; i += 1) {
      if (bytes[i] !== 0) return null;
    }
    return `0x${bytesToHex(bytes.subarray(12, 32))}`;
  }

  if (destinationDomain === SOLANA_CCTP_DOMAIN) {
    return base58Encode(bytes);
  }

  return null;
}

/**
 * Pure decoder for Stellar transaction envelopes invoking `ParallaxCctpEntry`
 * (`buy_stock_cross_chain`, `buy_stock_cross_chain_v2`, or `buy_stock_cross_chain_with_xlm`).
 * Strictly pins `contractAddress` to `expectedContractId` (M10).
 */
export function extractBuyIntentFromStellarEnvelope(
  envelopeXdr: string,
  expectedContractId: string,
  networkPassphrase: string = DEFAULT_STELLAR_MAINNET_PASSPHRASE
): ExtractedStellarBuyIntent {
  if (!expectedContractId) return emptyIntent();

  const parsed = TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
  const inner = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;
  const textDecoder = new TextDecoder();

  for (const op of inner.operations) {
    if (
      op.type !== 'invokeHostFunction' ||
      !('func' in op) ||
      op.func.type !== 'hostFunctionTypeInvokeContract'
    ) {
      continue;
    }

    const ic = op.func.invokeContract as {
      contractAddress?: xdr.ScAddress;
      functionName: { toString(): string; bytes?: Uint8Array };
      args: xdr.ScVal[];
    };

    // M10: Strictly verify the invoked contract matches the pinned ParallaxCctpEntry contract ID
    if (!ic.contractAddress) continue;
    try {
      const invokedContractId = StellarAddress.fromScAddress(ic.contractAddress).toString();
      if (invokedContractId !== expectedContractId) {
        continue;
      }
    } catch {
      continue;
    }

    const fnName = ic.functionName.bytes
      ? textDecoder.decode(ic.functionName.bytes)
      : ic.functionName.toString();

    if (
      fnName !== 'buy_stock_cross_chain' &&
      fnName !== 'buy_stock_cross_chain_v2' &&
      fnName !== 'buy_stock_cross_chain_with_xlm'
    ) {
      continue;
    }
    if (ic.args.length === 0) continue;

    const rawArg = scValToNative(ic.args[0]!);
    if (!rawArg || typeof rawArg !== 'object' || Array.isArray(rawArg)) continue;
    const nativeArg = rawArg as Record<string, unknown>;

    const user =
      typeof nativeArg.user === 'string' && nativeArg.user.length > 0 ? nativeArg.user : null;
    const ticker = parseTicker(nativeArg.ticker);
    const destinationDomain =
      typeof nativeArg.destination_domain === 'number' &&
      Number.isInteger(nativeArg.destination_domain)
        ? nativeArg.destination_domain
        : null;
    const routeMode =
      typeof nativeArg.route_mode === 'number' && Number.isInteger(nativeArg.route_mode)
        ? nativeArg.route_mode
        : 0;
    const minSharesWad = toBigIntOrNull(nativeArg.min_shares_wad);
    const deadlineSec = toBigIntOrNull(nativeArg.deadline);
    const mintRecipientHex =
      nativeArg.mint_recipient instanceof Uint8Array && nativeArg.mint_recipient.length === 32
        ? `0x${bytesToHex(nativeArg.mint_recipient)}`
        : null;

    if (fnName === 'buy_stock_cross_chain') {
      return {
        intentVersion: 'v1',
        user,
        ticker,
        destinationDomain,
        routeMode,
        amountStroops: toBigIntOrNull(nativeArg.amount),
        xlmAmountStroops: null,
        minUsdcOutStroops: null,
        minSharesWad,
        deadlineSec,
        mintRecipientHex,
        deliveryRecipient: null,
        useContractSwap: false,
      };
    }

    const deliveryRecipient =
      destinationDomain !== null && nativeArg.delivery_recipient instanceof Uint8Array
        ? decodeRecipient32(nativeArg.delivery_recipient, destinationDomain)
        : null;

    if (fnName === 'buy_stock_cross_chain_v2') {
      return {
        intentVersion: 'v2',
        user,
        ticker,
        destinationDomain,
        routeMode,
        amountStroops: toBigIntOrNull(nativeArg.amount),
        xlmAmountStroops: null,
        minUsdcOutStroops: null,
        minSharesWad,
        deadlineSec,
        mintRecipientHex,
        deliveryRecipient,
        useContractSwap: false,
      };
    }

    return {
      intentVersion: 'xlm_v2',
      user,
      ticker,
      destinationDomain,
      routeMode,
      amountStroops: null,
      xlmAmountStroops: toBigIntOrNull(nativeArg.xlm_amount),
      minUsdcOutStroops: toBigIntOrNull(nativeArg.min_usdc_out),
      minSharesWad,
      deadlineSec,
      mintRecipientHex,
      deliveryRecipient,
      useContractSwap:
        typeof nativeArg.use_contract_swap === 'boolean' ? nativeArg.use_contract_swap : false,
    };
  }

  return emptyIntent();
}
