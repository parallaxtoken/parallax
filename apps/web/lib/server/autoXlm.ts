import 'server-only';
import { Asset, Contract, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, Account } from '@stellar/stellar-sdk';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

/**
 * Direct-to-XLM relay with a durable record per CCTP message.
 * Rule: relayer USDC is only paid out for a burn whose mint THIS relayer sent and saw succeed,
 * and every transaction hash is stored before it is broadcast.
 */

const HORIZON = 'https://horizon.stellar.org';
const PASSPHRASE = 'Public Global Stellar Network ; September 2015';

type RelayState = {
  mintTxHash?: string;
  mintExpiresAtMs?: number;
  deliveryTxHash?: string;
  deliveryXdr?: string;
  deliveryExpiresAtMs?: number;
  deliveryKind?: string;
  deliveryAmount?: number;
  done?: boolean;
};

const claimRef = makeFunctionReference<'mutation', { secret: string; key: string }, RelayState & { acquired: boolean }>(
  'relayClaims:claim'
);
const saveRef = makeFunctionReference<'mutation', RelayState & { secret: string; key: string; release: boolean }, null>(
  'relayClaims:save'
);

export type RelayResult = { status: number; body: Record<string, unknown> };

const pending = (error: string): RelayResult => ({ status: 503, body: { ok: false, fallbackToWallet: false, error } });

