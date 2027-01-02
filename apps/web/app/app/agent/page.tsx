import Link from 'next/link';
import { AgentVaultClient } from '@/components/AgentVaultClient';

export const metadata = {
  title: 'Parallax Agent',
  description: 'Give an AI agent or a schedule rules to buy stocks for you. Your USDC stays in your wallet; the rules are enforced on Stellar.',
};

const VAULT = 'CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK';

export default function AgentPage() {
  return (
    <main className="mx-auto w-[min(1100px,calc(100%-24px))] space-y-6 py-10">
      <header>
        <p className="font-mono text-[11px] uppercase text-graphite">Stellar Testnet · beta</p>
        <h1 className="font-display mt-1 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Parallax Agent</h1>
        <p className="mt-3 max-w-2xl text-sm text-graphite">
          Let an AI agent, or a weekly or monthly plan, buy US stocks for you within rules you sign: which stocks, the highest price, how much per order and per day, and where the stock goes. Orders above your approval amount wait for you. Revoke an agent or stop all spending at any time.
        </p>
        <p className="mt-2 max-w-2xl text-xs text-graphite">
          The rules live in the{' '}
          <a className="underline" href={`https://stellar.expert/explorer/testnet/contract/${VAULT}`} target="_blank" rel="noreferrer">ParallaxAgentVault contract</a>.
          The agent signs its own orders with its own key; Parallax never holds your USDC. Delivery on the destination network still passes through a Parallax settler wallet (see <Link className="underline" href="/docs">Docs</Link>). No KYC on Testnet.
        </p>
        <p className="mt-2 text-xs text-graphite">
          Agents connect through the MCP tools at <span className="font-mono">/mcp</span>. Plan keeper status: <a className="underline" href="/api/agent/vault/keeper">/api/agent/vault/keeper</a>. Batch payouts moved to <Link className="underline" href="/app/orbit">Orbit</Link>; the BNB Chain order keeper is at <Link className="underline" href="/app/keeper">Keeper</Link>.
        </p>
      </header>
      <AgentVaultClient />
    </main>
  );
}
