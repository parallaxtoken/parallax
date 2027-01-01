'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { useAccount, useConfig, useDisconnect, useReadContract } from 'wagmi';
import { getWalletClient, sendTransaction, switchChain, waitForTransactionReceipt } from 'wagmi/actions';
import { base, bsc } from 'wagmi/chains';
import { erc20Abi, formatUnits, numberToHex, type Address, type Hex } from 'viem';
import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, Loader2, Wallet } from 'lucide-react';
import { StrKey, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import type { OrderVenue } from '@parallax/registry';
import type { VenueListing } from '@/lib/server/venueListings';
import { sendEip5792AtomicBatch } from '@/lib/eip5792';
import { connectSolanaWalletAddress, signAndSendSolana } from '@/lib/solanaSwap';
import { signStellarTransactionXdr, swapMainnetUsdcToXlmViaSdex } from '@/lib/stellarWallet';
import { robinhoodChain } from '@/lib/wagmi';
import { useStellarWallet } from './StellarWalletProvider';
import { ChainLogo } from './NetworkSelect';
import { VenueSelect } from './VenueSelect';

const EVM_CHAIN = { base, robinhood: robinhoodChain, bsc } as const;
const PENDING_KEY = 'parallax_pending_sale_v1';

/** ERC-8056: a Robinhood balance in shares rather than raw tokens. */
const balanceOfUiAbi = [
  { type: 'function', name: 'balanceOfUI', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
] as const;

interface SellQuote {
  venue: OrderVenue;
  ticker: string;
  key: string;
  amountRaw: string;
  /** Circle's fee on Base. Elsewhere the quote is already after fees. */
  feeUsd: number | null;
  netUsdc: number | null;
  netXlm: number | null;
}

/** A sale that has been signed but not yet paid out, kept so a reload never loses it. */
interface PendingSale {
  ticker: string;
  venue: OrderVenue;
  receive: 'USDC' | 'XLM';
  /** The sale on Robinhood, Binance or Solana. */
  sellTx: string | null;
  /** One-time address the sale pays into. It identifies the payout. */
  deposit?: string;
  /** The Circle transfer from Base to Stellar. */
  burnTx: string | null;
}

interface Call {
  kind: string;
  to: Address;
  data: Hex;
  value?: string;
}

const explorerTx = (venue: OrderVenue, hash: string) =>
  venue === 'solana'
    ? `https://solscan.io/tx/${hash}`
    : `${EVM_CHAIN[venue].blockExplorers!.default.url.replace(/\/$/, '')}/tx/${hash}`;

const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const tidy = (n: number) => (n > 0 && n < 0.01 ? n.toFixed(6) : n.toFixed(4));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!json.ok) throw new Error(json.error || 'Something went wrong. Nothing was sent.');
  return json;
}

function loadPending(): PendingSale | null {
  try {
    return JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? 'null') as PendingSale | null;
  } catch {
    return null;
  }
}

/**
 * Sells a stock on its own network and pays USDC or XLM to a Stellar wallet.
 * One confirmation on every network: the same transaction sells the stock and sends the money to Stellar.
 * Parallax never holds it.
 */
