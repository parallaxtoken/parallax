'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  BASE_VERIFIED_STOCKS,
  CCTP_DOMAIN,
  DESTINATION_NETWORKS,
  STELLAR_MAINNET,
  STELLAR_TESTNET,
  encodeEvmRecipient32,
  type FlagshipStockTicker,
} from '@parallax/registry';
import {
  ParallaxCctpClient,
  estimateAquariusXlmToUsdc,
} from '@parallaxtoken/stellar-sdk';
import {
  getNetworkPassphrase,
  getRpcUrl,
  isMainnetMode,
  signStellarTransactionXdr,
} from '@/lib/stellarWallet';
import { TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { useStellarWallet } from './StellarWalletProvider';

interface AgentBatchResponse {
  ok: boolean;
  policyVerdict: 'APPROVED' | 'BLOCKED_BY_POLICY';
  violations: string[];
  xlmPriceUsd: number;
  legCount: number;
  totalUsdc: number;
  remainingDailyCapUsdc: number;
  legs: Array<{
    index: number;
    recipient: string;
    chain: 'stellar' | 'base' | 'solana' | 'invalid';
    payAsset: 'USDC' | 'XLM';
    ticker: string;
    amount: number;
    usdcValue: number;
    estimatedOutput: string;
    valid: boolean;
    error?: string;
  }>;
  stellarAtomicOpCount: number;
  atomicStellarXdr: string | null;
  sorobanAgentPolicyContract: string;
  sorobanBatchPayload: Array<{ recipient: string; ticker: string; amount_usdc: string }>;
  error?: string;
}

export function FullOrbitClient() {
  const { wallet, connectFreighter } = useStellarWallet();
  const connectedStellar = wallet?.publicKey ?? null;
  const scopeRef = useRef<HTMLElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const [maxPerTx, setMaxPerTx] = useState('25');
  const [dailyCap, setDailyCap] = useState('100');
  const [allowedTickers, setAllowedTickers] = useState<string[]>(['NVDA', 'AAPL', 'TSLA', 'USDC', 'XLM']);
  const [agentPrompt, setAgentPrompt] = useState(
    'Send 5 USDC of NVDA to 0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1 and 4 USDC to GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK and 10 XLM to GDRDVM5UVXUY4YFUHE66RAQNTUHEEG2F5DWV2Z2MKPZASFKBTS2RGO3X'
  );
  const [batchPlan, setBatchPlan] = useState<AgentBatchResponse | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchSigning, setBatchSigning] = useState(false);
  const [batchTxResult, setBatchTxResult] = useState<{
    ok: boolean;
    txHash?: string;
    explorerUrl?: string;
    error?: string;
  } | null>(null);
  const [crossChainBusyIdx, setCrossChainBusyIdx] = useState<number | null>(null);
  const [crossChainResults, setCrossChainResults] = useState<
    Record<number, { ok: boolean; txHash?: string; explorerUrl?: string; note?: string; error?: string }>
  >({});

  async function executeCrossChainBaseLeg(leg: AgentBatchResponse['legs'][number]) {
    if (!wallet) {
      await connectFreighter();
      return;
    }
    setCrossChainBusyIdx(leg.index);
    setCrossChainResults((prev) => ({
      ...prev,
      [leg.index]: { ok: true, note: 'Preparing 1-signature CCTP V2 transaction…' },
    }));
    try {
      const mainnet = isMainnetMode();
      const rpcUrl = getRpcUrl();
      const networkPassphrase = getNetworkPassphrase();
      const cctpEntryId =
        process.env.NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID ||
        (mainnet ? STELLAR_MAINNET.parallaxCctpEntryContractId! : STELLAR_TESTNET.parallaxCctpEntryContractId!);

      const deliveryRecipient32 = encodeEvmRecipient32(leg.recipient);
      let mintRecipient32 = deliveryRecipient32;
      let autoSettle = false;

      if (mainnet && leg.ticker !== 'USDC' && leg.ticker in BASE_VERIFIED_STOCKS) {
        try {
          const sRes = await fetch('/api/cctp/settle', { cache: 'no-store' });
          const sData = (await sRes.json()) as { baseAutoSettleReady?: boolean; baseSettlerAddress?: string };
          if (sData.baseAutoSettleReady && sData.baseSettlerAddress) {
            mintRecipient32 = encodeEvmRecipient32(sData.baseSettlerAddress);
            autoSettle = true;
          }
        } catch {
          /* direct USDC delivery fallback */
        }
      }

      const cctpClient = new ParallaxCctpClient({
        contractId: cctpEntryId,
        rpcUrl,
        networkPassphrase,
      });

      const deadlineSec = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const forwardFeeStroops = BigInt(Math.round(DESTINATION_NETWORKS.base.estimatedForwardFeeUsd * 1e7));
      const maxWrapperFeeStroops = 5_000_000n;
      const tickerKey = (leg.ticker in BASE_VERIFIED_STOCKS ? leg.ticker : 'USDC') as FlagshipStockTicker | 'USDC';
      const latestLedger = (await cctpClient.server.getLatestLedger()).sequence;

      let prepared: Awaited<ReturnType<ParallaxCctpClient['prepareBuyStockCrossChainV2Tx']>>;
      if (leg.payAsset === 'XLM') {
        const xlmStroops = BigInt(Math.round(leg.amount * 1e7));
        const estUsdcStroops = await estimateAquariusXlmToUsdc({
          rpcUrl,
          networkPassphrase,
          xlmStroops,
          sourceAccount: wallet.publicKey,
        });
        if (!estUsdcStroops || estUsdcStroops <= 0n) {
          throw new Error('Live Aquarius XLM→USDC quote unavailable; retry shortly.');
        }
        const minUsdcOutStroops = (estUsdcStroops * 97n) / 100n;
        prepared = await cctpClient.prepareBuyStockCrossChainWithXlmTx({
          user: wallet.publicKey,
          xlmAmountStroops: xlmStroops,
          minUsdcOutStroops,
          useContractSwap: true,
          destinationDomain: CCTP_DOMAIN.base,
          routeMode: DESTINATION_NETWORKS.base.routeModeEnum,
          mintRecipient32,
          deliveryRecipient32,
          ticker: tickerKey,
          minSharesWad: 1n,
          deadlineSec,
          maxFeeStroops: forwardFeeStroops,
          maxWrapperFeeStroops,
          minFinalityThreshold: 1000,
          approvalExpirationLedger: latestLedger + 60,
        });
      } else {
        const rawStroops = BigInt(Math.floor(leg.amount * 1e7));
        const usdcStroops = (rawStroops / 10n) * 10n;
        prepared = await cctpClient.prepareBuyStockCrossChainV2Tx({
          user: wallet.publicKey,
          amountStroops: usdcStroops,
          destinationDomain: CCTP_DOMAIN.base,
          routeMode: DESTINATION_NETWORKS.base.routeModeEnum,
          mintRecipient32,
          deliveryRecipient32,
          ticker: tickerKey,
          minSharesWad: 1n,
          deadlineSec,
          maxFeeStroops: forwardFeeStroops,
          maxWrapperFeeStroops,
          minFinalityThreshold: 1000,
          approvalExpirationLedger: latestLedger + 60,
        });
      }

      const signedXdr = await signStellarTransactionXdr(prepared.toXDR(), wallet);
      const tx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
      const server = new rpc.Server(rpcUrl);
      const sent = await server.sendTransaction(tx);
      if (sent.status === 'ERROR') {
        throw new Error(`Stellar submission rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
      }
      const polled = await server.pollTransaction(sent.hash, { attempts: 18 });
      if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
        throw new Error(`Stellar transaction finished with status: ${polled.status}`);
      }

      const explorerUrl = `${mainnet ? 'https://stellar.expert/explorer/public/tx/' : 'https://stellar.expert/explorer/testnet/tx/'}${sent.hash}`;

      // Kick off auto-settlement asynchronously if targeting Base Mainnet stock
      if (autoSettle) {
        void fetch('/api/cctp/settle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ txHash: sent.hash }),
        }).catch(() => {});
      }

      setCrossChainResults((prev) => ({
        ...prev,
        [leg.index]: {
          ok: true,
          txHash: sent.hash,
          explorerUrl,
          note: autoSettle
            ? `Confirmed! Circle CCTP V2 → Base ${leg.ticker} auto-delivery triggered.`
            : `Confirmed! Circle CCTP V2 burn sent to Base.`,
        },
      }));
    } catch (e) {
      setCrossChainResults((prev) => ({
        ...prev,
        [leg.index]: {
          ok: false,
          error: e instanceof Error ? e.message : 'Cross-chain leg failed.',
        },
      }));
    } finally {
      setCrossChainBusyIdx(null);
    }
  }

  async function planAgentBatch() {
    setBatchLoading(true);
    setBatchTxResult(null);
    try {
      const res = await fetch('/api/agent/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: agentPrompt,
          sourceStellarAddress: connectedStellar ?? undefined,
          network: isMainnetMode() ? 'mainnet' : 'testnet',
          policy: {
            maxPerTxUsdc: Number(maxPerTx || 25),
            dailyCapUsdc: Number(dailyCap || 100),
            allowedTickers,
          },
        }),
      });
      const data = (await res.json()) as AgentBatchResponse;
      setBatchPlan(data);
    } finally {
      setBatchLoading(false);
    }
  }

  async function signAndBroadcastAtomicStellarBatch() {
    setBatchTxResult(null);
    if (!wallet) {
      await connectFreighter();
      return;
    }
    setBatchSigning(true);
    try {
      let xdrToSign = batchPlan?.atomicStellarXdr ?? null;
      if (!xdrToSign) {
        const res = await fetch('/api/agent/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: agentPrompt,
            sourceStellarAddress: wallet.publicKey,
            network: isMainnetMode() ? 'mainnet' : 'testnet',
            policy: {
              maxPerTxUsdc: Number(maxPerTx || 25),
              dailyCapUsdc: Number(dailyCap || 100),
              allowedTickers,
            },
          }),
        });
        const fresh = (await res.json()) as AgentBatchResponse;
        setBatchPlan(fresh);
        xdrToSign = fresh.atomicStellarXdr;
      }
      if (!xdrToSign) {
        throw new Error(
          'Could not build atomic Stellar XDR. Make sure your connected Stellar wallet is funded on the active network.'
        );
      }
      const passphrase = getNetworkPassphrase();
      const signedXdr = await signStellarTransactionXdr(xdrToSign, wallet);
      const tx = TransactionBuilder.fromXDR(signedXdr, passphrase);
      const server = new rpc.Server(getRpcUrl());
      const sent = await server.sendTransaction(tx);
      if (sent.status === 'ERROR') {
        throw new Error(`Transaction rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
      }
      const polled = await server.pollTransaction(sent.hash, { attempts: 18 });
      const explorerBase = isMainnetMode()
        ? 'https://stellar.expert/explorer/public/tx/'
        : 'https://stellar.expert/explorer/testnet/tx/';
      setBatchTxResult({
        ok: polled.status === rpc.Api.GetTransactionStatus.SUCCESS,
        txHash: sent.hash,
        explorerUrl: `${explorerBase}${sent.hash}`,
        error:
          polled.status === rpc.Api.GetTransactionStatus.SUCCESS
            ? undefined
            : `Final status: ${polled.status}`,
      });
    } catch (e) {
      setBatchTxResult({
        ok: false,
        error: e instanceof Error ? e.message : 'Atomic batch submission failed.',
      });
    } finally {
      setBatchSigning(false);
    }
  }

  useEffect(() => {
    void planAgentBatch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedStellar]);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(scopeRef.current, {
          y: 16,
          opacity: 0,
          duration: 0.5,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        });
      });
    },
    { scope: scopeRef },
  );

  useGSAP(
    () => {
      if (!batchPlan || !resultsRef.current) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('[data-agent-reveal]', {
          y: 10,
          opacity: 0,
          duration: 0.36,
          stagger: 0.05,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        });
      });
    },
    { scope: resultsRef, dependencies: [batchPlan] },
  );

  function toggleAllowed(t: string) {
    setAllowedTickers((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t]
    );
  }

  return (
    <section ref={scopeRef} className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 shadow-[var(--shadow-lift)] space-y-4">
      <h2 className="font-display text-2xl font-semibold text-ink">
        Tell the Agent to Send to Multiple Accounts at Once
      </h2>

      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-3">
          <label className="block font-mono text-[11px] uppercase text-graphite">
            Natural-Language Agent Command
          </label>
          <textarea
            rows={3}
            value={agentPrompt}
            onChange={(e) => setAgentPrompt(e.target.value)}
            className="w-full rounded-xl border border-rule bg-paper p-3 font-mono text-xs text-ink outline-none focus:border-net"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={batchLoading}
              onClick={() => void planAgentBatch()}
              className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-xs font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
            >
              {batchLoading ? <Loader2 className="size-3.5 animate-spin" /> : <Bot className="size-3.5" />}
              <span>Parse &amp; Verify Against Agent Policy</span>
            </button>

            {batchPlan?.policyVerdict === 'APPROVED' && batchPlan.stellarAtomicOpCount > 0 && (
              <button
                type="button"
                disabled={batchSigning}
                onClick={() => void signAndBroadcastAtomicStellarBatch()}
                className="inline-flex items-center gap-2 rounded-xl bg-net px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {batchSigning ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                <span>
                  {batchPlan.atomicStellarXdr
                    ? `Sign & Send ${batchPlan.stellarAtomicOpCount} Stellar Accounts Atomically`
                    : `Connect Wallet to Build ${batchPlan.stellarAtomicOpCount}-Op Atomic Tx`}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-rule bg-paper p-4 space-y-3">
          <p className="font-mono text-[11px] uppercase text-graphite">Human-Enforced Policy Limits</p>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-mono text-[10px] uppercase text-graphite">Max / Batch ($)</label>
              <input
                type="number"
                value={maxPerTx}
                onChange={(e) => setMaxPerTx(e.target.value)}
                className="num mt-1 w-full rounded-lg border border-rule bg-paper-3 px-2.5 py-1.5 font-mono text-xs text-ink"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] uppercase text-graphite">24h Daily Cap ($)</label>
              <input
                type="number"
                value={dailyCap}
                onChange={(e) => setDailyCap(e.target.value)}
                className="num mt-1 w-full rounded-lg border border-rule bg-paper-3 px-2.5 py-1.5 font-mono text-xs text-ink"
              />
            </div>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase text-graphite mb-1.5">Allowed Assets / Tickers</p>
            <div className="flex flex-wrap gap-1.5">
              {['NVDA', 'AAPL', 'TSLA', 'MSFT', 'USDC', 'XLM'].map((t) => {
                const on = allowedTickers.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleAllowed(t)}
                    className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                      on
                        ? 'bg-net/15 text-net border border-net/40'
                        : 'bg-paper-3 border border-rule text-graphite'
                    }`}
                  >
                    {on ? `✓ ${t}` : t}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {batchPlan && (
        <div ref={resultsRef} className="space-y-3">
          <div
            data-agent-reveal
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
              batchPlan.policyVerdict === 'APPROVED'
                ? 'border-net/40 bg-net/10 text-ink'
                : 'border-gross/40 bg-gross/10 text-gross'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-semibold">
              {batchPlan.policyVerdict === 'APPROVED' ? (
                <ShieldCheck className="size-4 text-net" />
              ) : (
                <ShieldAlert className="size-4 text-gross" />
              )}
              Policy Verdict: {batchPlan.policyVerdict} ({batchPlan.legCount} accounts · Total $
              {batchPlan.totalUsdc?.toFixed(2)} USDC)
            </span>
            <span className="font-mono text-[11px]">
              Remaining 24h Cap: ${batchPlan.remainingDailyCapUsdc?.toFixed(2)}
            </span>
          </div>

          {batchPlan.violations?.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-gross space-y-0.5">
              {batchPlan.violations.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          )}

          {batchPlan.legs?.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-rule bg-paper">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-rule font-mono text-[10px] uppercase text-graphite">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Chain</th>
                    <th className="px-3 py-2">Recipient Account</th>
                    <th className="px-3 py-2">Asset / Stock</th>
                    <th className="px-3 py-2">USD Value</th>
                    <th className="px-3 py-2">Route</th>
                    <th className="px-3 py-2 text-right">Execute</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule font-mono">
                  {batchPlan.legs.map((l) => {
                    const legRes = crossChainResults[l.index];
                    return (
                      <tr key={`${l.index}-${l.recipient}`} data-agent-reveal>
                        <td className="px-3 py-2 text-graphite">{l.index}</td>
                        <td className="px-3 py-2 uppercase font-semibold text-net">{l.chain}</td>
                        <td className="px-3 py-2 text-ink">
                          {l.recipient.slice(0, 10)}…{l.recipient.slice(-6)}
                        </td>
                        <td className="px-3 py-2 text-ink">
                          {l.amount} {l.payAsset} → {l.ticker}
                        </td>
                        <td className="num px-3 py-2 text-ink">${l.usdcValue.toFixed(2)}</td>
                        <td className="px-3 py-2 text-graphite">{l.estimatedOutput}</td>
                        <td className="px-3 py-2 text-right">
                          {l.chain === 'base' && l.valid && batchPlan.policyVerdict === 'APPROVED' ? (
                            legRes?.txHash ? (
                              <a
                                href={legRes.explorerUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-net underline"
                              >
                                <CheckCircle2 className="size-3" /> Sent
                              </a>
                            ) : (
                              <button
                                type="button"
                                disabled={crossChainBusyIdx !== null}
                                onClick={() => void executeCrossChainBaseLeg(l)}
                                className="inline-flex items-center gap-1 rounded-lg bg-net px-2.5 py-1 text-[11px] font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                              >
                                {crossChainBusyIdx === l.index ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <Send className="size-3" />
                                )}
                                <span>{wallet ? '1-Sig Execute' : 'Connect'}</span>
                              </button>
                            )
                          ) : l.chain === 'stellar' ? (
                            <span className="text-[11px] text-graphite">In Atomic Tx</span>
                          ) : (
                            <span className="text-[11px] text-graphite">–</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {Object.entries(crossChainResults).map(([idxStr, r]) => (
            <div
              key={`cc-res-${idxStr}`}
              className={`rounded-xl border p-3 text-xs ${
                r.ok ? 'border-net/40 bg-net/10 text-ink' : 'border-gross/40 bg-gross/10 text-gross'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Leg #{idxStr}: {r.ok ? r.note : r.error}
                </span>
                {r.explorerUrl && (
                  <a
                    href={r.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-net underline"
                  >
                    StellarExpert <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
            </div>
          ))}

          {batchTxResult && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                batchTxResult.ok
                  ? 'border-net/40 bg-net/10 text-ink'
                  : 'border-gross/40 bg-gross/10 text-gross'
              }`}
            >
              {batchTxResult.ok ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>✓ Atomic multi-account Stellar transaction confirmed on-chain!</span>
                  {batchTxResult.explorerUrl && (
                    <a
                      href={batchTxResult.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-net underline"
                    >
                      View on StellarExpert <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
              ) : (
                <span>{batchTxResult.error}</span>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
