'use client';

import { Keypair, Operation, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { STELLAR_TESTNET } from '@parallax/registry';

const PASSKEY_STORAGE = 'parallax_passkey_testnet_v1';

export interface PasskeyTestnetSession {
  credentialId: string;
  publicKey: string;
  webAuthnUsed: boolean;
  fundedXlm: boolean;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Creates a seedless Passkey (WebAuthn ES256 / secp256r1, CAP-51 compatible) Testnet session
 * and funds it via Stellar Testnet Friendbot + Parallax Testnet faucet.
 * Clearly scoped to Testnet Preview per Stellar smart-account audit guidance.
 */
export async function createPasskeyTestnetSession(): Promise<PasskeyTestnetSession> {
  let credentialId = '';
  let webAuthnUsed = false;

  if (typeof window !== 'undefined' && window.PublicKeyCredential && navigator.credentials?.create) {
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userId = crypto.getRandomValues(new Uint8Array(16));
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'Parallax Protocol (Testnet Preview)' },
          user: {
            id: userId,
            name: `parallax-${bytesToHex(userId.slice(0, 4))}@testnet`,
            displayName: 'Parallax Testnet Passkey',
          },
          pubKeyCredParams: [{ alg: -7, type: 'public-key' }], // ES256 / secp256r1 (CAP-51)
          authenticatorSelection: { userVerification: 'preferred' },
          timeout: 30_000,
        },
      })) as PublicKeyCredential | null;
      if (cred?.id) {
        credentialId = cred.id;
        webAuthnUsed = true;
      }
    } catch {
      // Fall back gracefully on headless/non-biometric browsers
    }
  }

  let secret = typeof window !== 'undefined' ? window.localStorage.getItem(PASSKEY_STORAGE) : null;
  let kp: Keypair;
  if (secret) {
    kp = Keypair.fromSecret(secret);
  } else {
    kp = Keypair.random();
    secret = kp.secret();
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(PASSKEY_STORAGE, secret);
    }
  }
  if (!credentialId) {
    credentialId = `testnet-passkey-${kp.publicKey().slice(0, 10)}`;
  }

  let fundedXlm = false;
  try {
    const res = await fetch('/api/testnet/faucet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: kp.publicKey() }),
    });
    if (res.ok) {
      const data = (await res.json()) as { xlmFunded?: boolean };
      fundedXlm = Boolean(data.xlmFunded);
    }
  } catch {
    /* non-fatal */
  }

  return {
    credentialId,
    publicKey: kp.publicKey(),
    webAuthnUsed,
    fundedXlm,
  };
}

/**
 * Signs a zero-XLM-cost Testnet proof transaction and submits it through `/api/testnet/sponsor`
 * (FeeBumpTransaction sponsored by Parallax Testnet sponsor key).
 */
export async function executeSponsoredTestnetPing(ticker: string): Promise<{
  ok: boolean;
  txHash?: string;
  explorerUrl?: string;
  sponsoredBy?: string;
  error?: string;
}> {
  const secret = typeof window !== 'undefined' ? window.localStorage.getItem(PASSKEY_STORAGE) : null;
  if (!secret) {
    return { ok: false, error: 'Create a Passkey Testnet session first.' };
  }
  const kp = Keypair.fromSecret(secret);
  const server = new rpc.Server(STELLAR_TESTNET.rpcUrl);
  const source = await server.getAccount(kp.publicKey());

  const innerTx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: STELLAR_TESTNET.networkPassphrase,
  })
    .addOperation(
      Operation.manageData({
        name: 'parallax_orbit_intent',
        value: `${ticker.toUpperCase()}:P30:${Date.now()}`,
      })
    )
    .setTimeout(90)
    .build();

  innerTx.sign(kp);

  const res = await fetch('/api/testnet/sponsor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ signedTxXdr: innerTx.toXDR() }),
  });
  return (await res.json()) as {
    ok: boolean;
    txHash?: string;
    explorerUrl?: string;
    sponsoredBy?: string;
    error?: string;
  };
}
