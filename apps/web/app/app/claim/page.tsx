'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ShieldCheck, Search, ExternalLink, AlertTriangle, CheckCircle2, ArrowLeft, Loader2 } from 'lucide-react';
import { FLAGSHIP_STOCK_TICKERS, type FlagshipStockTicker } from '@parallax/registry';
import { TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { signStellarTransactionXdr } from '@/lib/stellarWallet';
import { useStellarWallet } from '@/components/StellarWalletProvider';
import {
  executeSolanaJupiterSwap,
  getJupiterFallbackUrl,
  type SolanaSwapResult,
} from '@/lib/solanaSwap';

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
    destinationDomain?: string | null;
    destinationMintTxHash?: string | null;
    destinationExplorerUrl?: string | null;
    claimable: boolean;
    note: string;
  };
  steps?: Array<{ id: string; label: string; status: string }>;
  error?: string;
}

export default function ClaimRecoveryPage() {
  const { wallet: stellarWallet, connectFreighter } = useStellarWallet();
  const [txHash, setTxHash] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<StatusResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Xebra-style Base -> Stellar permissionless CCTP V2 claim state
  const [baseBurnHash, setBaseBurnHash] = useState('');
  const [stellarClaimBusy, setStellarClaimBusy] = useState(false);
  const [stellarClaimErr, setStellarClaimErr] = useState<string | null>(null);
  const [stellarClaimMsg, setStellarClaimMsg] = useState<string | null>(null);
  const [stellarMintHash, setStellarMintHash] = useState<string | null>(null);

  async function claimBaseBurnOnStellar() {
    setStellarClaimErr(null);
    setStellarClaimMsg(null);
    setStellarMintHash(null);
    const clean = baseBurnHash.trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(clean)) {
      setStellarClaimErr('Paste a valid 0x Base Mainnet Circle CCTP V2 burn transaction hash.');
      return;
    }
    if (!stellarWallet) {
      await connectFreighter();
      return;
    }
    setStellarClaimBusy(true);
    try {
      const postClaim = async (includeTrustline: boolean) => {
        const r = await fetch('/api/cctp/stellar-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            txHash: clean,
            sourceDomain: 6,
            callerStellarAddress: stellarWallet.publicKey,
            includeTrustline,
          }),
        });
        return {
          status: r.status,
          data: (await r.json()) as { ok?: boolean; step?: string; xdr?: string; amountUsdc?: number; error?: string },
        };
      };

      const server = new rpc.Server('https://mainnet.sorobanrpc.com');
      const passphrase = 'Public Global Stellar Network ; September 2015';

      let resp = await postClaim(true);
      if (resp.status === 202) {
        setStellarClaimMsg(resp.data.error || 'Circle Iris attestation still pending — retry in ~20s.');
        return;
      }
      if (!resp.data.ok || !resp.data.xdr) {
        throw new Error(resp.data.error || 'Could not prepare Stellar receive_message.');
      }

      if (resp.data.step === 'TRUSTLINE_FIRST') {
        setStellarClaimMsg('Sign in Freighter to add Circle USDC trustline…');
        const signedTrust = await signStellarTransactionXdr(resp.data.xdr, stellarWallet);
        const sentTrust = await server.sendTransaction(TransactionBuilder.fromXDR(signedTrust, passphrase));
        if (sentTrust.status === 'ERROR') throw new Error('Circle USDC trustline failed.');
        await server.pollTransaction(sentTrust.hash, { attempts: 18 });
        resp = await postClaim(false);
        if (!resp.data.ok || !resp.data.xdr) {
          throw new Error(resp.data.error || 'Could not prepare receive_message.');
        }
      }

      setStellarClaimMsg('Sign in Freighter to execute Circle MessageTransmitter::receive_message…');
      const signedMint = await signStellarTransactionXdr(resp.data.xdr, stellarWallet);
      const sentMint = await server.sendTransaction(TransactionBuilder.fromXDR(signedMint, passphrase));
      if (sentMint.status === 'ERROR') throw new Error('Stellar receive_message rejected.');
      const polled = await server.pollTransaction(sentMint.hash, { attempts: 20 });
      if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
        throw new Error(`Stellar claim final status: ${polled.status}`);
      }
      setStellarMintHash(sentMint.hash);
      setStellarClaimMsg(
        `Minted ${resp.data.amountUsdc ? `${resp.data.amountUsdc.toFixed(4)} ` : ''}native USDC on Stellar Mainnet!`
      );
    } catch (e2) {
      setStellarClaimErr(e2 instanceof Error ? e2.message : 'Stellar claim failed.');
    } finally {
      setStellarClaimBusy(false);
    }
  }

  const [settleBusy, setSettleBusy] = useState(false);
  const [settleErr, setSettleErr] = useState<string | null>(null);
  const [settleRes, setSettleRes] = useState<{
    state?: string;
    note?: string;
    stockSymbol?: string;
    stockAmount?: string;
    stockExplorerUrl?: string;
    walletTokenUrl?: string;
    error?: string;
  } | null>(null);

  const [solTicker, setSolTicker] = useState<FlagshipStockTicker>('NVDA');
  const [solUsdc, setSolUsdc] = useState('100');
  const [solBusy, setSolBusy] = useState(false);
  const [solErr, setSolErr] = useState<string | null>(null);
  const [solRes, setSolRes] = useState<SolanaSwapResult | null>(null);

  async function runSolanaSwap() {
    setSolErr(null);
    setSolRes(null);
    const amt = Number(solUsdc);
    if (!Number.isFinite(amt) || amt <= 0) {
      setSolErr('Enter a valid USDC amount.');
      return;
    }
    setSolBusy(true);
    try {
      const r = await executeSolanaJupiterSwap({ ticker: solTicker, usdcAmount: amt });
      setSolRes(r);
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : 'Jupiter swap failed.';
      setSolErr(msg === 'NO_WALLET' ? 'No Phantom/Solflare wallet detected. Use the jup.ag link.' : msg);
    } finally {
      setSolBusy(false);
    }
  }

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

  async function settleStock() {
    setSettleErr(null);
    setSettleRes(null);
    setSettleBusy(true);
    try {
      const res = await fetch('/api/cctp/settle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash: txHash.trim() }),
      });
      const data = (await res.json()) as {
        state?: string;
        note?: string;
        stockSymbol?: string;
        stockAmount?: string;
        stockExplorerUrl?: string;
        walletTokenUrl?: string;
        error?: string;
      };
      if (!res.ok && res.status !== 202) {
        setSettleErr(data.error || 'Settlement request failed.');
      } else {
        setSettleRes(data);
      }
    } catch (e2) {
      setSettleErr(e2 instanceof Error ? e2.message : 'Network error');
    } finally {
      setSettleBusy(false);
    }
  }

  return (
    <main className="mx-auto w-[min(920px,calc(100%-24px))] py-10 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Link
            href="/app"
            className="inline-flex items-center gap-1.5 text-xs text-graphite hover:text-ink mb-2"
          >
            <ArrowLeft className="size-3.5" /> Back to Shelf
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
          <button
            type="button"
            disabled={settleBusy || txHash.trim().length < 64}
            onClick={() => void settleStock()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-net/50 bg-paper px-4 py-3 text-sm font-semibold text-net transition hover:bg-net/10 disabled:opacity-50"
          >
            {settleBusy ? <Loader2 className="size-4 animate-spin" /> : null}
            <span>{settleBusy ? 'Settling…' : 'Settle Stock Delivery'}</span>
          </button>
        </div>
        {err && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{err}</span>
          </div>
        )}
        {settleErr && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{settleErr}</span>
          </div>
        )}
        {settleRes && (
          <div className="rounded-xl border border-net/30 bg-net/10 p-4 text-xs text-ink space-y-2">
            <div className="font-semibold text-net">
              Auto-Settlement Status: {settleRes.state}
            </div>
            {settleRes.note && <p className="text-graphite">{settleRes.note}</p>}
            {(settleRes.stockExplorerUrl || settleRes.walletTokenUrl) && (
              <div className="flex flex-wrap items-center gap-4 pt-1">
                {settleRes.stockExplorerUrl && (
                  <a
                    href={settleRes.stockExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-net hover:underline"
                  >
                    Track Swap <ExternalLink className="size-3.5" />
                  </a>
                )}
                {settleRes.walletTokenUrl && (
                  <a
                    href={settleRes.walletTokenUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-net hover:underline"
                  >
                    View {settleRes.stockSymbol ?? 'Stock'} in Wallet <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>
            )}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold">
                  State: <span className="font-mono">{result.iris.state}</span>
                  {result.iris.forwardState ? (
                    <span className="ml-2 text-xs font-normal text-graphite">
                      (Forward: {result.iris.forwardState})
                    </span>
                  ) : null}
                </div>
                {result.iris.destinationExplorerUrl && (
                  <a
                    href={result.iris.destinationExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-net hover:underline"
                  >
                    Destination Mint Tx <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>
              <p className="text-xs text-graphite">{result.iris.note}</p>
            </div>
          )}
        </section>
      )}

      {/* Xebra-Style Base -> Stellar Permissionless CCTP V2 Mint */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-ink">
            Finish Base → Stellar Transfer (Permissionless Mint)
          </h2>
          <p className="mt-1 text-xs text-graphite">
            Circle’s Forwarding Service does not auto-relay into Stellar yet. Paste any Base Mainnet CCTP V2 burn hash (<code className="font-mono">0x…</code>) addressed to Stellar to execute <code className="font-mono">MessageTransmitter::receive_message</code> from your own Stellar wallet.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            value={baseBurnHash}
            onChange={(e) => setBaseBurnHash(e.target.value)}
            placeholder="0x... (Base Mainnet CCTP V2 burn tx hash)"
            className="flex-1 rounded-xl border border-rule bg-paper px-4 py-3 font-mono text-sm text-ink outline-none focus:border-net"
          />
          <button
            type="button"
            disabled={stellarClaimBusy || baseBurnHash.trim().length < 66}
            onClick={() => void claimBaseBurnOnStellar()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-5 py-3 text-sm font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
          >
            {stellarClaimBusy ? <Loader2 className="size-4 animate-spin" /> : null}
            <span>
              {stellarClaimBusy
                ? 'Minting…'
                : stellarWallet
                  ? 'Finish & Mint on Stellar'
                  : 'Connect Freighter & Mint'}
            </span>
          </button>
        </div>
        {stellarClaimErr && (
          <div className="flex items-start gap-2 rounded-xl border border-gross/30 bg-gross/10 p-3 text-xs text-gross">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{stellarClaimErr}</span>
          </div>
        )}
        {stellarClaimMsg && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-net/30 bg-net/10 px-4 py-3 text-xs text-ink">
            <span className="font-medium">{stellarClaimMsg}</span>
            {stellarMintHash && (
              <a
                href={`https://stellar.expert/explorer/public/tx/${stellarMintHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-net underline"
              >
                View on StellarExpert <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>
        )}
      </section>

      {/* Solana Option B: Complete USDC -> xStock Swap via Jupiter */}
      <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">
              Complete Solana Swap (Jupiter)
            </h2>
            <p className="text-xs text-graphite">
              Once CCTP USDC arrives in your Solana wallet, swap directly into a verified xStock in 1 signature.
            </p>
          </div>
          <a
            href={getJupiterFallbackUrl(solTicker)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-net hover:underline"
          >
            Open jup.ag <ExternalLink className="size-3.5" />
          </a>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <select
            value={solTicker}
            onChange={(e) => setSolTicker(e.target.value as FlagshipStockTicker)}
            className="rounded-xl border border-rule bg-paper px-3 py-2.5 text-sm font-medium text-ink outline-none focus:border-net"
          >
            {FLAGSHIP_STOCK_TICKERS.map((t) => (
              <option key={t} value={t}>
                {t}x ({t})
              </option>
            ))}
          </select>
          <input
            type="number"
            min="1"
            step="any"
            value={solUsdc}
            onChange={(e) => setSolUsdc(e.target.value)}
            placeholder="USDC amount"
            className="num rounded-xl border border-rule bg-paper px-3 py-2.5 font-mono text-sm text-ink outline-none focus:border-net"
          />
          <button
            type="button"
            disabled={solBusy}
            onClick={() => void runSolanaSwap()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-net px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {solBusy ? <Loader2 className="size-4 animate-spin" /> : null}
            <span>{solBusy ? 'Signing…' : `Swap → ${solTicker}x`}</span>
          </button>
        </div>

        {solErr && <p className="text-xs text-gross">{solErr}</p>}
        {solRes && (
          <div className="flex items-center justify-between rounded-xl border border-net/30 bg-net/10 px-4 py-3 text-xs text-net">
            <span>
              ✓ Swapped ≈ {solRes.expectedOutTokens.toFixed(4)} {solRes.outputSymbol}
            </span>
            <a
              href={solRes.solscanUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold underline"
            >
              Solscan <ExternalLink className="size-3.5" />
            </a>
          </div>
        )}
      </section>
    </main>
  );
}
