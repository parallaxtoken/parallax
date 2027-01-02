'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  type ActiveStellarWallet,
  type StellarAssetHolding,
  connectFreighterWallet,
  fetchStellarWalletBalances,
} from '@/lib/stellarWallet';
import type { StellarNetworkMode } from '@/lib/stellarNetwork';

export interface StellarBalances {
  xlm: number;
  usdc: number;
  hasUsdcTrustline: boolean;
  allAssets: StellarAssetHolding[];
  /** What can be paid with now, in stroops: less reserves, open offers and fees. */
  spendable: { XLM: bigint; USDC: bigint };
}

interface StellarWalletContextValue {
  wallet: ActiveStellarWallet | null;
  balances: StellarBalances;
  busy: boolean;
  statusMsg: string | null;
  error: string | null;
  clearError: () => void;
  connectFreighter: () => Promise<void>;
  disconnect: () => void;
  refreshBalances: (pub?: string, networkMode?: StellarNetworkMode) => Promise<void>;
}

const EMPTY_BALANCES: StellarBalances = {
  xlm: 0,
  usdc: 0,
  hasUsdcTrustline: false,
  allAssets: [],
  spendable: { XLM: 0n, USDC: 0n },
};
const FREIGHTER_SESSION_KEY = 'parallax_freighter_pub_v1';

function toStellarBalances(b: {
  xlm: number;
  usdc: number;
  hasUsdcTrustline: boolean;
  allAssets: StellarAssetHolding[];
  spendable: { XLM: bigint; USDC: bigint };
}): StellarBalances {
  return {
    xlm: b.xlm,
    usdc: b.usdc,
    hasUsdcTrustline: b.hasUsdcTrustline,
    allAssets: b.allAssets,
    spendable: b.spendable,
  };
}

const StellarWalletContext = createContext<StellarWalletContextValue | null>(null);

export function StellarWalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<ActiveStellarWallet | null>(null);
  const [balances, setBalances] = useState<StellarBalances>(EMPTY_BALANCES);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshBalances = useCallback(
    async (pub?: string, networkMode?: StellarNetworkMode) => {
      const target = pub ?? wallet?.publicKey;
      if (!target) return;
      const b = await fetchStellarWalletBalances(target, networkMode);
      setBalances(toStellarBalances(b));
    },
    [wallet?.publicKey]
  );

  useEffect(() => {
    try {
      const savedFreighter = window.localStorage.getItem(FREIGHTER_SESSION_KEY);
      if (savedFreighter && /^G[A-Z2-7]{55}$/.test(savedFreighter)) {
        const w: ActiveStellarWallet = { publicKey: savedFreighter, mode: 'freighter' };
        setWallet(w);
        void fetchStellarWalletBalances(savedFreighter).then((b) =>
          setBalances(toStellarBalances(b))
        );
      }
    } catch {
      /* ignore */
    }
  }, []);

  const connectFreighter = useCallback(async () => {
    setError(null);
    setBusy(true);
    setStatusMsg('Connecting Freighter…');
    try {
      const w = await connectFreighterWallet();
      setWallet(w);
      try {
        window.localStorage.setItem(FREIGHTER_SESSION_KEY, w.publicKey);
      } catch {
        /* ignore */
      }
      await fetchStellarWalletBalances(w.publicKey).then((b) =>
        setBalances(toStellarBalances(b))
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Freighter connection failed.');
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  }, []);

  const disconnect = useCallback(() => {
    try {
      window.localStorage.removeItem(FREIGHTER_SESSION_KEY);
    } catch {
      /* ignore */
    }
    setWallet(null);
    setBalances(EMPTY_BALANCES);
    setError(null);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return (
    <StellarWalletContext.Provider
      value={{
        wallet,
        balances,
        busy,
        statusMsg,
        error,
        clearError,
        connectFreighter,
        disconnect,
        refreshBalances,
      }}
    >
      {children}
    </StellarWalletContext.Provider>
  );
}

export function useStellarWallet(): StellarWalletContextValue {
  const ctx = useContext(StellarWalletContext);
  if (!ctx) {
    throw new Error('useStellarWallet must be used inside StellarWalletProvider');
  }
  return ctx;
}
