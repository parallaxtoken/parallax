import { describe, expect, it } from 'vitest';
import { StrKey } from '@stellar/stellar-sdk';
import {
  ALL_STELLAR_ADDRESS_KINDS,
  PLAIN_ACCOUNT_ONLY,
  classifyStellarAddress,
  decodeStellarAddress32,
  extractContractId,
  extractPlainAccount,
  isValidStellarAddress,
  validateStellarAddress,
} from '../src/address.js';

const RAW_32_A = Buffer.alloc(32, 0x11);
const RAW_32_B = Buffer.alloc(32, 0x22);
const MUX_ID_BE = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x2a]); // 42n

const VALID_G = StrKey.encodeEd25519PublicKey(RAW_32_A);
const VALID_M = StrKey.encodeMed25519PublicKey(Buffer.concat([RAW_32_A, MUX_ID_BE]));
const VALID_C = StrKey.encodeContract(RAW_32_B);
const VALID_W = StrKey.encodeMuxedContract(Buffer.concat([RAW_32_B, MUX_ID_BE]));

function corruptLastChar(strkey: string): string {
  const last = strkey[strkey.length - 1]!;
  const replacement = last === 'A' ? 'B' : 'A';
  return strkey.slice(0, -1) + replacement;
}

const INVALID_G = corruptLastChar(VALID_G);
const INVALID_M = corruptLastChar(VALID_M);
const INVALID_C = corruptLastChar(VALID_C);
const INVALID_W = corruptLastChar(VALID_W);

describe('Stellar address validation (G, M, C, and Protocol 30 CAP-84 W)', () => {
  it('accepts valid G, M, C, and W addresses and classifies each kind accurately', () => {
    expect(VALID_G.startsWith('G')).toBe(true);
    expect(VALID_M.startsWith('M')).toBe(true);
    expect(VALID_C.startsWith('C')).toBe(true);
    expect(VALID_W.startsWith('W')).toBe(true);

    expect(classifyStellarAddress(VALID_G)).toBe('account');
    expect(classifyStellarAddress(VALID_M)).toBe('muxed-account');
    expect(classifyStellarAddress(VALID_C)).toBe('contract');
    expect(classifyStellarAddress(VALID_W)).toBe('muxed-contract');

    for (const addr of [VALID_G, VALID_M, VALID_C, VALID_W]) {
      expect(isValidStellarAddress(addr)).toBe(true);
      expect(isValidStellarAddress(`  ${addr}  `)).toBe(true);
      const res = validateStellarAddress(addr);
      expect(res.valid).toBe(true);
      expect(res.error).toBeUndefined();
    }
  });

  it('rejects invalid G, M, C, and W addresses as well as non-address StrKeys and garbage', () => {
    const secretSeed = StrKey.encodeEd25519SecretSeed(RAW_32_A);
    const invalidInputs = [
      INVALID_G,
      INVALID_M,
      INVALID_C,
      INVALID_W,
      secretSeed,
      '',
      '   ',
      '0x742d35Cc6634C0532925a3b844Bc454e4438f44e',
      'W' + 'A'.repeat(68),
      'G' + 'A'.repeat(55),
    ];

    for (const bad of invalidInputs) {
      expect(classifyStellarAddress(bad)).toBeNull();
      expect(isValidStellarAddress(bad)).toBe(false);
      const res = validateStellarAddress(bad);
      expect(res.valid).toBe(false);
      expect(res.kind).toBeNull();
      expect(res.error).toBeTruthy();
    }
  });

  it('rejects M, C, and W for plain-account-only fields with an explicit plain-account error message', () => {
    expect(
      validateStellarAddress(VALID_G, {
        allowedKinds: PLAIN_ACCOUNT_ONLY,
        fieldLabel: 'Payout destination',
      })
    ).toEqual({ valid: true, kind: 'account', address: VALID_G });

    for (const [addr, expectedKind] of [
      [VALID_M, 'muxed-account'],
      [VALID_C, 'contract'],
      [VALID_W, 'muxed-contract'],
    ] as const) {
      const res = validateStellarAddress(addr, {
        allowedKinds: PLAIN_ACCOUNT_ONLY,
        fieldLabel: 'Payout destination',
      });
      expect(res.valid).toBe(false);
      expect(res.kind).toBe(expectedKind);
      expect(res.error).toContain('Payout destination');
      expect(res.error).toContain('plain Stellar account');
      expect(res.error).toContain('G...');
    }

    const invalidPlain = validateStellarAddress(INVALID_G, {
      allowedKinds: PLAIN_ACCOUNT_ONLY,
      fieldLabel: 'Payout destination',
    });
    expect(invalidPlain.valid).toBe(false);
    expect(invalidPlain.error).toContain('plain Stellar account');
  });

  it('enforces subset allowlists such as account + muxed-account', () => {
    const allowed = ['account', 'muxed-account'] as const;
    expect(isValidStellarAddress(VALID_G, allowed)).toBe(true);
    expect(isValidStellarAddress(VALID_M, allowed)).toBe(true);
    expect(isValidStellarAddress(VALID_C, allowed)).toBe(false);
    expect(isValidStellarAddress(VALID_W, allowed)).toBe(false);

    const wRes = validateStellarAddress(VALID_W, {
      allowedKinds: allowed,
      fieldLabel: 'XLM payout destination',
    });
    expect(wRes.valid).toBe(false);
    expect(wRes.kind).toBe('muxed-contract');
    expect(wRes.error).toContain('muxed contract (W...)');
  });

  it('decodes 32-byte payloads and extracts plain account / contract IDs cleanly', () => {
    expect(Buffer.from(decodeStellarAddress32(VALID_G)!).equals(RAW_32_A)).toBe(true);
    expect(Buffer.from(decodeStellarAddress32(VALID_M)!).equals(RAW_32_A)).toBe(true);
    expect(Buffer.from(decodeStellarAddress32(VALID_C)!).equals(RAW_32_B)).toBe(true);
    expect(Buffer.from(decodeStellarAddress32(VALID_W)!).equals(RAW_32_B)).toBe(true);
    expect(decodeStellarAddress32(INVALID_W)).toBeNull();

    expect(extractPlainAccount(VALID_G)).toBe(VALID_G);
    expect(extractPlainAccount(VALID_M)).toBe(VALID_G);
    expect(extractPlainAccount(VALID_C)).toBeNull();
    expect(extractPlainAccount(VALID_W)).toBeNull();

    expect(extractContractId(VALID_C)).toBe(VALID_C);
    expect(extractContractId(VALID_W)).toBe(VALID_C);
    expect(extractContractId(VALID_G)).toBeNull();
    expect(extractContractId(VALID_M)).toBeNull();

    expect(ALL_STELLAR_ADDRESS_KINDS).toEqual([
      'account',
      'muxed-account',
      'contract',
      'muxed-contract',
    ]);
  });
});
