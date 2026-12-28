import { decodeErrorResult, parseAbi } from 'viem';
import { dec } from './format';

const abi = parseAbi([
  'error NotOwner()',
  'error NotOpen()',
  'error Expired()',
  'error BadParams()',
  'error WrapperNotAllowed()',
  'error RouterNotAllowed()',
  'error UnitPaused()',
  'error ShareFloor(uint256 got, uint256 min)',
  'error SellFloor(uint256 gotUsdt, uint256 minUsdt)',
  'error RouteFailed()',
  'error TokenIsUsdt()',
]);

/** Typed CctpEntryError codes from contracts/soroban/crates/cctp-entry/src/lib.rs (#1..#25). */
export const SOROBAN_CCTP_ENTRY_ERRORS: Record<number, string> = {
  1: 'NotAuthorized: caller is not authorized for this contract action.',
  2: 'ParallaxCctpEntry is currently paused by governance.',
  3: 'Reentrancy blocked.',
  4: 'RequestExpired: the transaction deadline passed before confirmation. Retry to get a fresh deadline.',
  5: 'DomainNotAllowed: this destination chain is not enabled on ParallaxCctpEntry yet.',
  6: 'MintRecipientZero: destination recipient address cannot be zero.',
  7: 'MintRecipientShape: destination recipient format does not match the selected chain.',
  8: 'BadFinalityThreshold: invalid Circle CCTP V2 finality threshold.',
  9: 'AmountOutOfRange: USDC amount is below the $1.00 minimum or above the per-transfer limit.',
  10: 'InvalidMinShares: minimum share floor must be greater than zero.',
  11: 'FeeAboveUserCap: protocol fee exceeded your signed max fee cap.',
  12: 'NetTooSmall: net USDC after fees is too small to bridge over Circle CCTP V2.',
  13: 'ForwardFeeInvalid: Circle forwarding fee exceeds 10% of the transfer amount — enter a slightly larger USDC/XLM amount.',
  14: 'BadParams: invalid transfer parameters (check recipient address and positive amount).',
  15: 'MathOverflow: arithmetic overflow prevented.',
  16: 'InvariantViolated: contract safety invariant prevented execution.',
  17: 'ApprovalExpiryInvalid: USDC approval expiration ledger is out of range; retry.',
  18: 'SelfDomain: destination domain cannot equal Stellar (27).',
  19: 'InsufficientAccruedFees: insufficient protocol fees for withdrawal.',
  20: 'XlmSwapNotConfigured: XLM-to-USDC Soroban swap pool is not configured on this contract yet.',
  21: 'SwapPoolInvalid: configured XLM/USDC swap pool is invalid.',
  22: 'DeliveryRecipientZero: destination delivery wallet address cannot be zero.',
  23: 'DeliveryRecipientShape: destination delivery wallet address format does not match the selected network.',
  24: 'SwapOutputTooLow: XLM → USDC swap output fell below your 2% slippage protection floor; please retry for a fresh quote.',
  25: 'XlmAmountInvalid: invalid XLM swap amount or minimum USDC floor.',
};

