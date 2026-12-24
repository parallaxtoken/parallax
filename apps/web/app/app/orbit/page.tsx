import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { STELLAR_TESTNET } from '@parallax/registry';
import { FullOrbitClient } from '@/components/FullOrbitClient';

export const metadata = {
  title: 'Protocol 30 Orbit Hub — Parallax',
  description:
    'Two-way Stellar ⇄ Base / Solana stock & stablecoin exchange, hardened 1-click reverse router, multi-account agent batch payouts, and 3-source oracle guard.',
};

export default function FullOrbitPage() {
  return (
    <main className="mx-auto w-[min(1100px,calc(100%-24px))] py-10 space-y-6">
      <div>
        <Link
          href="/app"
          className="inline-flex items-center gap-1.5 text-xs text-graphite hover:text-ink mb-2"
        >
          <ArrowLeft className="size-3.5" /> Back to Shelf
        </Link>
        <p className="font-mono text-xs uppercase tracking-widest text-net">
          Stellar Protocol 30 (“Bell”) · Full Orbit Suite
        </p>
        <h1 className="font-display mt-1 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Orbit Hub — Cross-Chain Stocks, Stablecoins, Agents &amp; Oracles
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-graphite">
          Interactive hub for Parallax’s two-way Stellar ⇄ Base / Solana stock &amp; USDC stablecoin rails,
          multi-account agent policy batches, 3-source multi-oracle median price guard, and Protocol 30 muxed deposit routes.
        </p>
      </div>

      <FullOrbitClient
        testnetContracts={{
          oracleId:
            process.env.NEXT_PUBLIC_STELLAR_P30_ORACLE_ID || STELLAR_TESTNET.parallaxP30OracleContractId!,
          depositRouterId:
            process.env.NEXT_PUBLIC_STELLAR_DEPOSIT_ROUTER_ID || STELLAR_TESTNET.parallaxDepositRouterContractId!,
          agentPolicyId:
            process.env.NEXT_PUBLIC_STELLAR_AGENT_POLICY_ID || STELLAR_TESTNET.parallaxAgentPolicyContractId!,
          routerId:
            process.env.NEXT_PUBLIC_STELLAR_P30_ROUTER_ID || STELLAR_TESTNET.parallaxRouterContractId!,
          cctpEntryMainnetId: 'CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3',
        }}
      />
    </main>
  );
}
