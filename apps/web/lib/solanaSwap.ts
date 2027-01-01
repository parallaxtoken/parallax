'use client';

import type { FlagshipStockTicker } from '@parallax/registry';

interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58(): string };
  connect: () => Promise<{ publicKey?: { toBase58(): string } } | void>;
  request: (args: { method: string; params?: Record<string, unknown> }) => Promise<{ signature?: string }>;
}

declare global {
  interface Window {
    phantom?: { solana?: InjectedSolanaProvider };
    solflare?: InjectedSolanaProvider;
    solana?: InjectedSolanaProvider;
  }
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function bytesToBase58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;

  const digits: number[] = [0];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i]!;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j]! << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }

  let out = '1'.repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--) {
    out += BASE58_ALPHABET[digits[i]!];
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = window.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function getInjectedSolanaProvider(): InjectedSolanaProvider | null {
  if (typeof window === 'undefined') return null;
  if (window.phantom?.solana) return window.phantom.solana;
  if (window.solflare) return window.solflare;
  if (window.solana) return window.solana;
  return null;
}

export async function connectSolanaWalletAddress(): Promise<string> {
  const provider = getInjectedSolanaProvider();
  if (!provider) {
    throw new Error('No Solana wallet detected. Install Phantom or Solflare, or paste your Solana address.');
  }
  const res = await provider.connect();
  const pub = (res && 'publicKey' in res && res.publicKey?.toBase58()) || provider.publicKey?.toBase58();
  if (!pub) throw new Error('Solana wallet did not return a public key.');
  return pub;
}

/** Has the connected Phantom or Solflare wallet sign and send a base64 transaction. */
export async function signAndSendSolana(transactionBase64: string): Promise<string> {
  const provider = getInjectedSolanaProvider();
  if (!provider) throw new Error('No Solana wallet detected. Install Phantom or Solflare.');
  const sent = await provider.request({
    method: 'signAndSendTransaction',
    params: { message: bytesToBase58(base64ToBytes(transactionBase64)) },
  });
  if (!sent?.signature) throw new Error('The Solana wallet did not return a transaction signature.');
  return sent.signature;
}

export interface SolanaSwapResult {
  signature: string;
  solscanUrl: string;
  outputSymbol: string;
  expectedOutTokens: number;
}

/**
 * Executes a 1-click non-custodial Jupiter swap (USDC -> stock) signed directly
 * by the user's Phantom or Solflare wallet via standard `signAndSendTransaction` RPC.
 */
export async function executeSolanaJupiterSwap(params: {
  ticker: FlagshipStockTicker;
  usdcAmount: number;
  slippageBps?: number;
}): Promise<SolanaSwapResult> {
  const provider = getInjectedSolanaProvider();
  if (!provider) {
    throw new Error('NO_WALLET');
  }

  const userPublicKey = await connectSolanaWalletAddress();

  const res = await fetch('/api/solana/jupiter-swap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticker: params.ticker,
      usdcAmount: params.usdcAmount,
      userPublicKey,
      slippageBps: params.slippageBps ?? 100,
    }),
  });

  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    outputSymbol?: string;
    expectedOutTokens?: number;
    swapTransactionBase64?: string;
  };

  if (!res.ok || !data.ok || !data.swapTransactionBase64) {
    throw new Error(data.error || 'Could not build Jupiter swap transaction.');
  }

  const signature = await signAndSendSolana(data.swapTransactionBase64);
  return {
    signature,
    solscanUrl: `https://solscan.io/tx/${signature}`,
    outputSymbol: data.outputSymbol || params.ticker,
    expectedOutTokens: Number(data.expectedOutTokens ?? 0),
  };
}
