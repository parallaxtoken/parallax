import Link from 'next/link';
import { ArrowRight, Globe, Layers, ShieldCheck, Cpu } from 'lucide-react';

export const metadata = {
  title: 'Docs — Parallax',
  description: 'How Parallax works under the hood, cross-chain stock execution, and bringing native tokenized stocks to Stellar.',
};

export default function DocsPage() {
  return (
    <main className="mx-auto w-[min(920px,calc(100%-24px))] py-12 space-y-10">
      {/* Header */}
      <header className="space-y-3 border-b border-rule pb-8">
        <p className="font-mono text-xs uppercase tracking-widest text-net">Documentation</p>
        <h1 className="font-display text-4xl font-semibold tracking-tight text-ink">
          How Parallax Works
        </h1>
        <p className="max-w-2xl text-base text-graphite">
          Parallax is a non-custodial execution protocol for tokenized stocks. Compare wrappers by real share value, buy directly across chains from Stellar, and settle straight into your own wallet.
        </p>
      </header>

      {/* 1. What Parallax Solves */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-unit">
          <ShieldCheck className="size-4" />
          <span>1. The Core Idea</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          Wrappers quote. Shares decide.
        </h2>
        <p className="text-sm leading-relaxed text-graphite">
          Tokenized stocks from different issuers (Ondo, bStocks, xStocks) trade at different token units, spreads, and liquidity depths. Parallax normalizes every wrapper into <strong className="text-ink">real shares per dollar</strong> using live on-chain multipliers and independent market feeds—so you always know what a share actually costs before you sign.
        </p>
      </section>

      {/* 2. Background Architecture */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-net">
          <Cpu className="size-4" />
          <span>2. Under the Hood</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          How execution runs in the background
        </h2>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">Live Price &amp; Route Engine</h3>
            <p className="text-xs leading-relaxed text-graphite">
              Before you sign, Parallax queries live liquidity and quotes across Solana (Jupiter xStocks), BNB Chain &amp; Base (LI.FI &amp; Binance Web3), and Circle Iris fee endpoints. It calculates exact fees, expected shares, and a minimum share floor you approve.
            </p>
          </div>

          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">Stellar Entry &amp; CCTP Burn</h3>
            <p className="text-xs leading-relaxed text-graphite">
              When buying from Stellar, you sign once with your Stellar wallet. If you pay in <code className="font-mono text-ink">XLM</code>, our Soroban router converts it to <code className="font-mono text-ink">USDC</code> on-chain, then <code className="font-mono text-ink">ParallaxCctpEntry</code> burns the USDC via Circle CCTP V2 with your destination wallet and minimum share floor encoded in the payload.
            </p>
          </div>

          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">Destination Settlement</h3>
            <p className="text-xs leading-relaxed text-graphite">
              Circle Iris attests the burn and mints USDC onto your chosen destination network (Solana, Binance BSC, Base, or X Layer), where the swap executes and delivers the real tokenized stock directly to the destination wallet you pasted.
            </p>
          </div>

          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">Non-Custodial Enforcement</h3>
            <p className="text-xs leading-relaxed text-graphite">
              Parallax never holds user deposits or private keys. On-chain contracts verify your recipient address and share floor—if liquidity shifts past your limit, the fill refuses or refunds USDC directly to your wallet.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Bringing Parallax to Stellar */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-session">
          <Layers className="size-4" />
          <span>3. Bringing Stocks to the Stellar Network</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          From cross-chain access today to native Stellar RWAs
        </h2>
        <p className="text-sm leading-relaxed text-graphite">
          Today, deep tokenized-equity liquidity lives primarily on Solana, BNB Chain, and Base. Rather than minting fake or illiquid tokens on Stellar, Parallax brings stocks to Stellar in three deliberate stages:
        </p>

        <ol className="space-y-3">
          <li className="rounded-xl border border-net/40 bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
                <Globe className="size-4 text-net" />
                Stage 1 — Cross-Chain Execution from Stellar
              </span>
              <span className="rounded-full bg-net/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-net">
                Active
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-graphite">
              Users spend Stellar USDC or XLM directly from the Shelf and receive real, liquid tokenized stocks on Solana, Binance (BSC), Base, or X Layer in one non-custodial flow powered by Soroban contracts and Circle CCTP V2.
            </p>
          </li>

          <li className="rounded-xl border border-rule bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                Stage 2 — Unified Best-Share Multi-Chain Routing
              </span>
              <span className="rounded-full bg-paper-2 px-2.5 py-0.5 font-mono text-[11px] font-medium text-graphite">
                Next
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-graphite">
              Automatic best-share routing across Solana, BSC, Base, and X Layer with gasless/fee-abstracted settlement so users only pick a stock and a destination wallet.
            </p>
          </li>

          <li className="rounded-xl border border-session/40 bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                Stage 3 — Native &amp; 1:1 Pegged Stocks on Stellar
              </span>
              <span className="rounded-full bg-session/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                Coming Soon
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-graphite">
              Once regulated RWA issuers and 1:1 Proof-of-Reserve vaults (verified via SEP-40 oracles) launch on Stellar Mainnet, Parallax will settle native Stellar Asset Contract (SAC) stocks directly into Stellar wallets through <code className="font-mono text-ink">ParallaxBook</code> and <code className="font-mono text-ink">WrapperRegistry</code>—with zero cross-chain hops required.
            </p>
          </li>
        </ol>
      </section>

      {/* CTA Footer */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-card)] border border-rule bg-paper-2 px-6 py-5">
        <div>
          <p className="text-sm font-semibold text-ink">Ready to explore live markets?</p>
          <p className="text-xs text-graphite">Browse stocks on the Shelf and select your destination network.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/app"
            className="inline-flex items-center gap-2 rounded-[var(--radius-capsule)] bg-net px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90"
          >
            Open Shelf <ArrowRight className="size-4" />
          </Link>
          <a
            href="https://github.com/parallaxtoken/parallax"
            target="_blank"
            rel="noreferrer"
            className="rounded-[var(--radius-capsule)] border border-rule bg-paper-3 px-4 py-2.5 text-xs font-medium text-ink hover:border-net"
          >
            Source Code
          </a>
        </div>
      </div>
    </main>
  );
}