export function ReverseStockSellClient({
  ticker,
  venues,
  venue,
  onVenueChange,
}: {
  ticker: string;
  venues: VenueListing[];
  venue: VenueListing;
  onVenueChange: (id: OrderVenue) => void;
}) {
  const { wallet: headerStellarWallet, connectFreighter } = useStellarWallet();
  const { openConnectModal } = useConnectModal();
  const { address: evmAddress } = useAccount();
  const { disconnect: disconnectEvm } = useDisconnect();
  const config = useConfig();

  const [solanaAddress, setSolanaAddress] = useState<string | null>(null);
  const [solanaBalanceRaw, setSolanaBalanceRaw] = useState<bigint | null>(null);
  const [recipientInput, setRecipientInput] = useState<string | null>(null);
  const [receiveAsset, setReceiveAsset] = useState<'USDC' | 'XLM'>('USDC');
  const [shares, setShares] = useState('');
  const [exactRaw, setExactRaw] = useState<bigint | null>(null);
  const [minInput, setMinInput] = useState<string | null>(null);

  const [quote, setQuote] = useState<SellQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPendingState] = useState<PendingSale | null>(null);
  const [delivered, setDelivered] = useState<{ tx: string | null; usdc: number | null; asset: 'USDC' | 'XLM' } | null>(null);
  const [needsManualClaim, setNeedsManualClaim] = useState(false);
  /** A sale that ended without a payout, kept so its receipt stays one tap away. */
  const [stoppedSale, setStoppedSale] = useState<{ venue: OrderVenue; tx: string } | null>(null);

  const setPending = useCallback((p: PendingSale | null) => {
    setPendingState(p);
    try {
      if (p) window.localStorage.setItem(PENDING_KEY, JSON.stringify(p));
      else window.localStorage.removeItem(PENDING_KEY);
    } catch {
      /* private browsing: the sale still runs, it just cannot be resumed after a reload */
    }
  }, []);

  useEffect(() => setPendingState(loadPending()), []);

  const isSolana = venue.id === 'solana';
  const activeSourceAddress = isSolana ? solanaAddress : (evmAddress ?? null);

  // Balances
  const chainId = venue.id === 'solana' ? undefined : EVM_CHAIN[venue.id].id;
  const balanceQuery = { enabled: Boolean(evmAddress) && !isSolana };
  const { data: evmBalanceRaw, refetch: refetchBalance } = useReadContract({
    address: venue.address as Address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: evmAddress ? [evmAddress] : undefined,
    chainId,
    query: balanceQuery,
  });
  const { data: uiBalanceRaw } = useReadContract({
    address: venue.address as Address,
    abi: balanceOfUiAbi,
    functionName: 'balanceOfUI',
    args: evmAddress ? [evmAddress] : undefined,
    chainId,
    query: { enabled: balanceQuery.enabled && venue.id === 'robinhood' },
  });
  const balanceRaw = isSolana ? solanaBalanceRaw : (evmBalanceRaw ?? null);
  const balanceShares =
    balanceRaw === null ? null : Number(formatUnits(venue.id === 'robinhood' && uiBalanceRaw ? uiBalanceRaw : balanceRaw, venue.decimals));

  const recipient = (recipientInput ?? headerStellarWallet?.publicKey ?? '').trim();
  const recipientValid =
    StrKey.isValidEd25519PublicKey(recipient) || (venue.id === 'base' && StrKey.isValidMed25519PublicKey(recipient));

  function resetAmount() {
    setShares('');
    setExactRaw(null);
    setMinInput(null);
    setError(null);
  }

  function sellPortion(divisor: 1n | 2n) {
    if (!balanceRaw || balanceShares === null) return;
    setMinInput(null);
    setExactRaw(balanceRaw / divisor);
    setShares(String(Number((balanceShares / Number(divisor)).toFixed(8))));
  }

  // Live quote for exactly what is on screen.
  const validShares = Number(shares);
  // Away from Base the route depends on the currency and the wallet it pays.
  const direct = venue.id !== 'base';
  const payoutKey = direct ? `${receiveAsset}:${recipientValid ? recipient : ''}` : '';
  const quoteKey = `${venue.id}:${ticker}:${exactRaw ?? shares}:${payoutKey}`;
  const activeQuote = quote?.key === quoteKey ? quote : null;
  useEffect(() => {
    setQuoteError(null);
    if (!activeSourceAddress) return;
    // A connected Solana wallet with nothing typed yet still asks once, to learn its balance.
    if (!(validShares > 0) && !isSolana) return;
    let cancelled = false;
    setQuoteLoading(true);
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ venue: venue.id, ticker, from: activeSourceAddress });
        if (exactRaw) qs.set('amountRaw', exactRaw.toString());
        else qs.set('shares', String(validShares > 0 ? validShares : 1));
        if (direct) {
          qs.set('receive', receiveAsset);
          if (recipientValid) qs.set('to', recipient);
        }
        const res = await fetch(`/api/cctp/sell?${qs}`, { cache: 'no-store' });
        const json = (await res.json()) as SellQuote & { ok: boolean; error?: string; balanceRaw?: string | null };
        if (cancelled) return;
        if (isSolana && json.balanceRaw) setSolanaBalanceRaw(BigInt(json.balanceRaw));
        if (!(validShares > 0)) return;
        if (json.ok) setQuote({ ...json, key: quoteKey });
        else setQuoteError(json.error ?? 'No live price right now.');
      } catch {
        if (!cancelled) setQuoteError('No live price right now.');
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setQuoteLoading(false);
    };
  }, [quoteKey, activeSourceAddress, direct, exactRaw, isSolana, receiveAsset, recipient, recipientValid, ticker, validShares, venue.id]);

  const estimated = activeQuote ? (receiveAsset === 'USDC' ? activeQuote.netUsdc : activeQuote.netXlm) : null;
  const digits = receiveAsset === 'USDC' ? 4 : 2;
  const minReceive = minInput ?? (estimated === null ? '' : (estimated * 0.97).toFixed(digits));
  const exceedsBalance = activeQuote !== null && balanceRaw !== null && BigInt(activeQuote.amountRaw) > balanceRaw;

  async function connectSource() {
    setError(null);
    if (!isSolana) {
      openConnectModal?.();
      return;
    }
    try {
      setSolanaAddress(await connectSolanaWalletAddress());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect the Solana wallet.');
    }
  }

  /** Signs the calls on one network, as a single confirmation when the wallet supports it. */
  async function sendCalls(chain: (typeof EVM_CHAIN)[keyof typeof EVM_CHAIN], from: Address, calls: Call[]): Promise<Hex> {
    await switchChain(config, { chainId: chain.id });
    if (calls.length > 1) {
      const batch = await sendEip5792AtomicBatch({
        walletClient: await getWalletClient(config, { chainId: chain.id, account: from }),
        from,
        chainIdHex: numberToHex(chain.id),
        calls,
        onSubmitted: () => setStatus(`Waiting for ${chain.name}…`),
        revertLabel: `${chain.name} transaction`,
      });
      if (batch.pendingHashless) {
        throw new Error('Your wallet sent this but has not returned a receipt. Check your wallet activity before trying again.');
      }
      if (batch.batched && batch.txHash) return batch.txHash as Hex;
    }
    let hash: Hex = '0x';
    for (const call of calls) {
      setStatus(call.kind === 'approve_stock' ? 'Approve in your wallet…' : 'Confirm in your wallet…');
      hash = await sendTransaction(config, { account: from, chainId: chain.id, to: call.to, data: call.data, value: BigInt(call.value ?? 0) });
      setStatus(`Waiting for ${chain.name}…`);
      const receipt = await waitForTransactionReceipt(config, { chainId: chain.id, hash });
      if (receipt.status !== 'success') throw new Error(`${chain.name} rejected the transaction ${short(hash)}.`);
    }
    return hash;
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      const msg = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : 'The sale was not completed.';
      setError(msg.length > 220 ? `${msg.slice(0, 220)}…` : msg);
      setStatus(null);
    } finally {
      setBusy(false);
      void refetchBalance();
    }
  }

  const sell = () =>
    run(async () => {
      if (!activeQuote || !activeSourceAddress) return;
      setDelivered(null);
      setStoppedSale(null);
      setNeedsManualClaim(false);
      const minValue = Number(minReceive);
      const sale: PendingSale = { ticker, venue: venue.id, receive: receiveAsset, sellTx: null, burnTx: null };
      setStatus('Preparing the sale…');

      if (venue.id === 'base') {
        if (!evmAddress) return;
        // The router's floor is in USDC, so a floor written in XLM is converted first.
        const perUnit = receiveAsset === 'USDC' ? 1 : activeQuote.netXlm && activeQuote.netUsdc ? activeQuote.netUsdc / activeQuote.netXlm : 0;
        const minUsdcOut = minValue > 0 && perUnit > 0 ? minValue * perUnit : undefined;
        const built = await postJson<{ transactions: Call[] }>('/api/cctp/reverse-build', {
          ticker,
          stockAmountRaw: activeQuote.amountRaw,
          minUsdcOut,
          senderEvmAddress: evmAddress,
          stellarRecipient: recipient,
          receiveAsset,
        });
        setPending({ ...sale, burnTx: await sendCalls(base, evmAddress, built.transactions) });
        return;
      }

      const built = await postJson<{ calls: Call[]; solanaTransaction: string | null; depositAddress: string }>('/api/cctp/sell', {
        ticker,
        venue: venue.id,
        amountRaw: activeQuote.amountRaw,
        from: activeSourceAddress,
        to: recipient,
        receive: receiveAsset,
        minOut: minValue > 0 ? minValue : undefined,
      });
      if (venue.id === 'solana') {
        setStatus('Confirm in your Solana wallet…');
        setPending({ ...sale, deposit: built.depositAddress, sellTx: await signAndSendSolana(built.solanaTransaction!) });
      } else if (evmAddress) {
        setPending({ ...sale, deposit: built.depositAddress, sellTx: await sendCalls(EVM_CHAIN[venue.id], evmAddress, built.calls) });
      }
    });

  // A sale on Robinhood, Binance or Solana pays out by itself. This only watches it arrive, also after a reload.
  const sellTx = pending?.sellTx ?? null;
  const sellVenue = pending?.venue ?? null;
  const deposit = pending?.deposit ?? null;
  useEffect(() => {
    if (!sellTx || !sellVenue || !deposit) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    setStatus('Sold. Your money is on its way to your Stellar wallet…');
    const poll = async () => {
      attempts += 1;
      const res = await fetch(`/api/cctp/sell/status?deposit=${deposit}&txHash=${sellTx}`, { cache: 'no-store' }).catch(() => null);
      const s = (await res?.json().catch(() => null)) as {
        state?: string;
        asset?: 'USDC' | 'XLM';
        amount?: number;
        txHash?: string | null;
        message?: string;
      } | null;
      if (cancelled) return;
      if (s?.state === 'done' && s.asset) {
        setDelivered({ tx: s.txHash ?? null, usdc: s.asset === 'USDC' ? (s.amount ?? null) : null, asset: s.asset });
        setStatus(null);
        setPending(null);
        return;
      }
      if (s?.state === 'failed') {
        setError(s.message ?? 'The sale did not complete.');
        setStatus(null);
        setStoppedSale({ venue: sellVenue, tx: sellTx });
        setPending(null);
        return;
      }
      if (attempts === 60) setStatus('This is taking longer than usual. It will finish by itself, and you can close this page.');
      timer = setTimeout(() => void poll(), attempts < 60 ? 6_000 : 30_000);
    };
    timer = setTimeout(() => void poll(), 6_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [deposit, sellTx, sellVenue, setPending]);

  // Once the USDC has left Base, our relayer delivers it on Stellar without another signature.
  const burnTx = pending?.burnTx ?? null;
  const saleReceive = pending?.receive ?? 'USDC';
  useEffect(() => {
    if (!burnTx || needsManualClaim) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    setStatus(`Delivering ${saleReceive} to your Stellar wallet…`);

    const giveUp = (message: string) => {
      setNeedsManualClaim(true);
      setStatus(message);
    };
    const poll = async () => {
      attempts += 1;
      let code = 0;
      let d: {
        ok?: boolean;
        relayed?: boolean;
        autoXlmDelivered?: boolean;
        alreadyMinted?: boolean;
        txHash?: string;
        amountUsdc?: number;
        error?: string;
      } | null = null;
      try {
        const res = await fetch('/api/cctp/stellar-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ txHash: burnTx, sourceDomain: 6, autoRelay: true }),
        });
        code = res.status;
        d = await res.json();
      } catch {
        /* offline or a gateway timeout: try again below */
      }
      if (cancelled) return;
      if ((d?.ok && d.relayed && d.txHash) || d?.alreadyMinted) {
        setDelivered({ tx: d.txHash ?? null, usdc: d.amountUsdc ?? null, asset: d.autoXlmDelivered ? 'XLM' : 'USDC' });
        setStatus(null);
        setPending(null);
        return;
      }
      if (d === null || code === 202 || code === 429 || code >= 500) {
        if (attempts < 40) timer = setTimeout(() => void poll(), 5_000);
        else giveUp('This is taking longer than usual. Your money is safe; finish it below.');
        return;
      }
      giveUp(d.error ?? 'Finish the delivery below.');
    };
    timer = setTimeout(() => void poll(), 5_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [burnTx, needsManualClaim, saleReceive, setPending]);

  async function claimWithFreighter() {
    if (!burnTx) return;
    if (!headerStellarWallet) {
      await connectFreighter();
      return;
    }
    await run(async () => {
      const server = new rpc.Server('https://mainnet.sorobanrpc.com');
      const passphrase = 'Public Global Stellar Network ; September 2015';
      const claim = (includeTrustline: boolean) =>
        postJson<{ step?: string; xdr: string; amountUsdc?: number }>('/api/cctp/stellar-claim', {
          txHash: burnTx,
          sourceDomain: 6,
          callerStellarAddress: headerStellarWallet.publicKey,
          includeTrustline,
        });
      const submit = async (xdr: string) => {
        setStatus('Confirm in Freighter…');
        const signed = await signStellarTransactionXdr(xdr, headerStellarWallet);
        const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signed, passphrase));
        if (sent.status === 'ERROR') throw new Error('Stellar rejected the transaction.');
        const polled = await server.pollTransaction(sent.hash, { attempts: 20 });
        if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Stellar returned ${polled.status}.`);
        return sent.hash;
      };
      let step = await claim(true);
      if (step.step === 'TRUSTLINE_FIRST') {
        await submit(step.xdr);
        step = await claim(false);
      }
      const tx = await submit(step.xdr);
      setDelivered({ tx, usdc: step.amountUsdc ?? null, asset: 'USDC' });
      setNeedsManualClaim(false);
      setStatus(null);
      setPending(null);
    });
  }

  const convertToXlm = () =>
    run(async () => {
      if (!headerStellarWallet) {
        await connectFreighter();
        return;
      }
      if (!delivered?.usdc) return;
      setStatus('Confirm in Freighter…');
      const res = await swapMainnetUsdcToXlmViaSdex(headerStellarWallet, Number((delivered.usdc * 0.999).toFixed(6)));
      setDelivered({ tx: res.hash, usdc: null, asset: 'XLM' });
      setStatus(null);
    });

  const field = 'w-full rounded-xl border border-rule bg-paper px-3 py-2.5 font-mono text-sm text-ink outline-none focus:border-net';
  const label = 'mb-1.5 block text-xs font-semibold text-graphite';
  const primary =
    'flex w-full items-center justify-center gap-2 rounded-xl bg-net px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50';

  return (
    <div className="mt-4 space-y-4">
      <VenueSelect
        venues={venues}
        value={venue.id}
        onChange={(id) => {
          resetAmount();
          onVenueChange(id);
        }}
      />

      {!activeSourceAddress && (
        <button type="button" className={primary} onClick={() => void connectSource()}>
          <Wallet className="size-4" />
          <span>Connect wallet</span>
        </button>
      )}

      {activeSourceAddress && (
        <>
          <div className="flex items-center gap-2 rounded-xl border border-rule bg-paper px-3 py-2 text-xs">
            <ChainLogo id={venue.id} className="size-4 shrink-0" />
            <span className="truncate font-mono text-ink">{short(activeSourceAddress)}</span>
            <button
              type="button"
              onClick={() => (isSolana ? setSolanaAddress(null) : disconnectEvm())}
              className="ml-auto text-graphite hover:text-gross"
            >
              Disconnect
            </button>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <label htmlFor="sell-amount" className="font-semibold text-graphite">
                Shares to sell
              </label>
              {balanceShares !== null && (
                <span className="flex items-center gap-1.5 font-mono text-graphite">
                  You have {tidy(balanceShares)}
                  {balanceShares > 0 && (
                    <>
                      <button type="button" onClick={() => sellPortion(2n)} className="rounded bg-paper-2 px-1.5 hover:text-ink">
                        50%
                      </button>
                      <button type="button" onClick={() => sellPortion(1n)} className="rounded bg-net/15 px-1.5 font-semibold text-net">
                        Max
                      </button>
                    </>
                  )}
                </span>
              )}
            </div>
            <input
              id="sell-amount"
              type="number"
              min="0"
              step="any"
              placeholder="0.00"
              value={shares}
              onChange={(e) => {
                setExactRaw(null);
                setMinInput(null);
                setShares(e.target.value);
              }}
              className={`num ${field}`}
            />
            {exceedsBalance && <p className="mt-1 text-xs text-gross">That is more than this wallet holds.</p>}
          </div>

          <div>
            <span className={label}>Receive on Stellar</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(['USDC', 'XLM'] as const).map((asset) => (
                <button
                  key={asset}
                  type="button"
                  aria-pressed={receiveAsset === asset}
                  onClick={() => {
                    setMinInput(null);
                    setReceiveAsset(asset);
                  }}
                  className={`rounded-xl border py-2 text-sm font-semibold transition ${
                    receiveAsset === asset ? 'border-net bg-net/15 text-net' : 'border-rule bg-paper text-ink hover:border-net/50'
                  }`}
                >
                  {asset}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="sell-recipient" className={label}>
              Stellar wallet
            </label>
            <input
              id="sell-recipient"
              type="text"
              value={recipientInput ?? headerStellarWallet?.publicKey ?? ''}
              onChange={(e) => setRecipientInput(e.target.value)}
              placeholder="G…"
              className={field}
            />
            {recipient && !recipientValid && <p className="mt-1 text-xs text-gross">That is not a Stellar address. It should start with G.</p>}
            {!recipient && (
              <button type="button" onClick={() => void connectFreighter()} className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-net hover:underline">
                <Wallet className="size-3.5" /> Use my Freighter wallet
              </button>
            )}
          </div>

          <div>
            <label htmlFor="sell-min" className={label}>
              Least you will accept ({receiveAsset})
            </label>
            <input id="sell-min" type="number" min="0" step="any" value={minReceive} onChange={(e) => setMinInput(e.target.value)} className={`num ${field}`} />
          </div>

          <dl className="space-y-1.5 rounded-xl border border-rule bg-paper p-3 text-xs">
            {venue.id === 'base' && (
              <div className="flex justify-between">
                <dt className="text-graphite">Circle fee</dt>
                <dd className="num font-mono text-ink">{activeQuote?.feeUsd ? `$${activeQuote.feeUsd.toFixed(2)}` : '–'}</dd>
              </div>
            )}
            <div className="flex justify-between font-semibold text-net">
              <dt className="inline-flex items-center gap-1.5">
                You receive about
                {quoteLoading && <Loader2 className="size-3 animate-spin text-graphite" />}
              </dt>
              <dd className="num font-mono">{estimated === null ? '–' : `${estimated.toFixed(digits)} ${receiveAsset}`}</dd>
            </div>
          </dl>

          {quoteError && !quoteLoading && (
            <p role="status" className="rounded-xl border border-rule bg-paper p-3 text-xs text-ink">
              {quoteError}
            </p>
          )}

            <button
              type="button"
              disabled={busy || pending !== null || !activeQuote || estimated === null || validShares <= 0 || exceedsBalance || !recipientValid}
              onClick={() => void sell()}
              className={primary}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              <span>{busy ? 'Selling…' : `Sell ${ticker}`}</span>
              {!busy && <ArrowRight className="size-4" />}
            </button>
        </>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-gross/30 bg-gross/10 p-3 text-xs text-gross">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            {error}
            {stoppedSale && (
              <a href={explorerTx(stoppedSale.venue, stoppedSale.tx)} target="_blank" rel="noreferrer" className="mt-1 flex items-center gap-1 underline">
                Sale receipt <ExternalLink className="size-3" />
              </a>
            )}
          </span>
        </div>
      )}

      {(status || pending) && (
        <div role="status" className="space-y-2 rounded-xl border border-net/40 bg-net/10 p-3 text-xs text-ink">
          {status && (
            <p className="flex items-center gap-1.5 font-medium">
              {!needsManualClaim && <Loader2 className="size-3.5 shrink-0 animate-spin text-net" />}
              {status}
            </p>
          )}
          {pending && (
            <p className="flex flex-wrap gap-3">
              {pending.sellTx && (
                <a href={explorerTx(pending.venue, pending.sellTx)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-net underline">
                  Sale receipt <ExternalLink className="size-3" />
                </a>
              )}
              {burnTx && (
                <a href={explorerTx('base', burnTx)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-net underline">
                  Transfer receipt <ExternalLink className="size-3" />
                </a>
              )}
            </p>
          )}
          {needsManualClaim && burnTx && (
            <>
              <button type="button" disabled={busy} onClick={() => void claimWithFreighter()} className={primary}>
                {headerStellarWallet ? 'Finish in Freighter' : 'Connect Freighter to finish'}
              </button>
              <Link href={`/app/claim?baseTx=${encodeURIComponent(burnTx)}`} className="block text-center text-net underline">
                Open claim recovery
              </Link>
            </>
          )}
        </div>
      )}

      {delivered && (
        <div role="status" className="space-y-2 rounded-xl border border-net/40 bg-net/10 p-3 text-xs text-ink">
          <p className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="size-3.5 shrink-0 text-net" />
            {delivered.asset} delivered to your Stellar wallet.
          </p>
          {delivered.tx && (
            <a href={`https://stellar.expert/explorer/public/tx/${delivered.tx}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-net underline">
              Stellar receipt <ExternalLink className="size-3" />
            </a>
          )}
          {receiveAsset === 'XLM' && delivered.asset === 'USDC' && delivered.usdc && (
            <button type="button" disabled={busy} onClick={() => void convertToXlm()} className={primary}>
              Convert to XLM
            </button>
          )}
        </div>
      )}
    </div>
  );
}
