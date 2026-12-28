'use client';

import {
  Account,
  Asset,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
} from '@stellar/stellar-sdk';
import { STELLAR_TESTNET } from '@parallax/registry';

export type StellarSignerMode = 'freighter' | 'instant-testnet';

export interface ActiveStellarWallet {
  publicKey: string;
  mode: StellarSignerMode;
}

const STORAGE_KEY = 'parallax_instant_testnet_secret_v1';
const TESTNET_ISSUER = 'GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK';
const MAINNET_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

export function isMainnetMode(): boolean {
  return process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet';
}

export function getRpcUrl(): string {
  if (process.env.NEXT_PUBLIC_STELLAR_RPC_URL) return process.env.NEXT_PUBLIC_STELLAR_RPC_URL;
  return isMainnetMode() ? 'https://mainnet.sorobanrpc.com' : STELLAR_TESTNET.rpcUrl;
}

export function getHorizonUrl(): string {
  return isMainnetMode() ? 'https://horizon.stellar.org' : STELLAR_TESTNET.horizonUrl;
}

export function getNetworkPassphrase(): string {
  if (process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE) {
    return process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE;
  }
  return isMainnetMode()
    ? 'Public Global Stellar Network ; September 2015'
    : STELLAR_TESTNET.networkPassphrase;
}

/** Reads an already-created Instant Testnet Wallet from localStorage (never active on Mainnet). */
export function loadInstantTestnetWallet(): ActiveStellarWallet | null {
  if (typeof window === 'undefined' || isMainnetMode()) return null;
  try {
    const secret = window.localStorage.getItem(STORAGE_KEY);
    if (!secret) return null;
    const kp = Keypair.fromSecret(secret);
    return { publicKey: kp.publicKey(), mode: 'instant-testnet' };
  } catch {
    return null;
  }
}

/**
 * Creates (or loads) a real Ed25519 Stellar Testnet keypair in localStorage,
 * funds it with 10,000 XLM via Friendbot, and opens pUSDC + stock trustlines
 * so anyone can test real on-chain Stellar transactions with zero browser extension.
 */
export async function createAndFundInstantTestnetWallet(
  onProgress?: (msg: string) => void
): Promise<ActiveStellarWallet> {
  if (isMainnetMode()) {
    throw new Error('Instant browser wallet is disabled on Mainnet. Please use Freighter.');
  }

  let secret = window.localStorage.getItem(STORAGE_KEY);
  let kp: Keypair;
  if (secret) {
    kp = Keypair.fromSecret(secret);
  } else {
    kp = Keypair.random();
    secret = kp.secret();
    window.localStorage.setItem(STORAGE_KEY, secret);
  }
  const publicKey = kp.publicKey();

  // 1. Check if account exists on Horizon; if not, fund via Friendbot (10,000 XLM)
  onProgress?.('Funding instant Stellar Testnet wallet via Friendbot (10,000 XLM)...');
  const acctCheck = await fetch(`${getHorizonUrl()}/accounts/${publicKey}`);
  if (!acctCheck.ok) {
    const fb = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
    if (!fb.ok) {
      throw new Error('Stellar Friendbot failed to fund the Testnet account. Please retry.');
    }
  }

  // 2. Ensure trustlines exist for pUSDC + Testnet stock SACs so SAC balances & swaps work seamlessly
  onProgress?.('Opening pUSDC and Testnet stock trustlines on-chain...');
  await ensureTestnetTrustlines(kp);

  // 3. Request Testnet pUSDC faucet if configured on server (optional; XLM->pUSDC swap works even without it!)
  try {
    onProgress?.('Checking Testnet pUSDC faucet...');
    await fetch('/api/testnet/faucet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: publicKey }),
    });
  } catch {
    // Non-fatal: user still has 10,000 XLM and can swap XLM -> pUSDC directly on ParallaxRouter!
  }

  return { publicKey, mode: 'instant-testnet' };
}

