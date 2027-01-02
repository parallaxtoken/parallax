'use client';

import { spendableXlm, toStroops, type HorizonAccount } from './spendable';
import type { StellarNetworkMode } from './stellarNetwork';
import {
  Account,
  Asset,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
} from '@stellar/stellar-sdk';
import { STELLAR_TESTNET } from '@parallax/registry';

export type StellarSignerMode = 'freighter';

export interface ActiveStellarWallet {
  publicKey: string;
  mode: StellarSignerMode;
}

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
      'Freighter was not found. Install the Freighter browser extension, then try again.'
    );
  }
  const access = await freighter.requestAccess();
  if (access?.error || !access?.address) {
    throw new Error(extractFreighterError(access?.error, 'Freighter connection rejected.'));
  }
  return { publicKey: access.address, mode: 'freighter' };
}

/** Signs a prepared XDR transaction with Freighter. */
export async function signStellarTransactionXdr(
  xdr: string,
  wallet: ActiveStellarWallet,
  networkPassphrase?: string
): Promise<string> {
  const freighter = await import('@stellar/freighter-api');
  const signed = await freighter.signTransaction(xdr, {
    networkPassphrase: networkPassphrase ?? getNetworkPassphrase(),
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
 * Signs an off-chain SEP-53 message using Freighter (`signMessage`).
 * Normalizes both Freighter v3 (Buffer/Uint8Array) and v4 (base64 string) responses.
 */
export async function signStellarMessageSep53(
  message: string,
  wallet: ActiveStellarWallet,
  networkPassphrase?: string
): Promise<{ signatureBase64: string; signerAddress: string }> {
  const freighter = await import('@stellar/freighter-api');
  if (typeof freighter.signMessage !== 'function') {
    throw new Error('Your Freighter version does not support SEP-53 signMessage. Please update Freighter.');
  }

  const res = await freighter.signMessage(message, {
    networkPassphrase: networkPassphrase ?? getNetworkPassphrase(),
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
export async function fetchStellarWalletBalances(
  publicKey: string,
  networkMode?: StellarNetworkMode
): Promise<{
  xlm: number;
  usdc: number;
  hasUsdcTrustline: boolean;
  stocks: Record<string, number>;
  allAssets: StellarAssetHolding[];
  spendable: { XLM: bigint; USDC: bigint };
}> {
  const none = { xlm: 0, usdc: 0, hasUsdcTrustline: false, stocks: {}, allAssets: [], spendable: { XLM: 0n, USDC: 0n } };
  try {
    const mainnet = networkMode ? networkMode === 'mainnet' : isMainnetMode();
    const horizonUrl = mainnet ? 'https://horizon.stellar.org' : STELLAR_TESTNET.horizonUrl;
    const res = await fetch(`${horizonUrl}/accounts/${publicKey}`, { cache: 'no-store' });
    if (!res.ok) return none;
    const data = (await res.json()) as HorizonAccount;
    let xlm = 0;
    let usdc = 0;
    let usdcSpendable = 0n;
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
        // Anyone can issue a token called USDC. On mainnet only Circle's counts.
        const isUsdc = mainnet
          ? b.asset_code === 'USDC' && b.asset_issuer === MAINNET_USDC_ISSUER
          : b.asset_code === 'pUSDC' || b.asset_code === 'USDC';
        if (isUsdc) {
          hasUsdcTrustline = true;
          usdc += val;
          usdcSpendable += toStroops(b.balance) - toStroops(b.selling_liabilities);
        } else if (b.asset_code !== 'pUSDC' && b.asset_code !== 'USDC') stocks[b.asset_code] = val;
      }
    }
    return { xlm, usdc, hasUsdcTrustline, stocks, allAssets, spendable: { XLM: spendableXlm(data), USDC: usdcSpendable } };
  } catch {
    return none;
  }
}
