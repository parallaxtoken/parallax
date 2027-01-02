'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Loader2, ShieldCheck, Wallet } from 'lucide-react';
import { TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { signStellarTransactionXdr } from '@/lib/stellarWallet';
import { useStellarWallet } from './StellarWalletProvider';

const TESTNET_RPC = 'https://soroban-testnet.stellar.org';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const EXPLORER = 'https://stellar.expert/explorer/testnet';

type Dict = Record<string, unknown>;

interface Mandate {
  revoked: boolean;
  spent_today_usdc: string;
  orders_today: number;
  terms: {
    max_order_usdc: string;
    daily_cap_usdc: string;
    max_orders_per_day: number;
    approval_above_usdc: string;
    expires_at: string;
    price_limits: Record<string, string>;
    route: { destination_domain: number; delivery_recipient: string };
  };
}
interface Plan {
  plan_id: string;
  paused: boolean;
  next_run_at: string;
  terms: { ticker: string; amount_usdc: string; interval_secs: string; end_at: string; max_price_usdc: string };
}
interface Pending { order_id: string; agent: string; ticker: string; amount_usdc: string; expires_at: string }
interface Order {
  orderId: string;
  txHash: string;
  at: string;
  ticker: string;
  spentUsdc: string;
  source: { kind: 'agent'; agent: string } | { kind: 'plan'; planId: string };
  stellarExplorer: string;
  destination: string | null;
  destinationExplorer: string | null;
  receipt: Dict & { fingerprintSha256: string; cctpAttestationStatus: string; deliveryRecipient: string };
}
interface Overview {
  vault: string;
  paused: boolean;
  spendableUsdc: string;
  ownerSpentTodayUsdc: string;
  launchLimits: { max_order_usdc: string; max_daily_per_owner_usdc: string };
  agents: Array<{ agent: string; mandate: Mandate; grantedAt: string | null }>;
  pending: Pending[];
  plans: Plan[];
  orders: Order[];
  ordersNotShown: number;
  historyNote: string;
  readAt: string;
}

const usdc = (stroops: string | number | undefined) => {
  const n = Number(stroops ?? 0) / 1e7;
  return n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 4 : 2 });
};
const short = (s: string, n = 6) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-4)}` : s);
const when = (secs: string | number) => new Date(Number(secs) * 1000).toLocaleString();
const evm = (hex32: string) => `0x${hex32.slice(-40)}`;
const knownKey = (owner: string) => `parallax_agent_known_v1_${owner}`;

const card = 'rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]';
const btn = 'inline-flex items-center gap-1.5 rounded-xl bg-net px-3.5 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50';
const btnQuiet = 'inline-flex items-center gap-1.5 rounded-xl border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-net disabled:opacity-50';
const btnDanger = 'inline-flex items-center gap-1.5 rounded-xl border border-gross/40 bg-paper px-3 py-1.5 text-xs font-semibold text-gross transition hover:bg-gross/10 disabled:opacity-50';
const input = 'num mt-1 w-full rounded-lg border border-rule bg-paper px-2.5 py-1.5 font-mono text-xs text-ink';
const label = 'block font-mono text-[10px] uppercase text-graphite';

export function AgentVaultClient() {
  const { wallet, connectFreighter, busy: walletBusy } = useStellarWallet();
  const owner = wallet?.publicKey ?? null;
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [done, setDone] = useState<{ what: string; hash: string } | null>(null);

  const known = useCallback((): string[] => {
    if (!owner) return [];
    try {
      const v = JSON.parse(window.localStorage.getItem(knownKey(owner)) ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }, [owner]);

  const remember = useCallback(
    (agent: string) => {
      if (!owner) return;
      const next = [...new Set([...known(), agent])].slice(-20);
      window.localStorage.setItem(knownKey(owner), JSON.stringify(next));
    },
    [owner, known],
  );

  const load = useCallback(async () => {
    if (!owner) return;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ owner, agents: known().join(',') });
      const r = await fetch(`/api/agent/vault?${q}`, { cache: 'no-store' });
      const body = (await r.json()) as Overview & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setData(body);
      body.agents.forEach((a) => remember(a.agent));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [owner, known, remember]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  /** Builds on the server, signs in Freighter on Testnet, submits, then reloads. */
  const act = useCallback(
    async (key: string, body: Dict, after?: () => void) => {
      if (!wallet || !owner) return;
      setActing(key);
      setError(null);
      setDone(null);
      try {
        const r = await fetch('/api/agent/vault', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, owner }),
        });
        const built = (await r.json()) as { unsignedXdr?: string; error?: string; summary?: { what?: string } };
        if (!r.ok || !built.unsignedXdr) throw new Error(built.error ?? `HTTP ${r.status}`);
        const signed = await signStellarTransactionXdr(built.unsignedXdr, wallet, TESTNET_PASSPHRASE);
        const server = new rpc.Server(TESTNET_RPC);
        const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signed, TESTNET_PASSPHRASE));
        if (sent.status === 'ERROR') throw new Error('Stellar Testnet rejected the transaction.');
        const polled = await server.pollTransaction(sent.hash, { attempts: 20 });
        if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`The transaction finished with status ${polled.status}.`);
        setDone({ what: built.summary?.what ?? 'Done', hash: sent.hash });
        after?.();
        await new Promise((res) => setTimeout(res, 1500));
        await load();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setActing(null);
      }
    },
    [wallet, owner, load],
  );

  if (!owner) {
    return (
      <section className={`${card} text-center`}>
        <Wallet className="mx-auto size-6 text-net" />
        <p className="mx-auto mt-3 max-w-md text-sm text-graphite">
          Connect the Stellar wallet that owns the rules. Your USDC stays in that wallet; the vault can spend only up to the limit you set.
        </p>
        <button type="button" className={`${btn} mt-4`} onClick={() => void connectFreighter()} disabled={walletBusy}>
          {walletBusy ? <Loader2 className="size-3.5 animate-spin" /> : null} Connect Freighter
        </button>
        <p className="mt-3 text-[11px] text-graphite">Stellar Testnet. Switch Freighter to Testnet before signing.</p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {error ? <p role="alert" className="rounded-xl border border-gross/40 bg-gross/10 p-3 text-xs text-gross">{error}</p> : null}
      {done ? (
        <p role="status" className="rounded-xl border border-net/40 bg-net/10 p-3 text-xs text-ink">
          {done.what}: confirmed.{' '}
          <a className="font-semibold text-net underline" href={`${EXPLORER}/tx/${done.hash}`} target="_blank" rel="noreferrer">{short(done.hash, 8)}</a>
        </p>
      ) : null}

      {!data ? (
        <p className="flex items-center gap-2 text-sm text-graphite">{loading ? <Loader2 className="size-4 animate-spin" /> : null} Reading the vault on Stellar Testnet…</p>
      ) : (
        <>
          <Spending data={data} acting={acting} act={act} />
          <Pendings data={data} acting={acting} act={act} />
          <Agents data={data} acting={acting} act={act} remember={remember} owner={owner} />
          <Plans data={data} acting={acting} act={act} />
          <Orders data={data} />
          <p className="text-[11px] text-graphite">
            {data.historyNote} Read {new Date(data.readAt).toLocaleTimeString()}.{' '}
            <button type="button" className="underline" onClick={() => void load()} disabled={loading}>Refresh</button>
          </p>
        </>
      )}
    </div>
  );
}

type Act = (key: string, body: Dict, after?: () => void) => Promise<void>;

function Spending({ data, acting, act }: { data: Overview; acting: string | null; act: Act }) {
  const [limit, setLimit] = useState('20');
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold">What the vault may spend</h2>
          <p className="mt-1 max-w-xl text-xs text-graphite">
            The smaller of your USDC balance and the limit you gave the vault. Each order takes exactly its amount in the same transaction; the vault holds nothing in between.
          </p>
        </div>
        {data.paused ? <span className="rounded-full bg-gross/15 px-3 py-1 text-xs font-semibold text-gross">Vault paused by admin</span> : null}
      </div>
      <dl className="mt-4 grid gap-3 sm:grid-cols-3">
        <Stat l="Spendable now" v={`${usdc(data.spendableUsdc)} USDC`} />
        <Stat l="Spent today" v={`${usdc(data.ownerSpentTodayUsdc)} USDC`} />
        <Stat l="Launch limits" v={`${usdc(data.launchLimits.max_order_usdc)} / order · ${usdc(data.launchLimits.max_daily_per_owner_usdc)} / day`} />
      </dl>
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="w-40">
          <span className={label}>New limit (USDC)</span>
          <input className={input} inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
        </label>
        <button type="button" className={btn} disabled={!!acting} onClick={() => void act('limit', { action: 'limit', amountUsdc: limit })}>
          {acting === 'limit' ? <Loader2 className="size-3.5 animate-spin" /> : null} Set limit
        </button>
        <button type="button" className={btnDanger} disabled={!!acting} onClick={() => void act('stop', { action: 'limit', amountUsdc: 0 })}>
          {acting === 'stop' ? <Loader2 className="size-3.5 animate-spin" /> : null} Stop all spending
        </button>
      </div>
    </section>
  );
}

function Pendings({ data, acting, act }: { data: Overview; acting: string | null; act: Act }) {
  if (data.pending.length === 0) return null;
  return (
    <section className={`${card} border-session/60`}>
      <h2 className="font-display text-xl font-semibold">Waiting for your approval</h2>
      <ul className="mt-3 space-y-2">
        {data.pending.map((p) => (
          <li key={p.order_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-paper p-3 text-sm">
            <span>
              <strong>{usdc(p.amount_usdc)} USDC</strong> of <strong>{p.ticker}</strong> from agent <span className="font-mono text-xs">{short(p.agent)}</span>
              <span className="block text-[11px] text-graphite">Expires {when(p.expires_at)}</span>
            </span>
            <span className="flex gap-2">
              <button type="button" className={btn} disabled={!!acting} onClick={() => void act(`approve-${p.order_id}`, { action: 'approve', orderId: p.order_id })}>
                {acting === `approve-${p.order_id}` ? <Loader2 className="size-3.5 animate-spin" /> : null} Approve
              </button>
              <button type="button" className={btnDanger} disabled={!!acting} onClick={() => void act(`reject-${p.order_id}`, { action: 'reject', orderId: p.order_id })}>
                Reject
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Agents({ data, acting, act, remember, owner }: { data: Overview; acting: string | null; act: Act; remember: (a: string) => void; owner: string }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ agent: '', ticker: 'NVDA', maxPrice: '300', maxOrder: '10', dailyCap: '30', perDay: '5', approveAbove: '8', deliveryEvm: '', days: '30' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const active = data.agents.filter((a) => !a.mandate.revoked);
  const revoked = data.agents.filter((a) => a.mandate.revoked);

  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-semibold">Agents and their rules</h2>
        <button type="button" className={btnQuiet} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Add an agent'}</button>
      </div>

      {open ? (
        <form
          className="mt-4 grid gap-3 rounded-xl border border-rule bg-paper p-4 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              'grant',
              {
                action: 'grant',
                agent: f.agent.trim(),
                priceLimits: { [f.ticker.trim().toUpperCase()]: f.maxPrice },
                maxOrderUsdc: f.maxOrder,
                dailyCapUsdc: f.dailyCap,
                maxOrdersPerDay: f.perDay,
                approvalAboveUsdc: f.approveAbove,
                deliveryEvm: f.deliveryEvm.trim(),
                expiresInDays: f.days,
              },
              () => {
                remember(f.agent.trim());
                setOpen(false);
              },
            );
          }}
        >
          <Field l="Agent's Stellar address" className="sm:col-span-2"><input className={input} value={f.agent} onChange={set('agent')} placeholder="G…" required /></Field>
          <Field l="Rules expire in (days)"><input className={input} value={f.days} onChange={set('days')} /></Field>
          <Field l="Stock"><input className={input} value={f.ticker} onChange={set('ticker')} /></Field>
          <Field l="Highest price per share (USDC)"><input className={input} value={f.maxPrice} onChange={set('maxPrice')} /></Field>
          <Field l="Largest order (USDC)"><input className={input} value={f.maxOrder} onChange={set('maxOrder')} /></Field>
          <Field l="Daily cap (USDC)"><input className={input} value={f.dailyCap} onChange={set('dailyCap')} /></Field>
          <Field l="Most orders per day"><input className={input} value={f.perDay} onChange={set('perDay')} /></Field>
          <Field l="Ask me above (USDC)"><input className={input} value={f.approveAbove} onChange={set('approveAbove')} /></Field>
          <Field l="Deliver to (Base Sepolia wallet)" className="sm:col-span-3"><input className={input} value={f.deliveryEvm} onChange={set('deliveryEvm')} placeholder="0x…" required /></Field>
          <div className="sm:col-span-3">
            <button type="submit" className={btn} disabled={!!acting || f.agent.trim() === owner}>
              {acting === 'grant' ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldCheck className="size-3.5" />} Sign these rules
            </button>
            <p className="mt-2 text-[11px] text-graphite">The agent can buy only this stock, at or below this price, within these caps, delivered only to this wallet. Orders above the approval amount wait for you.</p>
          </div>
        </form>
      ) : null}

      {active.length === 0 ? (
        <p className="mt-4 text-sm text-graphite">No agent has rules yet. Add one, then give it this vault's address and your owner address; it reads its rules with the MCP tool <span className="font-mono">get_mandate</span>.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {active.map(({ agent, mandate: m }) => {
            const spent = Number(m.spent_today_usdc);
            const cap = Number(m.terms.daily_cap_usdc);
            return (
              <li key={agent} className="rounded-xl bg-paper p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a className="font-mono text-xs text-net underline" href={`${EXPLORER}/account/${agent}`} target="_blank" rel="noreferrer">{short(agent, 8)}</a>
                  <button type="button" className={btnDanger} disabled={!!acting} onClick={() => void act(`revoke-${agent}`, { action: 'revoke', agent })}>
                    {acting === `revoke-${agent}` ? <Loader2 className="size-3.5 animate-spin" /> : null} Revoke
                  </button>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-rule" aria-label={`Spent today ${usdc(spent)} of ${usdc(cap)} USDC`}>
                  <div className="h-full bg-net" style={{ width: `${Math.min(100, cap > 0 ? (spent / cap) * 100 : 0)}%` }} />
                </div>
                <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
                  <Rule l="Spent today" v={`${usdc(spent)} of ${usdc(cap)} USDC`} />
                  <Rule l="Orders today" v={`${m.orders_today} of ${m.terms.max_orders_per_day}`} />
                  <Rule l="Largest order" v={`${usdc(m.terms.max_order_usdc)} USDC`} />
                  <Rule l="Asks you above" v={`${usdc(m.terms.approval_above_usdc)} USDC`} />
                  <Rule l="Stocks (highest price)" v={Object.entries(m.terms.price_limits).map(([t, p]) => `${t} ≤ ${usdc(p)}`).join(', ')} />
                  <Rule l="Expires" v={when(m.terms.expires_at)} />
                  <Rule l="Delivers to" v={short(evm(m.terms.route.delivery_recipient), 6)} />
                </dl>
              </li>
            );
          })}
        </ul>
      )}
      {revoked.length ? <p className="mt-3 text-[11px] text-graphite">Revoked: {revoked.map((a) => short(a.agent)).join(', ')}</p> : null}
    </section>
  );
}

function Plans({ data, acting, act }: { data: Overview; acting: string | null; act: Act }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ ticker: 'NVDA', amount: '4', maxPrice: '300', interval: 'weekly', endInDays: '90', deliveryEvm: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-semibold">Auto-invest plans</h2>
        <button type="button" className={btnQuiet} onClick={() => setOpen(!open)}>{open ? 'Close' : 'New plan'}</button>
      </div>
      {open ? (
        <form
          className="mt-4 grid gap-3 rounded-xl border border-rule bg-paper p-4 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void act('create_plan', { action: 'create_plan', ticker: f.ticker, amountUsdc: f.amount, maxPriceUsdc: f.maxPrice, interval: f.interval, endInDays: f.endInDays, deliveryEvm: f.deliveryEvm.trim() }, () => setOpen(false));
          }}
        >
          <Field l="Stock"><input className={input} value={f.ticker} onChange={set('ticker')} /></Field>
          <Field l="Each purchase (USDC)"><input className={input} value={f.amount} onChange={set('amount')} /></Field>
          <Field l="Highest price per share (USDC)"><input className={input} value={f.maxPrice} onChange={set('maxPrice')} /></Field>
          <Field l="How often">
            <select className={input} value={f.interval} onChange={set('interval')}>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </Field>
          <Field l="Ends in (days)"><input className={input} value={f.endInDays} onChange={set('endInDays')} /></Field>
          <Field l="Deliver to (Base Sepolia wallet)"><input className={input} value={f.deliveryEvm} onChange={set('deliveryEvm')} placeholder="0x…" required /></Field>
          <div className="sm:col-span-3">
            <button type="submit" className={btn} disabled={!!acting}>
              {acting === 'create_plan' ? <Loader2 className="size-3.5 animate-spin" /> : null} Sign this plan
            </button>
            <p className="mt-2 text-[11px] text-graphite">The first purchase is due in about two minutes. A keeper runs due plans; whoever runs one can pass only Circle&apos;s current fee, never the stock, amount, price or wallet.</p>
          </div>
        </form>
      ) : null}
      {data.plans.length === 0 ? (
        <p className="mt-4 text-sm text-graphite">No plans. A plan buys the same amount of one stock every week or month until its end date.</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {data.plans.map((p) => (
            <li key={p.plan_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-paper p-3 text-sm">
              <span>
                <strong>{usdc(p.terms.amount_usdc)} USDC</strong> of <strong>{p.terms.ticker}</strong> every {Number(p.terms.interval_secs) >= 30 * 86400 ? 'month' : 'week'}
                {p.paused ? <span className="ml-2 rounded-full bg-session/30 px-2 py-0.5 text-[11px]">Paused</span> : null}
                <span className="block text-[11px] text-graphite">Next {when(p.next_run_at)} · ends {when(p.terms.end_at)} · up to {usdc(p.terms.max_price_usdc)} USDC a share</span>
              </span>
              <span className="flex gap-2">
                <button type="button" className={btnQuiet} disabled={!!acting} onClick={() => void act(`plan-${p.plan_id}`, { action: p.paused ? 'resume_plan' : 'pause_plan', planId: p.plan_id })}>
                  {acting === `plan-${p.plan_id}` ? <Loader2 className="size-3.5 animate-spin" /> : null} {p.paused ? 'Resume' : 'Pause'}
                </button>
                <button type="button" className={btnDanger} disabled={!!acting} onClick={() => void act(`cancel-${p.plan_id}`, { action: 'cancel_plan', planId: p.plan_id })}>
                  Cancel
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Orders({ data }: { data: Overview }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => data.orders, [data.orders]);
  return (
    <section className={card}>
      <h2 className="font-display text-xl font-semibold">Orders and receipts</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-graphite">No orders in the last 7 days.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((o) => (
            <li key={o.orderId} className="rounded-xl bg-paper p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{o.spentUsdc} USDC</strong> of <strong>{o.ticker}</strong>{' '}
                  <span className="text-graphite">{o.source.kind === 'plan' ? `plan ${o.source.planId}` : `agent ${short(o.source.agent)}`} · {new Date(o.at).toLocaleString()}</span>
                </span>
                <span className="flex flex-wrap items-center gap-3 text-xs">
                  <a className="inline-flex items-center gap-1 text-net underline" href={o.stellarExplorer} target="_blank" rel="noreferrer">Stellar <ExternalLink className="size-3" /></a>
                  {o.destinationExplorer ? (
                    <a className="inline-flex items-center gap-1 text-net underline" href={o.destinationExplorer} target="_blank" rel="noreferrer">{o.destination} <ExternalLink className="size-3" /></a>
                  ) : (
                    <span className="text-graphite">Transfer {o.receipt.cctpAttestationStatus === 'PENDING' ? 'in progress' : 'not found yet'}</span>
                  )}
                  <button type="button" className="underline" onClick={() => setOpenId(openId === o.orderId ? null : o.orderId)}>{openId === o.orderId ? 'Hide receipt' : 'Receipt'}</button>
                </span>
              </div>
              {openId === o.orderId ? (
                <div className="mt-3 space-y-2">
                  <p className="text-[11px] text-graphite">
                    Fingerprint <span className="font-mono">{o.receipt.fingerprintSha256}</span>: SHA-256 of the receipt&apos;s fields in sorted order, so anyone can check it was not edited.
                  </p>
                  <pre className="max-h-64 overflow-auto rounded-lg border border-rule bg-paper-3 p-3 font-mono text-[11px] text-ink">{JSON.stringify(o.receipt, null, 2)}</pre>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {data.ordersNotShown > 0 ? <p className="mt-2 text-[11px] text-graphite">{data.ordersNotShown} older orders not shown.</p> : null}
    </section>
  );
}

function Stat({ l, v }: { l: string; v: string }) {
  return (
    <div className="rounded-xl bg-paper p-3">
      <dt className="text-[11px] text-graphite">{l}</dt>
      <dd className="num mt-1 font-display text-lg font-semibold">{v}</dd>
    </div>
  );
}

function Rule({ l, v }: { l: string; v: string }) {
  return (
    <div className="flex justify-between gap-2 border-b border-rule/60 py-1 sm:block sm:border-0">
      <dt className="text-graphite">{l}</dt>
      <dd className="num font-mono text-ink">{v}</dd>
    </div>
  );
}

function Field({ l, children, className = '' }: { l: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={className}>
      <span className={label}>{l}</span>
      {children}
    </label>
  );
}