async function ensureTestnetTrustlines(kp: Keypair): Promise<void> {
  const pub = kp.publicKey();
  const res = await fetch(`${getHorizonUrl()}/accounts/${pub}`);
  if (!res.ok) return;
  const data = (await res.json()) as {
    balances?: Array<{ asset_code?: string; asset_issuer?: string }>;
  };
  const existing = new Set(
    (data.balances ?? [])
      .filter((b) => b.asset_code && b.asset_issuer)
      .map((b) => `${b.asset_code}:${b.asset_issuer}`)
  );

  const neededCodes = ['pUSDC', 'pNVDA', 'pAAPL', 'pTSLA', 'pMSFT'].filter(
    (code) => !existing.has(`${code}:${TESTNET_ISSUER}`)
  );
  if (neededCodes.length === 0) return;

  const server = new rpc.Server(getRpcUrl());
  const source = await server.getAccount(pub);
  const builder = new TransactionBuilder(source, {
    fee: '100000',
    networkPassphrase: getNetworkPassphrase(),
  });
  for (const code of neededCodes) {
    builder.addOperation(
      Operation.changeTrust({ asset: new Asset(code, TESTNET_ISSUER) })
    );
  }
  const tx = builder.setTimeout(60).build();
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== 'ERROR') {
    await server.pollTransaction(sent.hash, { attempts: 15 });
  }
}

export function clearInstantTestnetWallet(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

function extractFreighterError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err;
  if (typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return fallback;
}

/** Connects Freighter browser extension if installed. */
export async function connectFreighterWallet(): Promise<ActiveStellarWallet> {
  const freighter = await import('@stellar/freighter-api');
  const connected = await freighter.isConnected();
  if (!connected?.isConnected) {
    throw new Error(
      'Freighter extension not detected. Install Freighter (freighter.app) or click "Instant Testnet Wallet" to transact immediately.'
    );
  }
  const access = await freighter.requestAccess();
  if (access?.error || !access?.address) {
    throw new Error(extractFreighterError(access?.error, 'Freighter connection rejected.'));
  }
  return { publicKey: access.address, mode: 'freighter' };
}

/** Signs a prepared XDR transaction using either Freighter or the Instant Testnet Browser Wallet. */
export async function signStellarTransactionXdr(
  xdr: string,
  wallet: ActiveStellarWallet
): Promise<string> {
  if (wallet.mode === 'instant-testnet') {
    if (isMainnetMode()) {
      throw new Error('Instant browser wallet cannot sign on Mainnet.');
    }
    const secret = window.localStorage.getItem(STORAGE_KEY);
    if (!secret) throw new Error('Instant Testnet Wallet key not found in browser storage.');
    const kp = Keypair.fromSecret(secret);
    const tx = TransactionBuilder.fromXDR(xdr, getNetworkPassphrase());
    tx.sign(kp);
    return tx.toXDR();
  }

  const freighter = await import('@stellar/freighter-api');
  const signed = await freighter.signTransaction(xdr, {
    networkPassphrase: getNetworkPassphrase(),
    address: wallet.publicKey,
  });
  if (signed?.error || !signed?.signedTxXdr) {
    throw new Error(extractFreighterError(signed?.error, 'Freighter declined signature.'));
  }
  return signed.signedTxXdr;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Signs an off-chain SEP-53 message using Freighter (`signMessage`) or the Instant Testnet Wallet.
 * Normalizes both Freighter v3 (Buffer/Uint8Array) and v4 (base64 string) responses.
 */
export async function signStellarMessageSep53(
  message: string,
  wallet: ActiveStellarWallet
): Promise<{ signatureBase64: string; signerAddress: string }> {
  if (wallet.mode === 'instant-testnet') {
    if (isMainnetMode()) {
      throw new Error('Instant browser wallet cannot sign on Mainnet.');
    }
    const secret = window.localStorage.getItem(STORAGE_KEY);
    if (!secret) throw new Error('Instant Testnet Wallet key not found in browser storage.');
    const kp = Keypair.fromSecret(secret);
    const encoded = new TextEncoder().encode(`Stellar Signed Message:\n${message}`);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded));
    const sig = kp.sign(Buffer.from(digest));
    return { signatureBase64: bytesToBase64(sig), signerAddress: kp.publicKey() };
  }

  const freighter = await import('@stellar/freighter-api');
  if (typeof freighter.signMessage !== 'function') {
    throw new Error('Your Freighter version does not support SEP-53 signMessage. Please update Freighter.');
  }

  const res = await freighter.signMessage(message, {
    networkPassphrase: getNetworkPassphrase(),
    address: wallet.publicKey,
  });
  if (res?.error || !res?.signedMessage) {
    throw new Error(extractFreighterError(res?.error, 'Freighter declined delivery wallet signature.'));
  }

  const raw = res.signedMessage as unknown;
  let signatureBase64: string;
  if (typeof raw === 'string') {
    signatureBase64 = raw.trim();
  } else if (raw instanceof Uint8Array) {
    signatureBase64 = bytesToBase64(raw);
  } else if (
    typeof raw === 'object' &&
    raw !== null &&
    'data' in raw &&
    Array.isArray((raw as { data: unknown }).data)
  ) {
    signatureBase64 = bytesToBase64(new Uint8Array((raw as { data: number[] }).data));
  } else {
    throw new Error('Unexpected Freighter signMessage response format.');
  }

  return {
    signatureBase64,
    signerAddress: res.signerAddress || wallet.publicKey,
  };
}

