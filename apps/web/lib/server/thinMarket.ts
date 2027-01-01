import { ORDER_VENUE_LABELS, type OrderVenue } from '@parallax/registry';

/** Some tokens trade so thinly that an order would hand most of its value to the pool. Those are refused. */
const MAX_LOSS = 0.1;

export class ThinMarketError extends Error {
  constructor(ticker: string, venue: OrderVenue, loss: number, side: 'buy' | 'sell') {
    super(
      `${ticker} has too few ${side === 'sell' ? 'buyers' : 'sellers'} on ${ORDER_VENUE_LABELS[venue]} right now. ` +
        `You would lose about ${Math.min(99, Math.round(loss * 100))}% of your money, so this ${side === 'sell' ? 'sale' : 'purchase'} is blocked. ` +
        'Try a smaller amount or another network.',
    );
  }
}

/** Throws when what comes back is worth far less than what goes in. Unknown values pass: there is nothing to compare. */
export function refuseThinMarket(p: { ticker: string; venue: OrderVenue; side: 'buy' | 'sell'; valueIn: number | null; valueOut: number | null }) {
  if (!p.valueIn || p.valueOut === null || !(p.valueIn > 0) || !Number.isFinite(p.valueOut)) return;
  const loss = 1 - p.valueOut / p.valueIn;
  if (loss > MAX_LOSS) throw new ThinMarketError(p.ticker, p.venue, loss, p.side);
}
