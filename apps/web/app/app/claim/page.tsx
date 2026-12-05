'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ShieldCheck, Search, ExternalLink, AlertTriangle, CheckCircle2, ArrowLeft } from 'lucide-react';

interface StatusResponse {
  ok?: boolean;
  network?: string;
  txHash?: string;
  stellarStatus?: string;
  stellarConfirmed?: boolean;
  ledger?: number | null;
  explorerUrl?: string;
  iris?: {
    state: string;
    attestation?: string | null;
    message?: string | null;
    forwardState?: string | null;
    claimable: boolean;
    note: string;
  };
  steps?: Array<{ id: string; label: string; status: string }>;
  error?: string;
}

export default function ClaimRecoveryPage() {
  const [txHash, setTxHash] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<StatusResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function inspect(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/cctp/status?txHash=${encodeURIComponent(txHash.trim())}`);
      const data = (await res.json()) as StatusResponse;
      if (!res.ok) {
        setErr(data.error || 'Could not look up Stellar transaction.');
      } else {
        setResult(data);
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto w-[min(920px,calc(100%-24px))] py-10 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Link
            href="/app/bridge"
            className="inline-flex items-center gap-1.5 text-xs text-graphite hover:text-ink mb-2"
          >
            <ArrowLeft className="size-3.5" /> Back to Cross-Chain Buy
          </Link>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">
            Claim Recovery
          </h1>
          <p className="mt-1 text-sm text-graphite">
            Paste a Stellar burn transaction hash to check attestation status and recover USDC if forwarding stalled.
          </p>
        </div>
      </div>

      <form
        onSubmit={inspect}
        className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4"
      >
        <label className="block text-xs font-medium uppercase tracking-wider text-graphite">
          Stellar Burn Transaction Hash
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            value={txHash}
            onChange={(e) => setTxHash(e.target.value)}
            placeholder="64-character hex hash"
            className="flex-1 rounded-xl border border-rule bg-paper px-4 py-3 font-mono text-sm text-ink outline-none focus:border-net"
          />
          <button
            type="submit"
            disabled={loading || txHash.trim().length < 64}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-net px-5 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            <Search className="size-4" />
            {loading ? 'Checking…' : 'Inspect Burn'}
          </button>
        </div>
        {err && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{err}</span>
          </div>
        )}
      </form>

      {result && (
        <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-net" />
              <span className="font-semibold text-ink">
                Network: {result.network?.toUpperCase()} · Status: {result.stellarStatus}
              </span>
              {result.ledger && (
                <span className="rounded-full bg-paper-2 px-2.5 py-0.5 font-mono text-xs text-graphite">
                  Ledger #{result.ledger}
                </span>
              )}
            </div>
            {result.explorerUrl && (
              <a
                href={result.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-net hover:underline"
              >
                StellarExpert <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {(result.steps ?? []).map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-rule bg-paper p-4 flex items-start gap-2.5"
              >
                <CheckCircle2
                  className={`size-4 mt-0.5 shrink-0 ${
                    s.status === 'done'
                      ? 'text-net'
                      : s.status === 'failed'
                        ? 'text-gross'
                        : 'text-graphite'
                  }`}
                />
                <div>
                  <div className="text-xs font-semibold text-ink">{s.label}</div>
                  <div className="mt-0.5 text-xs uppercase text-graphite">{s.status}</div>
                </div>
              </div>
            ))}
          </div>

          {result.iris && (
            <div className="rounded-xl border border-net/25 bg-net/5 p-4 text-sm text-ink space-y-2">
              <div className="font-semibold">
                State: <span className="font-mono">{result.iris.state}</span>
              </div>
              <p className="text-xs text-graphite">{result.iris.note}</p>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
