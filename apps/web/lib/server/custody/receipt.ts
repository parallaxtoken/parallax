/**
 * LedgerScan-style institutional order receipt schema & deterministic SHA-256 fingerprint.
 *
 * Unifies Stellar CCTP V2 / ParallaxAgentVault orders and Way-2 custody sandbox orders into
 * a single verifiable receipt structure ready for `/verify` and `/app/agent` (Step 2).
 */

import { createHash } from 'node:crypto';
import type { AssetBackingModel, JurisdictionScope } from '@parallax/registry';

export type ReceiptSource =
  | 'direct_buy'
  | 'agent_vault'
  | 'auto_invest_plan'
  | 'custody_sandbox';

export type ReceiptComplianceStatus =
  | 'DEFERRED_NO_KYC'
  | 'EXEMPT_DEX'
  | 'AUTH_REQUIRED_VERIFIED';

export type ReceiptReconciliationStatus =
  | 'MATCHED'
  | 'PENDING_SETTLEMENT'
  | 'DISCREPANCY';

export interface ReceiptCorporateActionNote {
  kind: 'SPLIT' | 'REVERSE_SPLIT' | 'DIVIDEND' | 'MULTIPLIER_ADJUSTMENT';
  effectiveDate: string;
  detail: string;
}

export interface InstitutionalOrderReceiptInput {
  orderId: string;
  createdAt: string;
  networkMode: 'mainnet' | 'testnet' | 'sandbox';
  source: ReceiptSource;
  ticker: string;
  symbol: string;
  cusip?: string | null;
  backingModel: AssetBackingModel;
  jurisdictionScope: JurisdictionScope;
  complianceStatus: ReceiptComplianceStatus;
  payAsset: 'USDC' | 'XLM' | 'USD+';
  spentAmount: string;
  minSharesWad: string;
  deliveredShares?: string | null;
  stellarTxHash?: string | null;
  cctpAttestationStatus?: 'PENDING' | 'COMPLETE' | 'CONFIRMED' | 'NOT_APPLICABLE';
  destinationChain: string;
  destinationTxHash?: string | null;
  deliveryRecipient: string;
  corporateActionsApplied?: ReceiptCorporateActionNote[];
  reconciliationStatus?: ReceiptReconciliationStatus;
}

export interface InstitutionalOrderReceipt extends InstitutionalOrderReceiptInput {
  schemaVersion: 'parallax.receipt.v1';
  cusip: string | null;
  deliveredShares: string | null;
  stellarTxHash: string | null;
  cctpAttestationStatus: 'PENDING' | 'COMPLETE' | 'CONFIRMED' | 'NOT_APPLICABLE';
  destinationTxHash: string | null;
  corporateActionsApplied: ReceiptCorporateActionNote[];
  reconciliationStatus: ReceiptReconciliationStatus;
  /** Canonical SHA-256 hex digest over all receipt fields (excluding this field). */
  fingerprintSha256: string;
}

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) {
    return `[${v.map(canonicalJson).join(',')}]`;
  }
  if (v !== null && typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function computeReceiptFingerprint(
  receipt: Omit<InstitutionalOrderReceipt, 'fingerprintSha256'>
): string {
  return createHash('sha256').update(canonicalJson(receipt), 'utf8').digest('hex');
}

export function buildInstitutionalReceipt(
  input: InstitutionalOrderReceiptInput
): InstitutionalOrderReceipt {
  const normalized: Omit<InstitutionalOrderReceipt, 'fingerprintSha256'> = {
    schemaVersion: 'parallax.receipt.v1',
    orderId: input.orderId,
    createdAt: input.createdAt,
    networkMode: input.networkMode,
    source: input.source,
    ticker: input.ticker.toUpperCase(),
    symbol: input.symbol,
    cusip: input.cusip ?? null,
    backingModel: input.backingModel,
    jurisdictionScope: input.jurisdictionScope,
    complianceStatus: input.complianceStatus,
    payAsset: input.payAsset,
    spentAmount: input.spentAmount,
    minSharesWad: input.minSharesWad,
    deliveredShares: input.deliveredShares ?? null,
    stellarTxHash: input.stellarTxHash ?? null,
    cctpAttestationStatus: input.cctpAttestationStatus ?? 'NOT_APPLICABLE',
    destinationChain: input.destinationChain,
    destinationTxHash: input.destinationTxHash ?? null,
    deliveryRecipient: input.deliveryRecipient,
    corporateActionsApplied: input.corporateActionsApplied ?? [],
    reconciliationStatus:
      input.reconciliationStatus ??
      (input.destinationTxHash ? 'MATCHED' : 'PENDING_SETTLEMENT'),
  };

  return {
    ...normalized,
    fingerprintSha256: computeReceiptFingerprint(normalized),
  };
}

export function verifyInstitutionalReceipt(receipt: InstitutionalOrderReceipt): boolean {
  const { fingerprintSha256, ...rest } = receipt;
  return computeReceiptFingerprint(rest) === fingerprintSha256;
}
