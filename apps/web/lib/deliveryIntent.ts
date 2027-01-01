import { FLAGSHIP_STOCK_TICKERS, type FlagshipStockTicker } from '@parallax/registry';

/** An order name from `orderSymbol` (`NVDA`, `NVDA__ONDO`) or `USDC`. */
export type DeliveryIntentTicker = string;

export interface DeliveryIntentPayload {
  user: string;
  ticker: DeliveryIntentTicker;
  destinationDomain: number;
  recipient: string;
  amountStroops: string;
  deadlineSec: string;
}

export const SEP53_PREFIX = 'Stellar Signed Message:\n';

/**
 * Builds the canonical human-readable SEP-53 message signed by the user's Stellar wallet
 * to cryptographically bind their destination stock wallet to the on-chain Soroban burn.
 */
export function buildDeliveryIntentMessage(payload: DeliveryIntentPayload): string {
  return [
    'Parallax Auto-Delivery Intent',
    `Stellar Account: ${payload.user.trim()}`,
    `Ticker: ${payload.ticker.toUpperCase()}`,
    `Destination Domain: ${payload.destinationDomain}`,
    `Recipient Wallet: ${payload.recipient.trim()}`,
    `Amount (stroops): ${payload.amountStroops.trim()}`,
    `Deadline: ${payload.deadlineSec.trim()}`,
  ].join('\n');
}

/**
 * Strictly parses a canonical Parallax Auto-Delivery Intent message.
 */
export function parseDeliveryIntentMessage(message: string): DeliveryIntentPayload | null {
  const lines = message.replace(/\r\n/g, '\n').trim().split('\n');
  if (lines.length !== 7 || lines[0] !== 'Parallax Auto-Delivery Intent') return null;

  const extract = (line: string, prefix: string): string | null =>
    line.startsWith(prefix) ? line.slice(prefix.length).trim() : null;

  const user = extract(lines[1]!, 'Stellar Account:');
  const rawTicker = extract(lines[2]!, 'Ticker:')?.toUpperCase() ?? null;
  const rawDomain = extract(lines[3]!, 'Destination Domain:');
  const recipient = extract(lines[4]!, 'Recipient Wallet:');
  const amountStroops = extract(lines[5]!, 'Amount (stroops):');
  const deadlineSec = extract(lines[6]!, 'Deadline:');

  if (!user || !rawTicker || !rawDomain || !recipient || !amountStroops || !deadlineSec) return null;
  if (rawTicker !== 'USDC' && !(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) return null;
  if (!/^\d+$/.test(rawDomain) || !/^\d+$/.test(amountStroops) || !/^\d+$/.test(deadlineSec)) return null;

  return {
    user,
    ticker: rawTicker as DeliveryIntentTicker,
    destinationDomain: Number(rawDomain),
    recipient,
    amountStroops,
    deadlineSec,
  };
}

/**
 * Deterministic key linking an off-chain SEP-53 signed intent to the exact on-chain
 * `ParallaxCctpEntry::buy_stock_cross_chain` invocation tuple `(user, ticker, domain, deadline)`.
 */
export function deliveryIntentTransferId(params: {
  user: string;
  ticker: string;
  destinationDomain: number;
  deadlineSec: string;
}): string {
  return `intent:${params.user.trim()}:${params.ticker.toUpperCase()}:${params.destinationDomain}:${params.deadlineSec.trim()}`;
}
