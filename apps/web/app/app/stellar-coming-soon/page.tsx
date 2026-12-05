import Link from 'next/link';
import { ArrowLeft, Clock, ShieldCheck, Layers } from 'lucide-react';

export default function StellarComingSoonPage() {
  return (
    <main className="mx-auto w-[min(920px,calc(100%-24px))] py-12 space-y-8">
      <div>
        <Link
          href="/app/bridge"
          className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink mb-3"
        >
          <ArrowLeft className="size-3.5" /> Back to Cross-Chain Stock Buy
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-700">
          <Clock className="size-3.5" /> Coming Soon on Stellar
        </span>
        <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Native &amp; Pegged Tokenized Stocks Directly on Stellar
        </h1>
        <p className="mt-2 text-sm text-muted max-w-2xl">
          Because Parallax is strictly non-custodial, this native-Stellar stock holding experience is kept
          separate from our active Xebra-style cross-chain rail (which burns on Stellar and delivers real
          stocks directly to your Solana, Binance/BSC, Base, or X Layer wallet today).
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <section className="rounded-2xl border border-hairline bg-card p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Layers className="size-4 text-net" />
            Phase 3A — 1:1 Pegged Receipt Stocks on Stellar
          </div>
          <p className="text-xs text-muted leading-relaxed">
            A regulated / multisig custody vault holds real underlying tokenized stocks bought via{' '}
            <code className="font-mono">ParallaxBook</code>, publishes live Proof-of-Reserve and{' '}
            <code className="font-mono">shares_per_token</code> multipliers to our already-built Soroban{' '}
            <code className="font-mono">ParallaxOracle</code> (SEP-40), and issues 1:1 redeemable pegged
            Stellar SAC assets.
          </p>
        </section>

        <section className="rounded-2xl border border-hairline bg-card p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ShieldCheck className="size-4 text-net" />
            Phase 3B — Compliance-Preserving Native Stellar RWAs
          </div>
          <p className="text-xs text-muted leading-relaxed">
            Direct integration with regulated RWA issuers (Backed, Ondo, Franklin, Centrifuge) over
            compliance-aware bridging (Axelar ITS / LayerZero OFT + SEP-57 / ERC-3643) so native equity
            tokens trade directly on our already-built Soroban <code className="font-mono">ParallaxBook</code>{' '}
            while preserving issuer authorization, freeze, and clawback controls.
          </p>
        </section>
      </div>

      <div className="rounded-2xl border border-net/25 bg-net/5 p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-ink">Want to buy stocks from Stellar right now?</h2>
          <p className="mt-1 text-xs text-muted">
            Use our non-custodial cross-chain rail: burn USDC or XLM on Stellar and receive real stocks directly
            in your Solana, Binance (BSC), Base, or X Layer wallet.
          </p>
        </div>
        <Link
          href="/app/bridge"
          className="rounded-xl bg-net px-5 py-2.5 text-xs font-semibold text-white hover:opacity-90"
        >
          Open Cross-Chain Buy
        </Link>
      </div>
    </main>
  );
}
