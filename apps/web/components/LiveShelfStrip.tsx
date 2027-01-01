import { stockRows } from '@/lib/server/stocks';
import { StockRowCard } from './StockRowCard';

/** A few well-known stocks from the shelf. */
export async function LiveShelfStrip() {
  const rows = await stockRows(['NVDA', 'AAPL', 'TSLA', 'SPY']);
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {rows.map((r) => (
        <StockRowCard key={r.ticker} stock={r} />
      ))}
    </ul>
  );
}
