import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Coins,
  ExternalLink,
  Layers,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { BalanceArtifact } from '@/components/hero/BalanceArtifact';
import { LiveShelfStrip } from '@/components/LiveShelfStrip';
import { HeroEntrance, ScrollReveal } from '@/components/Motion';

export const revalidate = 60;

const EVIDENCE_ITEMS = [
  {
    label: 'Stellar Mainnet Contract',
    value: 'CBI5…IZO3',
    detail: 'Soroban v27 ParallaxCctpEntry wired to Circle Mainnet CCTP V2',
    href: 'https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3',
    linkText: 'StellarExpert',
  },
  {
    label: 'Live Mainnet Burn (NVDA)',
    value: 'Ledger 65,855,878',
    detail: 'SEP-53 signed wallet intent + non-custodial USDC burn on Stellar',
    href: 'https://stellar.expert/explorer/public/tx/b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51',
    linkText: 'Verify Burn',
  },
  {
    label: 'Real Stock Delivered (Base)',
    value: '0.00659544 NVDAc',
    detail: 'Auto-swapped on Base Mainnet Block 66,875,980 straight to user wallet',
    href: 'https://basescan.org/tx/0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5',
    linkText: 'BaseScan Proof',
  },
  {
    label: 'Official Stellar SDK',
    value: '@parallaxtoken/stellar-sdk',
    detail: 'Published live on npm (v0.1.0) · 92/92 unit tests passing',
    href: 'https://www.npmjs.com/package/@parallaxtoken/stellar-sdk',
    linkText: 'View on npm',
  },
] as const;

const HOW_IT_WORKS = [
  {
    step: '01',
    icon: Coins,
    title: 'Pay in USDC or XLM on Stellar',
    body: 'Connect Freighter on Stellar Mainnet. Spend Circle USDC directly or pay with native XLM — Parallax routes XLM → USDC atomically through Stellar’s native SDEX with zero custody.',
  },
  {
    step: '02',
    icon: ShieldCheck,
    title: 'Bind Your Wallet & Burn on Soroban',
    body: 'Sign an off-chain SEP-53 message locking your destination wallet, then confirm your Soroban burn on ParallaxCctpEntry. Circle CCTP V2 attests and forwards native USDC.',
  },
  {
    step: '03',
    icon: Wallet,
    title: 'Real Stock Lands in Your Wallet',
    body: 'Base Mainnet auto-delivery swaps your arrived USDC into real tokenized stocks (NVDAc, TSLAc, AAPLc, MSFTc, GOOGLc, AMZNc, METAc, wtSPYM, wtQQQM) straight into your own wallet.',
  },
] as const;

