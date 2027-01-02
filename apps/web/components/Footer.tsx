import Link from 'next/link';
import { Logo } from './Logo';

const LINKS = [
  ['Home', '/'],
  ['Shelf', '/app'],
  ['Swap', '/app/swap'],
  ['Agent', '/app/agent'],
  ['Docs', '/docs'],
  ['Claim Recovery', '/app/claim'],
] as const;

export function Footer() {
  return (
    <footer className="mx-auto mt-20 flex w-[min(1180px,calc(100%-24px))] flex-col items-center gap-4 border-t border-rule py-8 text-center text-sm text-graphite">
      <div className="flex items-center gap-2">
        <Logo className="size-5" />
        <span className="font-display text-lg font-semibold text-ink">Parallax</span>
      </div>
      <nav aria-label="Footer" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        {LINKS.map(([label, href]) => (
          <Link key={href} className="hover:text-ink" href={href}>
            {label}
          </Link>
        ))}
      </nav>
      <p className="text-xs">Spot execution across Stellar and other networks. Not investment advice.</p>
    </footer>
  );
}
