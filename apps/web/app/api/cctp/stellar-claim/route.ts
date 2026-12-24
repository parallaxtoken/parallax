import { NextResponse } from 'next/server';
import { CCTP_DOMAIN, STELLAR_MAINNET_CCTP } from '@parallax/registry';
import {
  Address,
  Asset,
  Contract,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';
import { acquireIrisBudget } from '@/lib/server/iris';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

const STELLAR_MAINNET_RPC = 'https://mainnet.sorobanrpc.com';
const STELLAR_MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const STELLAR_CIRCLE_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const STELLAR_CCTP_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';
const STELLAR_CCTP_FORWARDER_HEX = Buffer.from(StrKey.decodeContract(STELLAR_CCTP_FORWARDER)).toString('hex');

interface IrisMessageRecord {
  status?: string;
  attestation?: string;
  message?: string;
  eventNonce?: string;
  decodedMessage?: {
    sourceDomain?: string;
    destinationDomain?: string;
    decodedMessageBody?: {
      mintRecipient?: string;
      amount?: string;
    };
  };
}

/**
 * Permissionless Stellar CCTP V2 Claim / Mint Builder (Xebra-style Base -> Stellar finish).
 *
 * Circle's Forwarding Service does not auto-deliver INTO Stellar yet. After a user burns USDC
 * on Base (Domain 6) addressed to Stellar (Domain 27), anyone — including the recipient — can
 * submit Circle's `MessageTransmitter.receive_message(caller, message, attestation)` on Stellar.
 *
 * GET  /api/cctp/stellar-claim?txHash=0x...&sourceDomain=6  -> checks Circle Iris attestation readiness
 * POST /api/cctp/stellar-claim { txHash, callerStellarAddress, sourceDomain?, convertToXlm? }
 *      -> prepares the exact unsigned Soroban `receive_message` transaction XDR (checks USDC trustline)
 */
async function fetchCircleIrisAttestation(sourceDomain: number, txHash: string): Promise<{
  ready: boolean;
  status: string;
  messageHex: string | null;
  attestationHex: string | null;
  destinationDomain: number | null;
  mintRecipientHex: string | null;
  amountUsdc: number | null;
  rateLimited?: boolean;
}> {
  const slot = await acquireIrisBudget(1);
  if (!slot.allowed) {
    return {
      ready: false,
      status: 'RATE_LIMITED',
      messageHex: null,
      attestationHex: null,
      destinationDomain: null,
      mintRecipientHex: null,
      amountUsdc: null,
      rateLimited: true,
    };
  }

  const res = await fetch(
    `${STELLAR_MAINNET_CCTP.irisApiBase}/v2/messages/${sourceDomain}?transactionHash=${encodeURIComponent(txHash)}`,
    { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
  );
  if (!res.ok) {
    return {
      ready: false,
      status: 'PENDING',
      messageHex: null,
      attestationHex: null,
      destinationDomain: null,
      mintRecipientHex: null,
      amountUsdc: null,
    };
  }
  const payload = (await res.json()) as { messages?: IrisMessageRecord[] };
  const first = payload.messages?.[0];
  if (!first) {
    return {
      ready: false,
      status: 'PENDING',
      messageHex: null,
      attestationHex: null,
      destinationDomain: null,
      mintRecipientHex: null,
      amountUsdc: null,
    };
  }

  const destDom = first.decodedMessage?.destinationDomain
    ? Number(first.decodedMessage.destinationDomain)
    : null;
  const rawAmt = first.decodedMessage?.decodedMessageBody?.amount;
  const ready =
    first.status === 'complete' &&
    Boolean(first.message && first.attestation && first.attestation !== 'PENDING');

  return {
    ready,
    status: ready ? 'ATTESTED' : first.status?.toUpperCase() || 'PENDING',
    messageHex: first.message ?? null,
    attestationHex: first.attestation ?? null,
    destinationDomain: destDom,
    mintRecipientHex: first.decodedMessage?.decodedMessageBody?.mintRecipient ?? null,
    amountUsdc: rawAmt ? Number(rawAmt) / 1e6 : null,
  };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const txHash = (searchParams.get('txHash') || '').trim();
  const sourceDomain = Number(searchParams.get('sourceDomain') || CCTP_DOMAIN.base);

  if (!txHash || txHash.length < 32) {
    return NextResponse.json({ ok: false, error: 'Valid source burn transaction hash is required.' }, { status: 400 });
  }

  const iris = await fetchCircleIrisAttestation(sourceDomain, txHash);
  if (iris.rateLimited) {
    return NextResponse.json({ ok: false, error: 'Circle Iris rate limit active; retry in a few seconds.' }, { status: 429 });
  }

  let recipientStellarAddress: string | null = null;
  if (iris.mintRecipientHex && /^0x[0-9a-fA-F]{64}$/.test(iris.mintRecipientHex)) {
    try {
      const buf = Buffer.from(iris.mintRecipientHex.slice(2), 'hex');
      recipientStellarAddress = StrKey.encodeEd25519PublicKey(buf);
    } catch {
      recipientStellarAddress = null;
    }
  }

  return NextResponse.json({
    ok: true,
    txHash,
    sourceDomain,
    destinationDomain: iris.destinationDomain,
    readyToClaimOnStellar: iris.ready && iris.destinationDomain === CCTP_DOMAIN.stellar,
    irisStatus: iris.status,
    amountUsdc: iris.amountUsdc,
    recipientStellarAddress,
    stellarMessageTransmitter: STELLAR_MAINNET_CCTP.messageTransmitter,
  });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      txHash?: string;
      sourceDomain?: number;
      callerStellarAddress?: string;
      includeTrustline?: boolean;
    };

    const txHash = (body.txHash ?? '').trim();
    const sourceDomain = Number(body.sourceDomain ?? CCTP_DOMAIN.base);
    const caller = (body.callerStellarAddress ?? '').trim();

    if (!txHash || txHash.length < 32) {
      return NextResponse.json({ ok: false, error: 'Valid source chain burn txHash is required.' }, { status: 400 });
    }
    if (!StrKey.isValidEd25519PublicKey(caller)) {
      return NextResponse.json({ ok: false, error: 'Valid Stellar G... caller address is required.' }, { status: 400 });
    }

    const iris = await fetchCircleIrisAttestation(sourceDomain, txHash);
    if (iris.rateLimited) {
      return NextResponse.json({ ok: false, error: 'Circle Iris rate limit active; retry shortly.' }, { status: 429 });
    }
    if (!iris.ready || !iris.messageHex || !iris.attestationHex) {
      return NextResponse.json(
        {
          ok: false,
          status: iris.status,
          error: 'Circle Iris attestation is still pending (~20–60s after Base confirmation). Retry shortly.',
        },
        { status: 202 }
      );
    }
    if (iris.destinationDomain !== CCTP_DOMAIN.stellar) {
      return NextResponse.json(
        {
          ok: false,
          error: `CCTP message destination domain is ${iris.destinationDomain}, not Stellar (27).`,
        },
        { status: 400 }
      );
    }

    // Check if the caller/recipient has a Circle USDC trustline on Stellar Mainnet
    let needsTrustline = false;
    try {
      const accRes = await fetch(`https://horizon.stellar.org/accounts/${caller}`, {
        signal: AbortSignal.timeout(6_000),
        cache: 'no-store',
      });
      if (accRes.ok) {
        const accJson = (await accRes.json()) as {
          balances?: Array<{ asset_code?: string; asset_issuer?: string }>;
        };
        const hasUsdc = (accJson.balances ?? []).some(
          (b) => b.asset_code === 'USDC' && b.asset_issuer === STELLAR_CIRCLE_USDC_ISSUER
        );
        needsTrustline = !hasUsdc;
      }
    } catch {
      /* continue */
    }

    const server = new rpc.Server(STELLAR_MAINNET_RPC);
    const sourceAccount = await server.getAccount(caller);

    // If caller needs a Circle USDC trustline first, return a standalone changeTrust XDR first
    // (Soroban InvokeHostFunction cannot be mixed with Classic ops in one transaction)
    if (needsTrustline && body.includeTrustline !== false) {
      const trustTx = new TransactionBuilder(sourceAccount, {
        fee: '10000',
        networkPassphrase: STELLAR_MAINNET_PASSPHRASE,
      })
        .addOperation(
          Operation.changeTrust({
            asset: new Asset('USDC', STELLAR_CIRCLE_USDC_ISSUER),
          })
        )
        .setTimeout(180)
        .build();

      return NextResponse.json({
        ok: true,
        step: 'TRUSTLINE_FIRST',
        amountUsdc: iris.amountUsdc,
        xdr: trustTx.toXDR(),
        note: 'Sign once to add Circle USDC trustline on Stellar, then immediately sign receive_message to mint.',
      });
    }

    const msgBytes = Buffer.from(iris.messageHex.replace(/^0x/i, ''), 'hex');
    const attBytes = Buffer.from(iris.attestationHex.replace(/^0x/i, ''), 'hex');

    // Inspect destinationCaller (bytes 108..140 of CCTP V2 message) to route through Circle's
    // CctpForwarder::mint_and_forward (for G... account delivery) vs direct MessageTransmitter::receive_message.
    const destCallerHex = msgBytes.length >= 140 ? msgBytes.subarray(108, 140).toString('hex') : '';
    const usesForwarder = destCallerHex.toLowerCase() === STELLAR_CCTP_FORWARDER_HEX.toLowerCase();

    const op = usesForwarder
      ? new Contract(STELLAR_CCTP_FORWARDER).call(
          'mint_and_forward',
          nativeToScVal(msgBytes, { type: 'bytes' }),
          nativeToScVal(attBytes, { type: 'bytes' })
        )
      : new Contract(STELLAR_MAINNET_CCTP.messageTransmitter).call(
          'receive_message',
          new Address(caller).toScVal(),
          nativeToScVal(msgBytes, { type: 'bytes' }),
          nativeToScVal(attBytes, { type: 'bytes' })
        );

    const rawTx = new TransactionBuilder(sourceAccount, {
      fee: '200000',
      networkPassphrase: STELLAR_MAINNET_PASSPHRASE,
    })
      .addOperation(op)
      .setTimeout(180)
      .build();

    const prepared = await server.prepareTransaction(rawTx);

    return NextResponse.json({
      ok: true,
      step: 'RECEIVE_MESSAGE',
      method: usesForwarder ? 'mint_and_forward' : 'receive_message',
      amountUsdc: iris.amountUsdc,
      xdr: prepared.toXDR(),
      stellarContract: usesForwarder ? STELLAR_CCTP_FORWARDER : STELLAR_MAINNET_CCTP.messageTransmitter,
      note: usesForwarder
        ? 'Sign in Varial / Freighter to execute Circle CctpForwarder::mint_and_forward and deliver native USDC directly to your Stellar G… account.'
        : 'Sign in Varial / Freighter to execute Circle MessageTransmitter::receive_message on Stellar.',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to prepare Stellar claim transaction.';
    const alreadyMinted = /nonce.*already|already.*used|Error\(Contract,\s*#(7|10|6908)\)/i.test(msg);
    return NextResponse.json(
      {
        ok: false,
        alreadyMinted,
        error: alreadyMinted
          ? 'This Circle CCTP transfer has already been minted on Stellar.'
          : msg,
      },
      { status: alreadyMinted ? 409 : 500 }
    );
  }
}
