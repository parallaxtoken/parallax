import Link from 'next/link';
import { ArrowRight, CheckCircle2, Cpu, ExternalLink, Globe, Layers, ShieldCheck } from 'lucide-react';

export const metadata = {
  title: 'Docs — Parallax',
  description:
    'How Parallax executes non-custodial US stock buys from Stellar Mainnet (USDC & XLM) to Base Mainnet, verified on-chain evidence, and native Stellar RWA ownership coming soon.',
};

export default function DocsPage() {
  return (
    <main className="mx-auto w-[min(920px,calc(100%-24px))] py-10 sm:py-12 space-y-8 sm:space-y-10">
      {/* Header */}
      <header className="space-y-3 border-b border-rule pb-8">
        <p className="font-mono text-xs uppercase tracking-widest text-net">Documentation</p>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          How Parallax Works
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-graphite sm:text-base">
          Parallax is a non-custodial execution protocol for tokenized US stocks and real-world assets (RWAs) starting
          on the Stellar Network. Compare wrappers by real share value, pay with <strong className="text-ink">USDC</strong> or{' '}
          <strong className="text-ink">XLM</strong> on Stellar Mainnet, and receive verified shares directly in your wallet.
        </p>
      </header>

      {/* 1. Core Principle */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)] sm:p-6 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-unit">
          <ShieldCheck className="size-4" />
          <span>1. The Core Idea</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          Wrappers quote. Shares decide.
        </h2>
        <p className="text-sm leading-relaxed text-graphite">
          Tokenized stocks from different issuers (bStocks, Ondo, xStocks, Base Mainnet <code className="font-mono text-ink">*c</code>)
          trade at different token units, spreads, and liquidity depths. Parallax normalizes every wrapper into{' '}
          <strong className="text-ink">real shares per dollar</strong> using live on-chain unit multipliers and
          independent market feeds — so you always see what a share truly costs before you sign.
        </p>
      </section>

      {/* 2. Architecture & Execution Pipeline */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)] sm:p-6 space-y-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-net">
          <Cpu className="size-4" />
          <span>2. Under the Hood (Live on Stellar Mainnet)</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          How Stellar → Real Stock execution runs
        </h2>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">Pay in USDC or XLM (Native Stellar SDEX)</h3>
            <p className="text-xs leading-relaxed text-graphite">
              Spend Circle Mainnet <code className="font-mono text-ink">USDC</code> directly from Freighter, or pay with
              native <code className="font-mono text-ink">XLM</code>. When paying in XLM, Parallax swaps{' '}
              <code className="font-mono text-ink">XLM → USDC</code> atomically inside your own Stellar wallet via
              Stellar’s protocol-native SDEX (<code className="font-mono text-ink">pathPaymentStrictSend</code>) and
              auto-adds a USDC trustline if needed.
            </p>
          </div>

          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">SEP-53 Signed Intent + Soroban Burn</h3>
            <p className="text-xs leading-relaxed text-graphite">
              Because Soroban transactions cannot attach a Stellar Memo, Freighter first signs a human-readable{' '}
              <strong className="text-ink">SEP-53</strong> Ed25519 message binding your destination wallet, ticker,
              amount, and deadline. Then <code className="font-mono text-ink">ParallaxCctpEntry</code> burns USDC via
              Circle Mainnet CCTP V2 with zero principal held by Parallax.
            </p>
          </div>

          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">Base Mainnet Auto-Delivery</h3>
            <p className="text-xs leading-relaxed text-graphite">
              Circle Iris attests and forwards USDC onto Base Mainnet (Chain ID 8453). Parallax verifies your SEP-53
              signature against the on-chain Stellar burn and executes an immediate Base Mainnet swap (KyberSwap +
              LI.FI fallback), delivering real stock (<code className="font-mono text-ink">NVDAc</code>,{' '}
              <code className="font-mono text-ink">TSLAc</code>, <code className="font-mono text-ink">AAPLc</code>,
              etc.) straight into your wallet.
            </p>
          </div>

          <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">Non-Custodial Recovery &amp; SDK</h3>
            <p className="text-xs leading-relaxed text-graphite">
              Every burn is publicly auditable and recoverable anytime via{' '}
              <Link href="/app/claim" className="font-semibold text-net underline">
                /app/claim
              </Link>
              . Developers can integrate the same Soroban contracts using{' '}
              <a
                href="https://www.npmjs.com/package/@parallaxtoken/stellar-sdk"
                target="_blank"
                rel="noreferrer"
                className="font-mono text-net underline"
              >
                @parallaxtoken/stellar-sdk
              </a>{' '}
              on npm.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Verified On-Chain Mainnet Evidence */}
      <section className="rounded-[var(--radius-card)] border border-net/35 bg-paper-3 p-5 shadow-[var(--shadow-lift)] sm:p-6 space-y-4">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-net">
          <CheckCircle2 className="size-4" />
          <span>3. Verified On-Chain Mainnet Evidence</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          Auditable Stellar Mainnet → Base Mainnet proof
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] border-separate border-spacing-y-2 text-left text-xs">
            <thead>
              <tr className="font-mono text-[11px] uppercase tracking-wider text-graphite">
                <th className="px-3 py-1 font-normal">Component / Hop</th>
                <th className="px-3 py-1 font-normal">Mainnet Proof</th>
              </tr>
            </thead>
            <tbody>
              {[
                {
                  label: 'Stellar ParallaxCctpEntry (Soroban v27)',
                  text: 'CBI5TAWZE6…IZO3 (Circle Mainnet CCTP V2)',
                  href: 'https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3',
                },
                {
                  label: 'Base ParallaxCctpReceiver & WrapperRegistry',
                  text: '0x341C…55eF & 0x10fB…2D89 (Sourcify exact_match)',
                  href: 'https://basescan.org/address/0x341C73CbD8703F57394c62882F490265392d55eF',
                },
                {
                  label: 'Live Stellar Mainnet Burn (NVDA)',
                  text: 'b3fc4710…39ef51 (Ledger 65,855,878)',
                  href: 'https://stellar.expert/explorer/public/tx/b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51',
                },
                {
                  label: 'Live Circle CCTP V2 Forward → Base Mint',
                  text: '0xc329c2…cd96be (0.893456 USDC bridged)',
                  href: 'https://basescan.org/tx/0xc329c244b3c8f7c1008c477eb7b4f6d143f79ec16f3e931b09cd9d3706cd96be',
                },
                {
                  label: 'Live Base Mainnet Stock Delivery (NVDAc)',
                  text: '0x5325df…9dc5e5 (0.00659544 NVDAc delivered)',
                  href: 'https://basescan.org/tx/0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5',
                },
              ].map((row) => (
                <tr key={row.label} className="bg-paper">
                  <td className="rounded-l-xl px-3 py-2.5 font-medium text-ink">{row.label}</td>
                  <td className="rounded-r-xl px-3 py-2.5 font-mono">
                    <a
                      href={row.href}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-net hover:underline"
                    >
                      <span>{row.text}</span>
                      <ExternalLink className="size-3 shrink-0" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4. Roadmap — Direct Stock & RWA Ownership on Stellar Network */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)] sm:p-6 space-y-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-session">
          <Layers className="size-4" />
          <span>4. Bringing Real-World Assets to Stellar</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          From cross-chain execution today to owning stocks directly on Stellar
        </h2>
        <p className="text-sm leading-relaxed text-graphite">
          Rather than minting unbacked synthetic tokens on Stellar, Parallax brings real tokenized US equities to
          Stellar users in three deliberate stages:
        </p>

        <ol className="space-y-3">
          <li className="rounded-xl border border-net/40 bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
                <Globe className="size-4 text-net" />
                Stage 1 — Stellar Mainnet → Base Mainnet Stock Delivery
              </span>
              <span className="rounded-full bg-net/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-net">
                Live Mainnet
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-graphite">
              Spend Stellar Mainnet <code className="font-mono text-ink">USDC</code> or{' '}
              <code className="font-mono text-ink">XLM</code> from Freighter and receive real tokenized stocks (
              <code className="font-mono text-ink">NVDAc</code>, <code className="font-mono text-ink">TSLAc</code>,{' '}
              <code className="font-mono text-ink">AAPLc</code>, <code className="font-mono text-ink">MSFTc</code>,{' '}
              <code className="font-mono text-ink">GOOGLc</code>, <code className="font-mono text-ink">AMZNc</code>,{' '}
              <code className="font-mono text-ink">METAc</code>, <code className="font-mono text-ink">wtSPYM</code>,{' '}
              <code className="font-mono text-ink">wtQQQM</code>) directly in your Base wallet via Soroban + Circle CCTP V2.
            </p>
          </li>

          <li className="rounded-xl border border-rule bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                Stage 2 — Expanded Multi-Chain Auto-Delivery (Solana &amp; BNB Chain)
              </span>
              <span className="rounded-full bg-paper-2 px-2.5 py-0.5 font-mono text-[11px] font-medium text-graphite">
                In Rollout
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-graphite">
              Automatic best-share routing across Base Mainnet, Solana xStocks (Jupiter), and BNB Chain bStocks (LI.FI)
              so users always get the deepest real-share execution.
            </p>
          </li>

          <li className="rounded-xl border border-session/45 bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                Stage 3 — Buying &amp; Owning Stocks Directly on the Stellar Network
              </span>
              <span className="rounded-full bg-session/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                Coming Soon
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-graphite">
              Buy, hold, and own 1:1 Proof-of-Reserve backed tokenized stocks and real-world assets directly inside your
              Stellar wallet — settled atomically on Soroban <code className="font-mono text-ink">ParallaxBook</code>,{' '}
              <code className="font-mono text-ink">WrapperRegistry</code>, and SEP-40 oracles with zero cross-chain hops
              required.
            </p>
          </li>
        </ol>
      </section>

      {/* CTA Footer */}
      <div className="flex flex-col items-start justify-between gap-4 rounded-[var(--radius-card)] border border-rule bg-paper-2 px-6 py-5 sm:flex-row sm:items-center">
        <div>
          <p className="text-sm font-semibold text-ink">Ready to explore live markets?</p>
          <p className="text-xs text-graphite">Browse stocks on The Shelf and buy directly from Stellar Mainnet.</p>
        </div>
        <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center">
          <Link
            href="/app"
            className="inline-flex items-center justify-center gap-2 rounded-[var(--radius-capsule)] bg-net px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90"
          >
            Open Shelf <ArrowRight className="size-4" />
          </Link>
          <a
            href="https://github.com/parallaxtoken/parallax"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center rounded-[var(--radius-capsule)] border border-rule bg-paper-3 px-4 py-2.5 text-xs font-medium text-ink hover:border-net"
          >
            Source Code
          </a>
        </div>
      </div>
    </main>
  );
}
