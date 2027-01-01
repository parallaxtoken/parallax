import { PublicRwaClient } from '@parallax/binance';
import { CORE_TICKERS, TICKERS, wrappersFor } from '@parallax/registry';
import { ShelfBrowser, type ShelfRowData } from '@/components/ShelfBrowser';
import { ScrollReveal } from '@/components/Motion';
import { getShelf } from '@/lib/server/shelf';
import { fetchRobinhoodAssetsMap } from '@/lib/server/robinhood';

export const revalidate = 30;
export const preferredRegion = ['sin1', 'hkg1'];
export const metadata = { title: 'Shelf' };

const rwa = new PublicRwaClient({ origin: process.env.BINANCE_API_ORIGIN });

const BLOCKED_CONCEPT_RE =
  /\b(trump|pelosi|biden|obama|musk|buffett|cathie|wood|congress|senate|politician|election|meme|wsb|wallstreetbets|nancy|donald)\b/i;

const ISSUER_LEGEND = [
  { key: 'BSTOCKS', label: 'bStocks', chip: 'bg-unit' },
  { key: 'ONDO', label: 'Ondo', chip: 'bg-session' },
  { key: 'XSTOCKS', label: 'xStocks', chip: 'bg-gross' },
  { key: 'ROBINHOOD', label: 'Robinhood', chip: 'bg-net' },
] as const;

export default async function ShelfPage() {
  const rhAssets = await fetchRobinhoodAssetsMap();
  const rows: ShelfRowData[] = await Promise.all(
    TICKERS.map(async (t): Promise<ShelfRowData> => {
      const ws = wrappersFor(t);
      const core = CORE_TICKERS.includes(t);
      const first = ws[0]!;
      const meta = await rwa.meta(first.token).catch(() => null);
      let live: ShelfRowData['live'] = null;
      if (core) {
        try {
          const s = await getShelf(t, 50);
          const best = s?.wrappers.find((w) => w.registryIndex === s.bestIndex);
          live = { bestSymbol: best?.symbol ?? null, bestShares: best?.quote?.sharesWad ?? null, usdPerShare: best?.quote?.usdPerShare ?? null, unreadable: !!s?.degraded && !best };
        } catch {
          live = { bestSymbol: null, bestShares: null, usdPerShare: null, unreadable: true };
        }
      }
      const m = meta && meta.ok ? meta.data : null;
      const cleanConcepts = (m?.conceptsEn ?? []).filter((c) => !BLOCKED_CONCEPT_RE.test(c));
      const baseIssuers: string[] = Array.from(new Set(ws.map((w) => w.issuer)));
      if (rhAssets.has(t.toUpperCase())) baseIssuers.push('ROBINHOOD');
      return {
        ticker: t, company: m?.companyName ?? null, icon: m?.iconUrl ?? null, concepts: cleanConcepts,
        issuers: baseIssuers,
        deepestPoolUsd: Math.max(0, ...ws.map((w) => w.deepestDirectPool?.reserveUsd ?? 0)) || null,
        live, core,
      };
    }),
  );
  rows.sort((a, b) => Number(b.core) - Number(a.core) || (b.deepestPoolUsd ?? 0) - (a.deepestPoolUsd ?? 0));

  const conceptCounts = new Map<string, number>();
  for (const r of rows) {
    for (const c of r.concepts) {
      conceptCounts.set(c, (conceptCounts.get(c) ?? 0) + 1);
    }
  }
  const concepts = [...conceptCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c)
    .slice(0, 8);

  return (
    <div className="mx-auto w-[min(1180px,calc(100%-24px))] py-10">
      <ScrollReveal immediate y={14}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-graphite">{rows.length} stocks</p>
            <h1 className="h2 mt-1">The Shelf</h1>
          </div>
          <div
            aria-label="Stock wrapper issuer colors"
            className="flex flex-wrap items-center gap-3 rounded-xl border border-rule bg-paper-3 px-3.5 py-2 text-xs text-graphite"
          >
            <span className="font-mono text-[11px] uppercase tracking-wider text-graphite">Issuers:</span>
            {ISSUER_LEGEND.map((item) => (
              <span key={item.key} className="inline-flex items-center gap-1.5 font-medium text-ink">
                <span className={`size-2.5 rounded-[3px] ${item.chip}`} />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>
      </ScrollReveal>
      <div className="mt-6"><ShelfBrowser rows={rows} concepts={concepts} /></div>
    </div>
  );
}
