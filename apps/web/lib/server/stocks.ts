import 'server-only';
import { PublicRwaClient } from '@parallax/binance';
import { wrappersFor } from '@parallax/registry';
import { fetchRobinhoodAssetsForPage } from './robinhood';
import { venueListings, type VenueListing } from './venueListings';

export interface StockRow {
  ticker: string;
  name: string;
  icon: string | null;
  venues: VenueListing[];
}

const rwa = new PublicRwaClient({ origin: process.env.BINANCE_API_ORIGIN });

/** Company logo by ticker. Robinhood's own token images are all the same feather, so they are not used. */
const companyLogo = (ticker: string) => `https://financialmodelingprep.com/image-stock/${ticker.replaceAll('.', '-')}.png`;

/** Name, icon and networks for each stock. */
export async function stockRows(tickers: readonly string[]): Promise<StockRow[]> {
  const robinhood = await fetchRobinhoodAssetsForPage();
  return Promise.all(
    tickers.map(async (ticker): Promise<StockRow> => {
      const first = wrappersFor(ticker)[0];
      const meta = first ? await rwa.meta(first.token).catch(() => null) : null;
      const m = meta?.ok ? meta.data : null;
      const rh = robinhood.get(ticker);
      return {
        ticker,
        name: m?.companyName ?? rh?.tokenName.split('•')[0]?.trim() ?? ticker,
        icon: m?.iconUrl ?? companyLogo(ticker),
        venues: venueListings(ticker),
      };
    }),
  );
}
