import { StrKey } from '@stellar/stellar-sdk';

/**
 * Classification of Stellar StrKey address types, including Protocol 30
 * CAP-84 muxed contract addresses (`W...`).
 */
export type StellarAddressKind = 'account' | 'muxed-account' | 'contract' | 'muxed-contract';

export const ALL_STELLAR_ADDRESS_KINDS: readonly StellarAddressKind[] = [
  'account',
  'muxed-account',
  'contract',
  'muxed-contract',
] as const;

export const PLAIN_ACCOUNT_ONLY: readonly StellarAddressKind[] = ['account'] as const;

const KIND_LABELS: Record<StellarAddressKind, string> = {
  account: 'plain account (G...)',
  'muxed-account': 'muxed account (M...)',
  contract: 'contract (C...)',
  'muxed-contract': 'muxed contract (W...)',
};

export interface StellarAddressValidationOptions {
  /** Allowed Stellar address kinds. Defaults to all four (`G`, `M`, `C`, `W`). */
  allowedKinds?: readonly StellarAddressKind[];
  /** Human-readable field name included in error messages (e.g. "Payout destination"). */
  fieldLabel?: string;
}

export interface StellarAddressValidationResult {
  valid: boolean;
  kind: StellarAddressKind | null;
  address: string;
  error?: string;
}

/**
 * Classifies a Stellar StrKey address as `account` (`G`), `muxed-account` (`M`),
 * `contract` (`C`), or Protocol 30 CAP-84 `muxed-contract` (`W`).
 * Returns `null` if the input is not a valid StrKey of any of these four kinds.
 */
export function classifyStellarAddress(address: string): StellarAddressKind | null {
  if (typeof address !== 'string') return null;
  const trimmed = address.trim();
  if (!trimmed) return null;

  if (StrKey.isValidEd25519PublicKey(trimmed)) return 'account';
  if (StrKey.isValidMed25519PublicKey(trimmed)) return 'muxed-account';
  if (StrKey.isValidContract(trimmed)) return 'contract';
  if (StrKey.isValidMuxedContract(trimmed)) return 'muxed-contract';
  return null;
}

/**
 * Returns `true` if `address` is a valid Stellar address whose kind is in `allowedKinds`
 * (defaults to `G`, `M`, `C`, and Protocol 30 `W` addresses).
 */
export function isValidStellarAddress(
  address: string,
  allowedKinds: readonly StellarAddressKind[] = ALL_STELLAR_ADDRESS_KINDS
): boolean {
  const kind = classifyStellarAddress(address);
  return kind !== null && allowedKinds.includes(kind);
}

/**
 * Validates a Stellar StrKey address against an allowed set of address kinds and
 * returns a descriptive error message when invalid or disallowed.
 *
 * When `allowedKinds` is restricted to `['account']`, the error message explicitly
 * informs the caller that a plain Stellar `G...` account address is required.
 */
export function validateStellarAddress(
  address: string,
  options: StellarAddressValidationOptions = {}
): StellarAddressValidationResult {
  const allowedKinds = options.allowedKinds ?? ALL_STELLAR_ADDRESS_KINDS;
  const fieldLabel = options.fieldLabel ?? 'Stellar address';
  const trimmed = typeof address === 'string' ? address.trim() : '';
  const kind = classifyStellarAddress(trimmed);

  if (kind !== null && allowedKinds.includes(kind)) {
    return { valid: true, kind, address: trimmed };
  }

  const plainOnly = allowedKinds.length === 1 && allowedKinds[0] === 'account';

  if (plainOnly) {
    if (kind !== null) {
      return {
        valid: false,
        kind,
        address: trimmed,
        error: `${fieldLabel} must be a plain Stellar account address (G...), not a ${KIND_LABELS[kind]}.`,
      };
    }
    return {
      valid: false,
      kind: null,
      address: trimmed,
      error: `${fieldLabel} must be a valid plain Stellar account address starting with G.`,
    };
  }

  const expected = allowedKinds.map((k) => KIND_LABELS[k]).join(', ');
  if (kind !== null) {
    return {
      valid: false,
      kind,
      address: trimmed,
      error: `${fieldLabel} does not support ${KIND_LABELS[kind]} addresses; expected ${expected}.`,
    };
  }

  return {
    valid: false,
    kind: null,
    address: trimmed,
    error: `Invalid ${fieldLabel} (expected ${expected}).`,
  };
}

/**
 * Decodes the underlying 32-byte key/contract hash from any valid Stellar address:
 * - `G...`: 32-byte Ed25519 public key
 * - `M...`: first 32 bytes (underlying Ed25519 public key)
 * - `C...`: 32-byte Soroban contract ID
 * - `W...`: first 32 bytes (underlying Soroban contract ID, CAP-84)
 */
export function decodeStellarAddress32(address: string): Uint8Array | null {
  const trimmed = typeof address === 'string' ? address.trim() : '';
  const kind = classifyStellarAddress(trimmed);
  if (!kind) return null;

  if (kind === 'account') {
    return new Uint8Array(StrKey.decodeEd25519PublicKey(trimmed));
  }
  if (kind === 'muxed-account') {
    return new Uint8Array(StrKey.decodeMed25519PublicKey(trimmed).subarray(0, 32));
  }
  if (kind === 'contract') {
    return new Uint8Array(StrKey.decodeContract(trimmed));
  }
  return new Uint8Array(StrKey.decodeMuxedContract(trimmed).subarray(0, 32));
}

/**
 * Extracts the underlying plain `G...` Ed25519 account from a `G...` or `M...` address.
 * Returns `null` for contract (`C...`), muxed contract (`W...`), or invalid addresses.
 */
export function extractPlainAccount(address: string): string | null {
  const trimmed = typeof address === 'string' ? address.trim() : '';
  const kind = classifyStellarAddress(trimmed);
  if (kind === 'account') return trimmed;
  if (kind === 'muxed-account') {
    const raw = StrKey.decodeMed25519PublicKey(trimmed);
    return StrKey.encodeEd25519PublicKey(Buffer.from(raw.subarray(0, 32)));
  }
  return null;
}

/**
 * Extracts the underlying `C...` contract ID from a `C...` or CAP-84 `W...` address.
 * Returns `null` for account (`G...`), muxed account (`M...`), or invalid addresses.
 */
export function extractContractId(address: string): string | null {
  const trimmed = typeof address === 'string' ? address.trim() : '';
  const kind = classifyStellarAddress(trimmed);
  if (kind === 'contract') return trimmed;
  if (kind === 'muxed-contract') {
    const raw = StrKey.decodeMuxedContract(trimmed);
    return StrKey.encodeContract(Buffer.from(raw.subarray(0, 32)));
  }
  return null;
}