export default async function Landing() {
  return (
    <div className="space-y-16 pb-10 md:space-y-24">
      {/* 1. Hero — Responsive 2-column grid */}
      <section className="mx-auto w-[min(1180px,calc(100%-24px))] pt-8 sm:pt-12 md:pt-16">
        <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-8">
          <HeroEntrance className="space-y-6 lg:col-span-7">
            <div
              data-hero="badge"
              className="inline-flex flex-wrap items-center gap-2 rounded-full border border-net/30 bg-net/10 px-3.5 py-1.5 text-xs font-medium text-net"
            >
              <span className="live-beacon size-2 rounded-full bg-net" aria-hidden />
              <span>Live on Stellar Mainnet · Pay with USDC or XLM</span>
            </div>

            <h1 data-hero="title" className="display tracking-tight">
              Buy real US stocks from Stellar.{' '}
              <span className="text-graphite">
                Own the{' '}
                <em className="font-serif font-medium italic text-ink">share</em>.
              </span>
            </h1>

            <p data-hero="body" className="max-w-xl text-base leading-relaxed text-graphite sm:text-[1.06rem]">
              Non-custodial real-world asset (RWA) execution starting on the Stellar Network. Compare tokenized
              equities by true shares per dollar, pay in <strong className="font-medium text-ink">USDC</strong> or{' '}
              <strong className="font-medium text-ink">XLM</strong>, and receive verified shares straight in your wallet.
            </p>

            <div data-hero="actions" className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Link
                href="/app"
                className="group inline-flex w-full items-center justify-center gap-2 rounded-[var(--radius-capsule)] bg-ink px-6 py-3.5 text-sm font-semibold text-paper transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)] sm:w-auto"
              >
                <span>Open The Shelf</span>
                <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              </Link>
              <Link
                href="/docs"
                className="inline-flex w-full items-center justify-center gap-2 rounded-[var(--radius-capsule)] border border-rule bg-paper-3 px-6 py-3.5 text-sm font-medium text-ink transition hover:-translate-y-0.5 hover:border-net/50 sm:w-auto"
              >
                Read Docs
              </Link>
              <Link
                href="/app/claim"
                className="inline-flex w-full items-center justify-center rounded-[var(--radius-capsule)] px-4 py-3 text-sm font-medium text-graphite underline-offset-4 hover:text-ink hover:underline sm:w-auto"
              >
                Track / Claim
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-2.5 pt-2 text-xs sm:grid-cols-3">
              {[
                '1. Pay USDC or XLM on Stellar',
                '2. Circle CCTP V2 → Base Mainnet',
                '3. Real stock lands in your wallet',
              ].map((item) => (
                <div
                  key={item}
                  data-hero="step"
                  className="flex items-center gap-2 rounded-xl border border-rule bg-paper-3 px-3 py-2.5 font-medium text-ink transition hover:border-net/40"
                >
                  <CheckCircle2 className="size-3.5 shrink-0 text-net" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </HeroEntrance>

          <div className="mx-auto w-full max-w-[440px] lg:col-span-5 lg:max-w-none">
            <BalanceArtifact className="block h-auto w-full" />
          </div>
        </div>
      </section>

      {/* 2. Verified On-Chain Evidence (Stellar Mainnet -> Real-World Assets) */}
      <section
        className="mx-auto w-[min(1180px,calc(100%-24px))]"
        aria-labelledby="onchain-evidence"
      >
        <ScrollReveal>
          <div className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)] sm:p-7">
            <div data-reveal className="flex flex-col justify-between gap-3 border-b border-rule pb-5 sm:flex-row sm:items-end">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-widest text-net">
                  Verified On-Chain Mainnet Evidence
                </p>
                <h2 id="onchain-evidence" className="font-display text-2xl font-semibold text-ink sm:text-3xl">
                  Real Stellar transactions. Real tokenized stocks.
                </h2>
              </div>
              <a
                href="https://github.com/parallaxtoken/parallax/blob/main/EVIDENCE.md"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-net hover:underline"
              >
                Full Audit Trail (EVIDENCE.md) <ExternalLink className="size-3.5" />
              </a>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {EVIDENCE_ITEMS.map((item) => (
                <div
                  key={item.label}
                  data-reveal
                  className="card-interactive flex flex-col justify-between rounded-xl border border-rule bg-paper p-4 space-y-3 hover:border-net/40"
                >
                  <div className="space-y-1">
                    <p className="font-mono text-[11px] uppercase tracking-wider text-graphite">
                      {item.label}
                    </p>
                    <p className="font-display text-lg font-semibold text-ink break-words">
                      {item.value}
                    </p>
                    <p className="text-xs leading-relaxed text-graphite">{item.detail}</p>
                  </div>
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-net hover:underline"
                  >
                    {item.linkText} <ExternalLink className="size-3" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        </ScrollReveal>
      </section>

      {/* 3. How Stellar -> RWA Execution Works */}
      <section className="mx-auto w-[min(1180px,calc(100%-24px))]" aria-labelledby="how-it-works">
        <ScrollReveal>
          <div data-reveal className="mb-6 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-graphite">Architecture</p>
              <h2 id="how-it-works" className="font-display mt-1 text-2xl font-semibold text-ink sm:text-3xl">
                From Stellar wallet to real shares in three steps
              </h2>
            </div>
            <Link href="/docs" className="text-sm font-medium text-ink underline underline-offset-4">
              Read technical docs →
            </Link>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {HOW_IT_WORKS.map((item) => {
              const Icon = item.icon;
              return (
                <article
                  key={item.step}
                  data-reveal
                  className="card-interactive rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)] space-y-3 hover:border-net/40"
                >
                  <div className="flex items-center justify-between">
                    <span className="grid size-10 place-items-center rounded-xl bg-net/10 text-net">
                      <Icon className="size-5" />
                    </span>
                    <span className="font-mono text-xs font-semibold text-graphite">{item.step}</span>
                  </div>
                  <h3 className="font-display text-lg font-semibold text-ink">{item.title}</h3>
                  <p className="text-sm leading-relaxed text-graphite">{item.body}</p>
                </article>
              );
            })}
          </div>
        </ScrollReveal>
      </section>

      {/* 4. Live Market Shelf */}
      <section className="mx-auto w-[min(1180px,calc(100%-24px))]" aria-labelledby="strip">
        <ScrollReveal>
          <div data-reveal className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-graphite">Wrappers quote. Shares decide.</p>
              <h2 id="strip" className="font-display mt-1 text-2xl font-semibold text-ink">
                Live Market Shelf
              </h2>
            </div>
            <Link href="/app" className="text-sm font-medium text-ink underline underline-offset-4">
              View all stocks →
            </Link>
          </div>
          <div data-reveal>
            <LiveShelfStrip />
          </div>
        </ScrollReveal>
      </section>

      {/* 5. Coming Soon: Buying & Owning Stocks Directly on Stellar Network */}
      <section
        className="mx-auto w-[min(1180px,calc(100%-24px))]"
        aria-labelledby="stellar-native-roadmap"
      >
        <ScrollReveal>
          <div className="rounded-[var(--radius-card)] border border-session/40 bg-paper-3 p-6 shadow-[var(--shadow-lift)] sm:p-8">
            <div data-reveal className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-session/20 px-3 py-1 font-mono text-xs font-semibold text-ink">
                <Sparkles className="size-3.5 text-session" />
                Coming Soon on Stellar Network
              </span>
              <span className="font-mono text-xs text-graphite">Phase 3 · Native Stellar RWAs</span>
            </div>

            <h2
              data-reveal
              id="stellar-native-roadmap"
              className="font-display mt-3 text-2xl font-semibold tracking-tight text-ink sm:text-3xl"
            >
              Buying and owning stocks directly on the Stellar Network
            </h2>
            <p data-reveal className="mt-2 max-w-3xl text-sm leading-relaxed text-graphite sm:text-base">
              Today, Parallax unlocks live real-world equity liquidity by bridging Stellar{' '}
              <strong className="font-medium text-ink">USDC</strong> and{' '}
              <strong className="font-medium text-ink">XLM</strong> straight into real tokenized stocks on Base Mainnet
              and Solana. Next, as regulated RWA issuers and 1:1 Proof-of-Reserve vaults launch on Stellar Mainnet, you
              will buy, hold, and own real US equities <strong className="font-medium text-ink">directly inside your Stellar wallet</strong> — with zero cross-chain hops.
            </p>

            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <div data-reveal className="card-interactive rounded-xl border border-net/30 bg-paper p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-ink">Live Today — Cross-Chain from Stellar</span>
                  <span className="rounded-full bg-net/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-net">
                    Live Mainnet
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-graphite">
                  Spend Stellar <code className="font-mono text-ink">USDC</code> or{' '}
                  <code className="font-mono text-ink">XLM</code> via Soroban{' '}
                  <code className="font-mono text-ink">ParallaxCctpEntry</code> + Circle CCTP V2 and automatically
                  receive real tokenized shares (<code className="font-mono text-ink">NVDAc</code>,{' '}
                  <code className="font-mono text-ink">TSLAc</code>, <code className="font-mono text-ink">AAPLc</code>,
                  and 6 more) directly in your Base Mainnet wallet.
                </p>
              </div>

              <div data-reveal className="card-interactive rounded-xl border border-session/40 bg-paper p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <Layers className="size-4 text-session" />
                    Direct Ownership on Stellar Network
                  </span>
                  <span className="rounded-full bg-session/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                    Coming Soon
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-graphite">
                  Hold 1:1 backed Stellar Asset Contract (SAC) stocks and real-world assets directly in Freighter, settled
                  atomically through Soroban <code className="font-mono text-ink">ParallaxBook</code>,{' '}
                  <code className="font-mono text-ink">WrapperRegistry</code>, and SEP-40 Proof-of-Reserve oracles
                  (already deployed &amp; verified on Stellar Testnet).
                </p>
              </div>
            </div>
          </div>
        </ScrollReveal>
      </section>

      {/* 6. Bottom CTA */}
      <section className="mx-auto w-[min(1180px,calc(100%-24px))]">
        <ScrollReveal>
          <div className="flex flex-col items-start justify-between gap-5 rounded-[var(--radius-card)] bg-[#16130E] px-6 py-7 text-[#F4EFE5] sm:flex-row sm:items-center sm:px-8">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-widest text-net">Start Executing</p>
              <h2 className="font-display text-2xl font-semibold text-[#F4EFE5]">
                Compare real shares and buy from Stellar today.
              </h2>
              <p className="text-sm text-[#F4EFE5]/70">
                Non-custodial, open-source, and verified live on Stellar Mainnet &amp; Base Mainnet.
              </p>
            </div>
            <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row">
              <Link
                href="/app"
                className="group inline-flex items-center justify-center gap-2 rounded-[var(--radius-capsule)] bg-net px-6 py-3 text-sm font-semibold text-white transition hover:opacity-90"
              >
                <span>Launch Shelf</span>
                <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              </Link>
              <a
                href="https://github.com/parallaxtoken/parallax"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-capsule)] border border-white/20 bg-white/10 px-5 py-3 text-sm font-medium text-[#F4EFE5] transition hover:bg-white/15"
              >
                GitHub <ExternalLink className="size-3.5" />
              </a>
            </div>
          </div>
        </ScrollReveal>
      </section>
    </div>
  );
}