/**
 * Swaps native XLM -> Circle Mainnet USDC directly inside the user's own Stellar account
 * using Stellar's protocol-native SDEX/AMM (`pathPaymentStrictSend`, 0 custody, 0 pool seeding).
 * Automatically adds a Circle Mainnet USDC trustline in the same transaction if missing.
 */
export async function swapXlmToMainnetUsdcViaSdex(
  wallet: ActiveStellarWallet,
  xlmAmount: number
): Promise<{ hash: string; receivedUsdcStroops: bigint; receivedUsdc: number }> {
  const horizon = getHorizonUrl();
  const xlmStr = xlmAmount.toFixed(7);
  const mainnetUsdc = new Asset('USDC', MAINNET_USDC_ISSUER);

  // 1. Fetch live account sequence + trustline status
  const acctRes = await fetch(`${horizon}/accounts/${wallet.publicKey}`, { cache: 'no-store' });
  if (!acctRes.ok) {
    throw new Error('Could not load your Stellar Mainnet account from Horizon.');
  }
  const acctJson = (await acctRes.json()) as {
    sequence: string;
    balances?: Array<{ asset_code?: string; asset_issuer?: string }>;
  };
  const hasUsdcTrustline = (acctJson.balances ?? []).some(
    (b) => b.asset_code === 'USDC' && b.asset_issuer === MAINNET_USDC_ISSUER
  );

  // 2. Query live Stellar Mainnet SDEX/AMM path for XLM -> Circle USDC
  const pathUrl =
    `${horizon}/paths/strict-send?source_asset_type=native` +
    `&source_amount=${encodeURIComponent(xlmStr)}` +
    `&destination_assets=${encodeURIComponent(`USDC:${MAINNET_USDC_ISSUER}`)}`;
  const pathRes = await fetch(pathUrl, { cache: 'no-store' });
  if (!pathRes.ok) {
    throw new Error('Could not fetch live Stellar SDEX XLM → USDC route.');
  }
  const pathJson = (await pathRes.json()) as {
    _embedded?: {
      records?: Array<{
        destination_amount: string;
        path: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string }>;
      }>;
    };
  };
  const best = pathJson._embedded?.records?.[0];
  if (!best) {
    throw new Error('No Stellar SDEX liquidity route found for this XLM amount.');
  }

  const expectedUsdc = Number(best.destination_amount);
  const minUsdc = expectedUsdc * 0.98; // 2% SDEX slippage guard
  if (!Number.isFinite(minUsdc) || minUsdc < 1.05) {
    throw new Error(
      `${xlmAmount} XLM swaps to ≈ $${expectedUsdc.toFixed(2)} USDC. Enter enough XLM to receive at least $1.10 USDC.`
    );
  }

  const hopAssets = (best.path ?? []).map((hop) =>
    hop.asset_type === 'native'
      ? Asset.native()
      : new Asset(hop.asset_code!, hop.asset_issuer!)
  );

  // 3. Build atomic Stellar transaction (optional ChangeTrust + PathPaymentStrictSend)
  const account = new Account(wallet.publicKey, acctJson.sequence);
  const builder = new TransactionBuilder(account, {
    fee: '200000',
    networkPassphrase: getNetworkPassphrase(),
  });
  if (!hasUsdcTrustline) {
    builder.addOperation(Operation.changeTrust({ asset: mainnetUsdc }));
  }
  builder.addOperation(
    Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(),
      sendAmount: xlmStr,
      destination: wallet.publicKey,
      destAsset: mainnetUsdc,
      destMin: minUsdc.toFixed(7),
      path: hopAssets,
    })
  );
  const txXdr = builder.setTimeout(90).build().toXDR();

  // 4. Sign in Freighter and submit directly to Horizon Mainnet
  const signedXdr = await signStellarTransactionXdr(txXdr, wallet);
  const submitRes = await fetch(`${horizon}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ tx: signedXdr }),
  });
  const submitJson = (await submitRes.json()) as {
    hash?: string;
    successful?: boolean;
    extras?: { result_codes?: unknown };
    detail?: string;
  };
  if (!submitRes.ok || !submitJson.hash || submitJson.successful === false) {
    throw new Error(
      submitJson.detail ||
        `Stellar SDEX XLM → USDC swap failed (${JSON.stringify(submitJson.extras?.result_codes ?? submitRes.status)}).`
    );
  }

  // 5. Read exact USDC credited from Horizon transaction effects (fall back conservatively to minUsdc)
  let receivedUsdc = minUsdc;
  try {
    const effRes = await fetch(`${horizon}/transactions/${submitJson.hash}/effects`, { cache: 'no-store' });
    if (effRes.ok) {
      const effJson = (await effRes.json()) as {
        _embedded?: {
          records?: Array<{
            type?: string;
            asset_code?: string;
            asset_issuer?: string;
            amount?: string;
          }>;
        };
      };
      const credit = (effJson._embedded?.records ?? []).find(
        (e) =>
          e.type === 'account_credited' &&
          e.asset_code === 'USDC' &&
          e.asset_issuer === MAINNET_USDC_ISSUER
      );
      if (credit?.amount && Number(credit.amount) > 0) {
        receivedUsdc = Number(credit.amount);
      }
    }
  } catch {
    /* fallback to quoted expectedUsdc */
  }

  // Canonical 10-stroop floor so exact Circle 6-decimal USDC burn never exceeds received balance
  const rawStroops = BigInt(Math.floor(receivedUsdc * 1e7));
  const canonicalStroops = (rawStroops / 10n) * 10n;
  return {
    hash: submitJson.hash,
    receivedUsdcStroops: canonicalStroops,
    receivedUsdc: Number(canonicalStroops) / 1e7,
  };
}

/**
 * Reverse native SDEX swap: converts Circle Mainnet USDC -> native XLM inside the user's
 * own Stellar account (`pathPaymentStrictSend`, 0 custody, live Stellar SDEX/AMM path).
 */
export async function swapMainnetUsdcToXlmViaSdex(
  wallet: ActiveStellarWallet,
  usdcAmount: number
): Promise<{ hash: string; receivedXlm: number }> {
  const horizon = 'https://horizon.stellar.org';
  const usdcStr = usdcAmount.toFixed(7);
  const mainnetUsdc = new Asset('USDC', MAINNET_USDC_ISSUER);

  const acctRes = await fetch(`${horizon}/accounts/${wallet.publicKey}`, { cache: 'no-store' });
  if (!acctRes.ok) {
    throw new Error('Could not load your Stellar Mainnet account from Horizon.');
  }
  const acctJson = (await acctRes.json()) as { sequence: string };

  const pathUrl =
    `${horizon}/paths/strict-send?source_asset_type=credit_alphanum4` +
    `&source_asset_code=USDC&source_asset_issuer=${MAINNET_USDC_ISSUER}` +
    `&source_amount=${encodeURIComponent(usdcStr)}` +
    `&destination_assets=native`;
  const pathRes = await fetch(pathUrl, { cache: 'no-store' });
  if (!pathRes.ok) {
    throw new Error('Could not fetch live Stellar SDEX USDC → XLM route.');
  }
  const pathJson = (await pathRes.json()) as {
    _embedded?: {
      records?: Array<{
        destination_amount: string;
        path: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string }>;
      }>;
    };
  };
  const best = pathJson._embedded?.records?.[0];
  if (!best || Number(best.destination_amount) <= 0) {
    throw new Error('No Stellar SDEX liquidity path found for USDC → XLM.');
  }

  const expectedXlm = Number(best.destination_amount);
  const minXlm = (expectedXlm * 0.98).toFixed(7);
  const intermediatePath = (best.path ?? []).map((p) =>
    p.asset_type === 'native' ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!)
  );

  const account = new Account(wallet.publicKey, acctJson.sequence);
  const tx = new TransactionBuilder(account, {
    fee: '10000',
    networkPassphrase: 'Public Global Stellar Network ; September 2015',
  })
    .addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset: mainnetUsdc,
        sendAmount: usdcStr,
        destination: wallet.publicKey,
        destAsset: Asset.native(),
        destMin: minXlm,
        path: intermediatePath,
      })
    )
    .setTimeout(180)
    .build();

  const signedXdr = await signStellarTransactionXdr(tx.toXDR(), wallet);
  const submitRes = await fetch(`${horizon}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ tx: signedXdr }),
  });
  const submitJson = (await submitRes.json()) as { hash?: string; title?: string; detail?: string };
  if (!submitRes.ok || !submitJson.hash) {
    throw new Error(submitJson.detail || submitJson.title || 'Stellar SDEX USDC → XLM swap failed.');
  }
  return { hash: submitJson.hash, receivedXlm: expectedXlm };
}

