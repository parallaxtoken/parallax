import Link from 'next/link';
import { ArrowRight, Clock, Globe, Layers } from 'lucide-react';

export default function StellarComingSoonPage() {
  return (
    <main className="mx-auto w-[min(920px,calc(100%-24px))] py-10 space-y-8">
      <div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-session/20 px-3 py-1 text-xs font-semibold text-ink">
          <Clock className="size-3.5" /> Roadmap · Coming Soon on Stellar
        </span>
        <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Parallax Roadmap
        </h1>
        <p className="mt-2 text-sm text-graphite">
          Non-custodial stock execution from Stellar today; native &amp; pegged stocks directly on Stellar next.
        </p>
      </div>

      <div className="grid gap-4">
        <section className="rounded-[var(--radius-card)] border border-net/40 bg-paper-3 p-6 space-y-2 shadow-[var(--shadow-lift)]">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              <Globe className="size-4 text-net" /> Phase 1 — Cross-Chain Stock Buy from Stellar
            </span>
            <span className="rounded-full bg-net/15 px-2.5 py-0.5 text-xs font-semibold text-net">Active</span>
          </div>
          <p className="text-xs text-graphite">
            Burn USDC or XLM on Stellar via Circle CCTP V2 and receive real tokenized stocks directly in your
            Solana, Binance (BSC), Base, or X Layer wallet with on-chain share-floor enforcement.
          </p>
        </section>

        <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink">Phase 2 — Multi-Chain Aggregator &amp; Sell-Back</span>
            <span className="rounded-full bg-paper-2 px-2.5 py-0.5 text-xs font-medium text-graphite">Next</span>
          </div>
          <p className="text-xs text-graphite">
            Best-share routing across Solana, BSC, Base, and X Layer plus gasless sell-back returning USDC
            straight to your Stellar wallet.
          </p>
        </section>

        <section className="rounded-[var(--radius-card)] border border-session/40 bg-paper-3 p-6 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              <Layers className="size-4 text-session" /> Phase 3 — Native &amp; Pegged Stocks on Stellar
            </span>
            <span className="rounded-full bg-session/20 px-2.5 py-0.5 text-xs font-semibold text-ink">
              Coming Soon on Stellar
            </span>
          </div>
          <p className="text-xs text-graphite">
            1:1 vault-backed pegged Stellar receipts (SEP-40 Proof-of-Reserve) and compliance-preserving native
            Stellar RWA bridging so tokenized stocks live directly inside Stellar wallets.
          </p>
        </section>
      </div>

      <Link
        href="/app/bridge"
        className="inline-flex items-center gap-2 rounded-xl bg-net px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
      >
        Open Cross-Chain Buy <ArrowRight className="size-4" />
      </Link>
    </main>
  );
}
