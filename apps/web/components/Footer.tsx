import Link from 'next/link';

export function Footer() {
  return (
    <footer className="mx-auto mt-20 w-[min(1180px,calc(100%-24px))] border-t border-rule py-8 text-sm text-graphite">
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-2">
          <svg className="size-5 text-net" viewBox="0 0 100 100" fill="none">
            <circle cx="50" cy="50" r="44" fill="#00B07A" fillOpacity="0.15" />
            <circle cx="50" cy="50" r="40" stroke="#00B07A" strokeWidth="6" strokeDasharray="140 30" strokeLinecap="round" />
            <path d="M 50 16 C 68 34, 68 66, 50 84 C 32 66, 32 34, 50 16 Z" stroke="#00B07A" strokeWidth="6" strokeLinejoin="round" />
            <circle cx="50" cy="50" r="7" fill="#16130E" />
          </svg>
          <span className="font-display text-lg font-semibold text-ink">Parallax</span>
          <span className="hidden text-xs text-graphite sm:inline">· Wrappers quote. Shares decide.</span>
        </div>

        <nav aria-label="Footer" className="flex flex-wrap items-center gap-5 text-xs">
          <Link className="hover:text-ink" href="/app">Shelf</Link>
          <Link className="hover:text-ink" href="/app/bridge">Cross-Chain</Link>
          <Link className="hover:text-ink" href="/app/stellar-coming-soon">Roadmap</Link>
          <a
            className="hover:text-ink"
            href="https://github.com/parallaxtoken/parallax#readme"
            target="_blank"
            rel="noreferrer"
          >
            Docs
          </a>
          <Link className="hover:text-ink" href="/app/claim">Claim Recovery</Link>
        </nav>
      </div>
      <p className="mt-5 text-xs text-graphite">
        Non-custodial spot execution across Stellar &amp; multi-chain networks. Not investment advice.
      </p>
    </footer>
  );
}