export interface StellarAssetHolding {
  code: string;
  issuer: string | null;
  balance: number;
}

/** Fetches live XLM, USDC, USDC trustline status, and all detected Stellar assets for any connected account via Horizon. */
export async function fetchStellarWalletBalances(publicKey: string): Promise<{
  xlm: number;
  usdc: number;
  hasUsdcTrustline: boolean;
  stocks: Record<string, number>;
  allAssets: StellarAssetHolding[];
}> {
  try {
    const res = await fetch(`${getHorizonUrl()}/accounts/${publicKey}`, { cache: 'no-store' });
    if (!res.ok) return { xlm: 0, usdc: 0, hasUsdcTrustline: false, stocks: {}, allAssets: [] };
    const data = (await res.json()) as {
      balances?: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
    };
    const mainnet = isMainnetMode();
    let xlm = 0;
    let usdc = 0;
    let hasUsdcTrustline = false;
    const stocks: Record<string, number> = {};
    const allAssets: StellarAssetHolding[] = [];
    for (const b of data.balances ?? []) {
      const val = Number(b.balance) || 0;
      if (b.asset_type === 'native') {
        xlm = val;
        allAssets.push({ code: 'XLM', issuer: null, balance: val });
      } else if (b.asset_code) {
        allAssets.push({ code: b.asset_code, issuer: b.asset_issuer ?? null, balance: val });
        if (mainnet) {
          if (b.asset_code === 'USDC' && b.asset_issuer === MAINNET_USDC_ISSUER) {
            hasUsdcTrustline = true;
          }
        } else if (b.asset_code === 'pUSDC' || b.asset_code === 'USDC') {
          hasUsdcTrustline = true;
        }
        if (b.asset_code === 'pUSDC' || b.asset_code === 'USDC') usdc += val;
        else stocks[b.asset_code] = val;
      }
    }
    return { xlm, usdc, hasUsdcTrustline, stocks, allAssets };
  } catch {
    return { xlm: 0, usdc: 0, hasUsdcTrustline: false, stocks: {}, allAssets: [] };
  }
}
