import 'server-only';
import {
  ORDER_VENUE_LABELS,
  baseTokenFor,
  bscTokenFor,
  robinhoodTokenFor,
  solanaTokenFor,
  venuesFor,
  type OrderVenue,
} from '@parallax/registry';

export interface VenueListing {
  id: OrderVenue;
  label: string;
  /** Token symbol, as it appears in the buyer's wallet. */
  symbol: string;
  /** Token contract, or the mint on Solana. */
  address: string;
  decimals: number;
}

/** Where one stock can be bought and sold. */
export function venueListings(ticker: string): VenueListing[] {
  return venuesFor(ticker).map((id): VenueListing => {
    const label = ORDER_VENUE_LABELS[id];
    if (id === 'solana') {
      const t = solanaTokenFor(ticker)!;
      return { id, label, symbol: t.symbol, address: t.mint, decimals: t.decimals };
    }
    const t = (id === 'base' ? baseTokenFor(ticker) : id === 'robinhood' ? robinhoodTokenFor(ticker) : bscTokenFor(ticker))!;
    return { id, label, symbol: t.symbol, address: t.address, decimals: t.decimals };
  });
}