async function txState(hash: string): Promise<'success' | 'failed' | 'missing' | 'unknown'> {
  try {
    const res = await fetch(`${HORIZON}/transactions/${hash}`, { signal: AbortSignal.timeout(6_000), cache: 'no-store' });
    if (res.status === 404) return 'missing';
    if (!res.ok) return 'unknown';
    const json = (await res.json()) as { successful?: boolean };
    return json.successful === true ? 'success' : json.successful === false ? 'failed' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Missing long after its time bound means it can never be included. */
const isDead = (state: string, expiresAtMs = 0) =>
  state === 'failed' || (state === 'missing' && Date.now() > expiresAtMs + 60_000);

async function submitHorizon(xdr: string): Promise<void> {
  try {
    await fetch(`${HORIZON}/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ tx: xdr }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    /* outcome is reconciled by hash */
  }
}

export async function relayToXlm(params: {
  key: string;
  relayerKp: Keypair;
  server: rpc.Server;
  forwarderId: string;
  usdc: Asset;
  message: Buffer;
  attestation: Buffer;
  amountUsdc: number;
  recipient: string;
  recipientHasUsdc: boolean;
}): Promise<RelayResult> {
  const { key, relayerKp, server, recipient, amountUsdc, usdc } = params;
  const url = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
  const secret = process.env.IRIS_BUDGET_SECRET;
  if (!url || !secret) return pending('Durable relay record is not configured; automatic delivery is disabled.');
  const convex = new ConvexHttpClient(url);

  const claimed = await convex.mutation(claimRef, { secret, key });
  if (!claimed.acquired) return pending('This delivery is already being processed; retrying…');
  const { acquired: _acquired, ...state } = claimed;
  const save = (release = false) => convex.mutation(saveRef, { secret, key, release, ...state });

  const delivered = (): RelayResult => {
    const xlm = state.deliveryKind === 'xlm';
    return {
      status: 200,
      body: {
        ok: true,
        relayed: true,
        autoXlmDelivered: xlm,
        txHash: state.deliveryTxHash,
        mintTxHash: state.mintTxHash,
        explorerUrl: `https://stellar.expert/explorer/public/tx/${state.deliveryTxHash}`,
        recipient,
        amountUsdc,
        deliveredXlm: xlm ? state.deliveryAmount : undefined,
        note: `Delivered ${xlm ? 'native XLM' : 'native USDC'} to ${recipient.slice(0, 6)}… on Stellar Mainnet.`,
      },
    };
  };
  const wait = async (message: string) => {
    await save(true);
    return pending(message);
  };

  if (state.done) return delivered();

  // 1. A delivery was already signed: settle its fate before anything else.
  if (state.deliveryTxHash) {
    const seen = await txState(state.deliveryTxHash);
    if (seen === 'success') {
      state.done = true;
      await save(true);
      return delivered();
    }
    if (!isDead(seen, state.deliveryExpiresAtMs)) {
      if (seen === 'missing' && state.deliveryXdr) await submitHorizon(state.deliveryXdr);
      return wait('Delivery submitted; waiting for confirmation…');
    }
    state.deliveryTxHash = state.deliveryXdr = state.deliveryKind = undefined;
    state.deliveryExpiresAtMs = state.deliveryAmount = undefined;
  }

  // 2. Mint, or confirm the mint we sent earlier.
  let minted = false;
  if (state.mintTxHash) {
    const seen = await txState(state.mintTxHash);
    if (seen === 'success') minted = true;
    else if (!isDead(seen, state.mintExpiresAtMs)) return wait('Waiting for the Stellar mint to confirm…');
    else state.mintTxHash = state.mintExpiresAtMs = undefined;
  }
  if (!minted) {
    let prepared;
    try {
      const raw = new TransactionBuilder(await server.getAccount(relayerKp.publicKey()), {
        fee: '200000',
        networkPassphrase: PASSPHRASE,
      })
        .addOperation(
          new Contract(params.forwarderId).call(
            'mint_and_forward',
            nativeToScVal(params.message, { type: 'bytes' }),
            nativeToScVal(params.attestation, { type: 'bytes' })
          )
        )
        .setTimeout(180)
        .build();
      prepared = await server.prepareTransaction(raw);
    } catch (err) {
      await save(true);
      return {
        status: 409,
        body: {
          ok: false,
          fallbackToWallet: false,
          error: `Mint cannot be sent (${err instanceof Error ? err.message.slice(0, 160) : 'simulation failed'}). If it was already minted, it needs manual review.`,
        },
      };
    }
    prepared.sign(relayerKp);
    state.mintTxHash = Buffer.from(prepared.hash()).toString('hex');
    state.mintExpiresAtMs = Date.now() + 180_000;
    await save();
    const sent = await server.sendTransaction(prepared);
    if (sent.status === 'ERROR') {
      state.mintTxHash = state.mintExpiresAtMs = undefined;
      return wait('Relayer could not send the mint; retrying…');
    }
    const polled = await server.pollTransaction(sent.hash, { attempts: 18 });
    if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) return wait(`Stellar relay status: ${polled.status}. Retrying…`);
  }

  // 3. Build the payout for exactly this burn's amount.
  const acctRes = await fetch(`${HORIZON}/accounts/${relayerKp.publicKey()}`, {
    signal: AbortSignal.timeout(7_000),
    cache: 'no-store',
  });
  if (!acctRes.ok) return wait('Could not load the relayer account; retrying…');
  const acct = (await acctRes.json()) as { sequence: string };
  const amount = amountUsdc.toFixed(7);

  let operation;
  let kind = 'xlm';
  let quoted = 0;
  const pathRes = await fetch(
    `${HORIZON}/paths/strict-send?source_asset_type=credit_alphanum4&source_asset_code=USDC` +
      `&source_asset_issuer=${usdc.getIssuer()}&source_amount=${amount}&destination_assets=native`,
    { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
  );
  const best = pathRes.ok
    ? (
        (await pathRes.json()) as {
          _embedded?: {
            records?: Array<{
              destination_amount?: string;
              path?: Array<{ asset_type?: string; asset_code?: string; asset_issuer?: string }>;
            }>;
          };
        }
      )._embedded?.records?.[0]
    : undefined;
  quoted = Number(best?.destination_amount ?? 0);
  if (best && quoted > 0) {
    operation = Operation.pathPaymentStrictSend({
      sendAsset: usdc,
      sendAmount: amount,
      destination: recipient,
      destAsset: Asset.native(),
      destMin: (quoted * 0.96).toFixed(7),
      path: (best.path ?? []).map((h) =>
        h.asset_type === 'native' ? Asset.native() : new Asset(h.asset_code!, h.asset_issuer!)
      ),
    });
  } else if (params.recipientHasUsdc) {
    kind = 'usdc';
    quoted = amountUsdc;
    operation = Operation.payment({ destination: recipient, asset: usdc, amount });
  } else {
    return wait('No Stellar USDC → XLM path is available; retrying…');
  }

  const tx = new TransactionBuilder(new Account(relayerKp.publicKey(), acct.sequence), {
    fee: '20000',
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  tx.sign(relayerKp);
  state.deliveryTxHash = Buffer.from(tx.hash()).toString('hex');
  state.deliveryXdr = tx.toXDR();
  state.deliveryExpiresAtMs = Date.now() + 120_000;
  state.deliveryKind = kind;
  state.deliveryAmount = quoted;
  await save();
  await submitHorizon(state.deliveryXdr);

  if ((await txState(state.deliveryTxHash)) !== 'success') return wait('Delivery submitted; waiting for confirmation…');
  state.done = true;
  await save(true);
  return delivered();
}
