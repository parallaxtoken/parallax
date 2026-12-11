import { NextResponse } from 'next/server';
import { STELLAR_TESTNET } from '@parallax/registry';
import {
  Keypair,
  TransactionBuilder,
  Transaction,
  rpc,
} from '@stellar/stellar-sdk';

export const dynamic = 'force-dynamic';

/**
 * Gasless Fee-Bump Transaction Sponsor (Stellar Testnet Preview).
 * Wraps a user-signed Testnet transaction in a FeeBumpTransaction paid by the Parallax Testnet
 * sponsor key (`STELLAR_TESTNET_FAUCET_SECRET`), enabling zero-XLM Passkey / Smart Account onboarding.
 * Testnet-only by design (per Stellar smart-account audit guidance).
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { signedTxXdr?: string };
    const signedTxXdr = (body.signedTxXdr ?? '').trim();
    if (!signedTxXdr) {
      return NextResponse.json({ ok: false, error: 'signedTxXdr is required.' }, { status: 400 });
    }

    const sponsorSecret = process.env.STELLAR_TESTNET_FAUCET_SECRET;
    if (!sponsorSecret) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Testnet fee sponsor key (STELLAR_TESTNET_FAUCET_SECRET) is not configured on this instance.',
        },
        { status: 503 }
      );
    }

    const sponsorKp = Keypair.fromSecret(sponsorSecret);
    const parsed = TransactionBuilder.fromXDR(signedTxXdr, STELLAR_TESTNET.networkPassphrase);
    if (!(parsed instanceof Transaction)) {
      return NextResponse.json(
        { ok: false, error: 'Expected an inner Transaction (not an existing FeeBumpTransaction).' },
        { status: 400 }
      );
    }

    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      sponsorKp,
      '1000000',
      parsed,
      STELLAR_TESTNET.networkPassphrase
    );
    feeBump.sign(sponsorKp);

    const server = new rpc.Server(STELLAR_TESTNET.rpcUrl);
    const sent = await server.sendTransaction(feeBump);
    if (sent.status === 'ERROR') {
      return NextResponse.json(
        { ok: false, error: `Sponsored Testnet submission rejected: ${JSON.stringify(sent.errorResult ?? sent)}` },
        { status: 400 }
      );
    }

    const polled = await server.pollTransaction(sent.hash, { attempts: 18 });
    return NextResponse.json({
      ok: polled.status === rpc.Api.GetTransactionStatus.SUCCESS,
      network: 'testnet',
      sponsoredBy: sponsorKp.publicKey(),
      txHash: sent.hash,
      status: polled.status,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sent.hash}`,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Sponsored Testnet submit failed.' },
      { status: 500 }
    );
  }
}