/** Typed ParallaxError codes from contracts/soroban/crates/types/src/lib.rs (#1..#23). */
export const SOROBAN_PARALLAX_ERRORS: Record<number, string> = {
  1: 'ParallaxBook is currently paused by governance. No orders can be placed or filled.',
  2: 'Invalid order parameters (check positive amount, share floor, and future deadline).',
  3: 'No active equity wrappers are registered for this ticker on WrapperRegistry yet.',
  4: 'Order not found in persistent contract storage.',
  5: 'This order is no longer open (it was already filled or cancelled).',
  6: 'This standing order has expired past its deadline.',
  7: 'Selected wrapper is inactive or marked instant-only.',
  8: 'Selected wrapper issuer is not permitted by your order wrapper_mask.',
  9: 'Swap router is not allowlisted in WrapperRegistry.',
  10: 'This stock wrapper is currently paused for a corporate action.',
  11: 'ShareFloorNotMet: delivered real shares fell below your signed minimum share floor — transaction reverted safely.',
  12: 'SellFloorNotMet: received USDC fell below your minimum USDC-per-share floor — transaction reverted safely.',
  13: 'Batch size must be between 1 and 20 fills per transaction.',
  14: 'Unknown wrapper token: register it in WrapperRegistry first.',
  15: 'Ticker not found in WrapperRegistry.',
  16: 'Wrapper index out of bounds for this ticker.',
  17: 'Share multiplier unit must be strictly positive.',
  18: 'Checked arithmetic overflow prevented.',
  19: 'SEP-40 Oracle price is missing for this wrapper.',
  20: 'SEP-40 Oracle price is stale (exceeded max_oracle_age); fill blocked for safety.',
  21: 'SEP-40 Oracle reported a non-positive multiplier; fill blocked.',
  22: 'Unsupported token decimals (> 18).',
  23: 'Zero tokens received after transfer_from.',
};

/** Decodes Soroban RPC / Freighter / Horizon errors into actionable plain English. */
export function explainSorobanError(raw: unknown, context: 'book' | 'cctp' = 'book'): string {
  const text = raw instanceof Error ? raw.message : String(raw ?? '');
  const codeMatch = text.match(/Error\(Contract,\s*#(\d+)\)/i);
  if (codeMatch) {
    const code = Number(codeMatch[1]);
    const table = context === 'cctp' ? SOROBAN_CCTP_ENTRY_ERRORS : SOROBAN_PARALLAX_ERRORS;
    if (table[code]) {
      return `Contract #${code} — ${table[code]}`;
    }
  }
  if (/InvalidAction|slippage exceeded/i.test(text)) {
    return 'XLM → USDC price moved beyond your 2% slippage protection floor — no XLM was spent. Please retry for a fresh quote.';
  }
  if (/op_no_trust|trustline/i.test(text)) {
    return 'Missing Stellar trustline (op_no_trust): add a Circle USDC trustline in your Stellar wallet first.';
  }
  if (/insufficient balance|underfunded|op_underfunded/i.test(text)) {
    return 'Insufficient token or XLM balance in your Stellar wallet. Top up your balance and retry.';
  }
  if (/allowance|Error\(Contract,\s*#10\)|not authorized/i.test(text) && /transfer_from/i.test(text)) {
    return 'Missing token allowance: approve USDC or stock tokens before executing.';
  }
  if (/User declined|rejected|cancel/i.test(text)) {
    return 'Signature rejected in Freighter wallet. Nothing was submitted.';
  }
  return text || 'Stellar transaction failed.';
}

/** Turns an EVM contract revert into the sentence a first-time buyer can act on. */
export function explainRevert(data: `0x${string}` | undefined, fallback = 'The transaction would fail.'): string {
  if (!data || data === '0x') return fallback;
  try {
    const e = decodeErrorResult({ abi, data });
    switch (e.errorName) {
      case 'ShareFloor': {
        const [got, min] = e.args as [bigint, bigint];
        return `This would have given you ${dec(got.toString(), 4)} shares; you asked for at least ${dec(min.toString(), 4)}.`;
      }
      case 'SellFloor': {
        const [got, min] = e.args as [bigint, bigint];
        return `This sale would have paid ${dec(got.toString(), 2)} USDT; your floor is ${dec(min.toString(), 2)} USDT.`;
      }
      case 'UnitPaused': return 'The issuer has paused this token for a corporate action. Nothing was sent.';
      case 'NotOpen': return 'This order is no longer open: it was filled or cancelled.';
      case 'Expired': return 'This order has expired.';
      case 'WrapperNotAllowed': return 'That wrapper is not allowed for this order.';
      case 'RouterNotAllowed': return 'That route is not on the allowlist.';
      case 'NotOwner': return 'Only the order owner can do that.';
      default: return `The contract refused: ${e.errorName}.`;
    }
  } catch {
    return fallback;
  }
}
