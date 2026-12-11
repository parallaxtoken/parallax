'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Fingerprint, Loader2, Power, RefreshCw, Sparkles, Wallet } from 'lucide-react';
import { useStellarWallet } from './StellarWalletProvider';
import { isMainnetMode } from '@/lib/stellarWallet';

export function WalletButton() {
  const {
    wallet,
    balances,
    busy,
    statusMsg,
    error,
    clearError,
    connectFreighter,
    connectInstantWallet,
    disconnect,
    refreshBalances,
  } = useStellarWallet();

  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  useEffect(() => {
    if (wallet) setMenuOpen(false);
  }, [wallet]);

  if (wallet) {
    return (
      <div className="flex items-center gap-1.5">
        <span
          title={wallet.publicKey}
          className="flex items-center gap-2 rounded-[12px] bg-white/10 px-3 py-1.5 font-mono text-xs text-[#F4EFE5]"
        >
          <span className="size-2 rounded-full bg-net" aria-hidden />
          <span>
            {wallet.publicKey.slice(0, 5)}…{wallet.publicKey.slice(-4)}
          </span>
          <span className="hidden text-[#F4EFE5]/70 sm:inline">
            · {balances.usdc.toFixed(0)} USDC
          </span>
        </span>
        <button
          type="button"
          onClick={() => void refreshBalances()}
          className="grid size-9 place-items-center rounded-[12px] bg-white/10 text-[#F4EFE5] transition hover:bg-white/20"
          aria-label="Refresh Stellar balances"
          title="Refresh balances"
        >
          <RefreshCw size={14} />
        </button>
        <button
          type="button"
          onClick={disconnect}
          className="grid size-9 place-items-center rounded-[12px] bg-white/10 text-[#F4EFE5] transition hover:bg-white/20"
          aria-label="Disconnect wallet"
          title="Disconnect"
        >
          <Power size={15} />
        </button>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          clearError();
          setMenuOpen((v) => !v);
        }}
        className="inline-flex items-center gap-2 rounded-[14px] bg-[#F4EFE5] px-4 py-2 text-sm font-medium text-[#16130E] transition hover:-translate-y-0.5"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Wallet className="size-4" />}
        <span className="max-[420px]:hidden">{busy ? 'Connecting…' : 'Connect Wallet'}</span>
        <span className="min-[421px]:hidden">{busy ? '…' : 'Connect'}</span>
      </button>

      {menuOpen && (
        <div className="absolute right-0 top-12 z-50 w-72 rounded-2xl border border-rule bg-paper-3 p-4 text-ink shadow-[0_24px_50px_-12px_rgba(0,0,0,0.45)] space-y-3">
          <div>
            <p className="text-sm font-semibold text-ink">Connect Stellar Wallet</p>
            <p className="text-xs text-graphite">Sign non-custodial stock buys from Stellar.</p>
          </div>

          <div className="space-y-2">
            {!isMainnetMode() && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void connectInstantWallet()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-net px-3 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                <span>{busy && statusMsg ? statusMsg : 'Instant Testnet Wallet (1-Click)'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void connectFreighter()}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rule bg-paper px-3 py-2.5 text-xs font-semibold text-ink transition hover:border-net disabled:opacity-50"
            >
              <Wallet className="size-3.5" />
              <span>Connect Varial / Freighter</span>
            </button>

            <Link
              href="/app/orbit"
              onClick={() => setMenuOpen(false)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-net/30 bg-net/10 px-3 py-2 text-xs font-semibold text-net transition hover:bg-net/15"
            >
              <Fingerprint className="size-3.5" />
              <span>Passkey / Protocol 30 Lab (Testnet)</span>
            </Link>

            <p className="text-[11px] leading-snug text-graphite">
              Supports Varial (formerly Freighter) on Stellar Mainnet, plus seedless Passkey sponsored Testnet preview.
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-gross/30 bg-gross/10 p-2.5 text-[11px] text-gross space-y-1.5">
              <p>{error}</p>
              {error.toLowerCase().includes('freighter') && (
                <a
                  href="https://www.freighter.app/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  Install Freighter <ExternalLink className="size-3" />
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
