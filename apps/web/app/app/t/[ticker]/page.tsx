import { notFound } from 'next/navigation';
import { PublicRwaClient } from '@parallax/binance';
import { wrappersFor } from '@parallax/registry';
import { ShelfTable } from '@/components/ShelfTable';
import { TradePanel } from '@/components/TradePanel';
import { WeighingChart } from '@/components/WeighingChart';
import { TickerIcon } from '@/components/TickerIcon';
import { ScrollReveal } from '@/components/Motion';
import { getShelf } from '@/lib/server/shelf';

export const revalidate = 20;
export const preferredRegion = ['sin1', 'hkg1'];

const rwa = new PublicRwaClient({ origin: process.env.BINANCE_API_ORIGIN });

export async function generateMetadata({ params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  return { title: ticker.toUpperCase() };
}

export default async function TickerPage({ params }: { params: Promise<{ ticker: string }> }) {
  const { ticker: raw } = await params;
  const ticker = raw.toUpperCase();
  const ws = wrappersFor(ticker);
  if (ws.length === 0) notFound();
  const [shelf, meta] = await Promise.all([getShelf(ticker, 50).catch(() => null), rwa.meta(ws[0]!.token)]);
  const m = meta.ok ? meta.data : null;

  return (
    <div className="mx-auto w-[min(1180px,calc(100%-24px))] py-10">
      <ScrollReveal immediate y={14}>
        <header className="flex flex-wrap items-center gap-4">
          <TickerIcon src={m?.iconUrl ?? null} ticker={ticker} size={56} />
          <div>
            <h1 className="h2">{ticker}</h1>
            <p className="text-graphite">{m?.companyName ?? 'Tokenized equity'}{m?.industry ? `, ${m.industry}` : ''}</p>
          </div>
        </header>
      </ScrollReveal>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-6">
          <ScrollReveal immediate delay={0.06} y={18}>
            <section aria-labelledby="shelf" className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
              <h2 id="shelf" className="font-display text-xl font-semibold">Weighed in shares</h2>
              {shelf ? <ShelfTable shelf={shelf} /> : <p className="mt-3 rounded-[14px] bg-gross/10 p-3 text-sm" role="alert">The shelf could not be read. A data source is unreachable; this is not an empty market.</p>}
            </section>
          </ScrollReveal>

          {shelf?.robinhood && (
            <ScrollReveal immediate delay={0.1} y={18}>
              <section
                aria-labelledby="rhj-meta"
                className="rounded-[var(--radius-card)] border border-net/30 bg-paper-3 p-5 shadow-[var(--shadow-lift)] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-[3px] bg-net" aria-hidden />
                    <h2 id="rhj-meta" className="font-display text-base font-semibold text-ink">
                      Robinhood Chain (4663) · ERC-8056 Stock Token
                    </h2>
                  </div>
                  <a
                    href={`https://robinhoodchain.blockscout.com/token/${shelf.robinhood.contractAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-xs text-net hover:underline"
                  >
                    {shelf.robinhood.contractAddress.slice(0, 8)}…{shelf.robinhood.contractAddress.slice(-6)} ↗
                  </a>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                  <div className="rounded-xl border border-rule bg-paper p-2.5">
                    <p className="font-mono text-[10px] uppercase text-graphite">ERC-8056 uiMultiplier</p>
                    <p className="num mt-0.5 font-mono font-semibold text-ink">
                      {Number(shelf.robinhood.currentMultiplier).toFixed(6)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-rule bg-paper p-2.5">
                    <p className="font-mono text-[10px] uppercase text-graphite">Underlying vs Token</p>
                    <p className="num mt-0.5 font-mono font-semibold text-ink">
                      {shelf.robinhood.rawAsk ? `$${Number(shelf.robinhood.rawAsk).toFixed(2)}` : '–'} →{' '}
                      {shelf.robinhood.tokenAsk ? `$${Number(shelf.robinhood.tokenAsk).toFixed(2)}` : '–'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-rule bg-paper p-2.5">
                    <p className="font-mono text-[10px] uppercase text-graphite">24/5 Session</p>
                    <p className="mt-0.5 font-mono font-semibold text-net">
                      {shelf.robinhood.isTradingHalt
                        ? 'Halted'
                        : shelf.robinhood.tradingCapabilities?.allDayTradability === 'tradable'
                          ? '24/5 Active'
                          : 'Market Hours'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-rule bg-paper p-2.5">
                    <p className="font-mono text-[10px] uppercase text-graphite">Mint/Burn Vol</p>
                    <p className="num mt-0.5 font-mono font-semibold text-ink">
                      {shelf.robinhood.mintBurnUsdVolume && Number(shelf.robinhood.mintBurnUsdVolume) > 0
                        ? `$${Math.round(Number(shelf.robinhood.mintBurnUsdVolume)).toLocaleString('en-US')}`
                        : 'Live'}
                    </p>
                  </div>
                </div>

                {shelf.robinhood.corporateActions.length > 0 && (
                  <div className="rounded-xl border border-rule bg-paper p-3 text-xs space-y-1">
                    <p className="font-mono text-[10px] uppercase text-graphite">
                      Recent Corporate Actions (Multiplier History)
                    </p>
                    {shelf.robinhood.corporateActions.slice(0, 2).map((ca) => (
                      <div key={ca.id} className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="text-ink">
                          {ca.type.replace('CORPORATE_ACTION_TYPE_', '').replaceAll('_', ' ')}
                        </span>
                        <span className="text-graphite">
                          {ca.processDate
                            ? `${ca.processDate.year}-${String(ca.processDate.month).padStart(2, '0')}-${String(ca.processDate.day).padStart(2, '0')}`
                            : ca.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-[11px] leading-relaxed text-graphite">
                  Issued by Robinhood Assets (Jersey) Limited (debt security, no voting rights). Not offered in US, UK, CA, CH or restricted regions.{' '}
                  <a
                    href="http://docs.robinhood.com/rhj"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-net underline"
                  >
                    Prospectus &amp; restrictions ↗
                  </a>
                </p>
              </section>
            </ScrollReveal>
          )}
        </div>
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <ScrollReveal immediate delay={0.12} y={18}>
            <TradePanel ticker={ticker} bookDeployed={Boolean(process.env.NEXT_PUBLIC_PARALLAXBOOK)} />
          </ScrollReveal>
        </aside>
      </div>

      <ScrollReveal y={22}>
        <section aria-labelledby="chart" className="mt-8 rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
          <h2 id="chart" className="font-display text-xl font-semibold">The weighing chart</h2>
          <p className="mb-3 text-sm text-graphite">USD per share for each wrapper, last 7 days, hourly.</p>
          <WeighingChart ticker={ticker} />
        </section>
      </ScrollReveal>
    </div>
  );
}
