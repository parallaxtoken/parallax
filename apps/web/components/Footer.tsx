import Link from 'next/link';
import { Logo } from './Logo';

export function Footer() {
  return (
    <footer className="mx-auto mt-20 w-[min(1180px,calc(100%-24px))] border-t border-rule py-8 text-sm text-graphite">
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-2">
          <Logo className="size-5" />
          <span className="font-display text-lg font-semibold text-ink">Parallax</span>
          <span className="hidden text-xs text-graphite sm:inline">· Wrappers quote. Shares decide.</span>
        </div>

        <nav aria-label="Footer" className="flex flex-wrap items-center gap-5 text-xs">
          <Link className="hover:text-ink" href="/">Home</Link>
          <Link className="hover:text-ink" href="/app">Shelf</Link>
          <Link className="hover:text-ink" href="/app/swap">Swap</Link>
          <Link className="hover:text-ink" href="/app/orbit">Agent</Link>
          <Link className="hover:text-ink" href="/docs">Docs</Link>
          <Link className="hover:text-ink" href="/app/claim">Claim Recovery</Link>
        </nav>
      </div>
      <p className="mt-5 text-xs text-graphite">
        Spot execution across Stellar and other networks. Not investment advice.
      </p>
    </footer>
  );
}
