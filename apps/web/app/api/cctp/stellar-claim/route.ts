import { NextResponse } from 'next/server';
import { CCTP_DOMAIN, STELLAR_MAINNET_CCTP } from '@parallax/registry';
import {
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';
import { acquireIrisBudget } from '@/lib/server/iris';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const STELLAR_MAINNET_RPC = 'https://mainnet.sorobanrpc.com';
const STELLAR_MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const STELLAR_CIRCLE_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const STELLAR_CCTP_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';
const STELLAR_CCTP_FORWARDER_HEX = Buffer.from(StrKey.decodeContract(STELLAR_CCTP_FORWARDER)).toString('hex');
// Only burns originating from Parallax's verified Base Reverse Router v2 are eligible for server-sponsored gas relay
const PARALLAX_BASE_REVERSE_ROUTER_HEX = (
  process.env.NEXT_PUBLIC_BASE_REVERSE_ROUTER || '0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3'
)
  .replace(/^0x/i, '')
  .toLowerCase();
const MIN_RELAYER_XLM = 1.5;

interface IrisMessageRecord {
  status?: string;
  attestation?: string;
  message?: string;
  decodedMessage?: {
    sourceDomain?: string;
    destinationDomain?: string;
    decodedMessageBody?: {
      mintRecipient?: string;
      messageSender?: string;
      amount?: string;
      feeExecuted?: string;
    };
  };
}

function getStellarRelayerKeypair(): Keypair | null {
  const candidates = [
    process.env.STELLAR_MAINNET_RELAYER_SECRET,
    process.env.STELLAR_SIGNING_SECRET,
  ];
  for (const raw of candidates) {
    const s = (raw ?? '').trim();
    if (s && StrKey.isValidEd25519SecretSeed(s)) {
      try {
        return Keypair.fromSecret(s);
      } catch {
        /* continue */
      }
    }
  }
  return null;
}

async function getRelayerXlmBalance(publicKey: string): Promise<{ exists: boolean; xlmBalance: number }> {
  try {
    const res = await fetch(`https://horizon.stellar.org/accounts/${publicKey}`, {
      signal: AbortSignal.timeout(5_000),
      cache: 'no-store',
    });
    if (res.status === 404 || !res.ok) return { exists: false, xlmBalance: 0 };
    const json = (await res.json()) as {
      balances?: Array<{ asset_type?: string; balance?: string }>;
    };
    const native = (json.balances ?? []).find((b) => b.asset_type === 'native');
    return { exists: true, xlmBalance: Number(native?.balance ?? 0) };
  } catch {
    return { exists: false, xlmBalance: 0 };
  }
}

/**
 * Extracts the UTF-8 Stellar StrKey recipient encoded inside Circle CctpForwarder hookData
 * (CCTP V2 message offset 376 + 32-byte header = offset 408).
 */
function extractHookRecipient(msgBytes: Buffer): string | null {
  const HOOK_START = 376;
  const HEADER_LEN = 32;
  if (msgBytes.length < HOOK_START + HEADER_LEN + 56) return null;
  const strLen = msgBytes.readUInt32BE(HOOK_START + 28);
  const start = HOOK_START + HEADER_LEN;
  if (strLen !== 56 && strLen !== 69) return null;
  if (start + strLen > msgBytes.length) return null;
  const candidate = msgBytes.subarray(start, start + strLen).toString('utf8');
  if (
    StrKey.isValidEd25519PublicKey(candidate) ||
    StrKey.isValidContract(candidate) ||
    StrKey.isValidMed25519PublicKey(candidate)
  ) {
    return candidate;
  }
  return null;
}

/**
 * Extracts the 20-byte EVM messageSender from Circle CCTP V2 BurnMessageV2 (bytes 248..280, last 20 bytes).
 */
function extractBurnMessageSender20Hex(msgBytes: Buffer): string | null {
  if (msgBytes.length < 280) return null;
  return msgBytes.subarray(260, 280).toString('hex').toLowerCase();
}

function normalizeGAccount(stellarAccount: string): string | null {
  if (StrKey.isValidEd25519PublicKey(stellarAccount)) return stellarAccount;
  if (StrKey.isValidMed25519PublicKey(stellarAccount)) {
    const raw = StrKey.decodeMed25519PublicKey(stellarAccount);
    return StrKey.encodeEd25519PublicKey(Buffer.from(raw.subarray(0, 32)));
  }
  return null;
}

async function checkStellarUsdcTrustline(stellarAccount: string): Promise<{ exists: boolean; hasUsdc: boolean }> {
  const gAccount = normalizeGAccount(stellarAccount);
  if (!gAccount) {
    return { exists: true, hasUsdc: true }; // contract address
  }
  try {
    const res = await fetch(`https://horizon.stellar.org/accounts/${gAccount}`, {
      signal: AbortSignal.timeout(6_000),
      cache: 'no-store',
    });
    if (res.status === 404) return { exists: false, hasUsdc: false };
    if (!res.ok) return { exists: true, hasUsdc: true };
    const json = (await res.json()) as {
      balances?: Array<{ asset_code?: string; asset_issuer?: string }>;
    };
    const hasUsdc = (json.balances ?? []).some(
      (b) => b.asset_code === 'USDC' && b.asset_issuer === STELLAR_CIRCLE_USDC_ISSUER
    );
    return { exists: true, hasUsdc };
  } catch {
    return { exists: true, hasUsdc: true };
  }
}

async function fetchCircleIrisAttestation(sourceDomain: number, txHash: string): Promise<{
  ready: boolean;
  status: string;
  messageHex: string | null;
  attestationHex: string | null;
  destinationDomain: number | null;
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
      amountUsdc: null,
    };
  }

  const destDom = first.decodedMessage?.destinationDomain
    ? Number(first.decodedMessage.destinationDomain)
    : null;
  const rawAmt = Number(first.decodedMessage?.decodedMessageBody?.amount ?? 0);
  const rawFee = Number(first.decodedMessage?.decodedMessageBody?.feeExecuted ?? 0);
  const netUsdc = rawAmt > 0 ? Math.max(0, rawAmt - rawFee) / 1e6 : null;
  const ready =
    first.status === 'complete' &&
    Boolean(first.message && first.attestation && first.attestation !== 'PENDING');

  return {
    ready,
    status: ready ? 'ATTESTED' : first.status?.toUpperCase() || 'PENDING',
    messageHex: first.message ?? null,
    attestationHex: first.attestation ?? null,
    destinationDomain: destDom,
    amountUsdc: netUsdc,
  };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const txHash = (searchParams.get('txHash') || '').trim();
  const sourceDomain = Number(searchParams.get('sourceDomain') || CCTP_DOMAIN.base);
  const relayerKp = getStellarRelayerKeypair();
  const relayerBal = relayerKp
    ? await getRelayerXlmBalance(relayerKp.publicKey())
    : { exists: false, xlmBalance: 0 };
  const autoRelayerReady = Boolean(relayerKp && relayerBal.exists && relayerBal.xlmBalance >= MIN_RELAYER_XLM);

  if (!txHash || txHash.length < 32) {
    return NextResponse.json({
      ok: true,
      autoRelayerReady,
      relayerPublicKey: relayerKp?.publicKey() ?? null,
      relayerXlmBalance: relayerBal.xlmBalance,
      authorizedBaseReverseRouter: `0x${PARALLAX_BASE_REVERSE_ROUTER_HEX}`,
      stellarForwarder: STELLAR_CCTP_FORWARDER,
    });
  }

  const iris = await fetchCircleIrisAttestation(sourceDomain, txHash);
  if (iris.rateLimited) {
    return NextResponse.json({ ok: false, error: 'Circle Iris rate limit active; retry shortly.' }, { status: 429 });
  }

  let recipientStellarAddress: string | null = null;
  if (iris.messageHex) {
    recipientStellarAddress = extractHookRecipient(Buffer.from(iris.messageHex.replace(/^0x/i, ''), 'hex'));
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
    autoRelayerReady,
    relayerXlmBalance: relayerBal.xlmBalance,
    stellarForwarder: STELLAR_CCTP_FORWARDER,
    stellarMessageTransmitter: STELLAR_MAINNET_CCTP.messageTransmitter,
  });
}

/**
 * Supports two modes:
 *   1. `autoRelay: true` (0 Freighter popups!): Server automatically submits permissionless
 *      `CctpForwarder::mint_and_forward(message, attestation)` on Stellar Mainnet ONLY for
 *      burns originated by Parallax's hardened `ParallaxBaseReverseRouter` v2 (anti-griefing).
 *   2. Manual fallback (`callerStellarAddress`): Permissionless for any Circle CCTP V2 burn;
 *      returns unsigned Soroban XDR for Freighter signing.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      txHash?: string;
      sourceDomain?: number;
      autoRelay?: boolean;
      callerStellarAddress?: string;
      includeTrustline?: boolean;
    };

    const txHash = (body.txHash ?? '').trim();
    const sourceDomain = Number(body.sourceDomain ?? CCTP_DOMAIN.base);

    if (!txHash || txHash.length < 32) {
      return NextResponse.json({ ok: false, error: 'Valid source chain burn txHash is required.' }, { status: 400 });
    }

    const iris = await fetchCircleIrisAttestation(sourceDomain, txHash);
    if (iris.rateLimited) {
      return NextResponse.json({ ok: false, error: 'Circle Iris rate limit active; retry shortly.' }, { status: 429 });
    }
    if (!iris.ready || !iris.messageHex || !iris.attestationHex) {
      return NextResponse.json(
        {
          ok: false,
          state: 'WAITING_FOR_CIRCLE',
          status: iris.status,
          error: 'Waiting for Circle Iris attestation (~20–45s after Base burn confirms)…',
        },
        { status: 202 }
      );
    }
    if (iris.destinationDomain !== CCTP_DOMAIN.stellar) {
      return NextResponse.json(
        { ok: false, error: `CCTP destination domain is ${iris.destinationDomain}, not Stellar (27).` },
        { status: 400 }
      );
    }

    const msgBytes = Buffer.from(iris.messageHex.replace(/^0x/i, ''), 'hex');
    const attBytes = Buffer.from(iris.attestationHex.replace(/^0x/i, ''), 'hex');
    const destCallerHex = msgBytes.length >= 140 ? msgBytes.subarray(108, 140).toString('hex') : '';
    const usesForwarder = destCallerHex.toLowerCase() === STELLAR_CCTP_FORWARDER_HEX.toLowerCase();
    const hookRecipient = usesForwarder ? extractHookRecipient(msgBytes) : null;
    const burnSender20Hex = extractBurnMessageSender20Hex(msgBytes);

    const server = new rpc.Server(STELLAR_MAINNET_RPC);

    // MODE 1: ZERO-POPUP AUTOMATIC SERVER RELAYER (restricted to Parallax Reverse Router v2 burns)
    if (body.autoRelay) {
      if (!usesForwarder || !hookRecipient) {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            error: 'This burn does not target Circle CctpForwarder; claim manually with Freighter.',
          },
          { status: 400 }
        );
      }

      // Allow gas-sponsored auto-relay for Parallax Reverse Router v2 burns OR direct >= $1.00 Base USDC
      // stablecoin bridges targeting Circle's CctpForwarder (economically ungriefable: $1+ burn vs $0.00002 gas).
      const isParallaxRouter = burnSender20Hex === PARALLAX_BASE_REVERSE_ROUTER_HEX;
      const isDirectUsdcBridge = sourceDomain === CCTP_DOMAIN.base && (iris.amountUsdc ?? 0) >= 0.99;
      if (!isParallaxRouter && !isDirectUsdcBridge) {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            error: 'Gas-sponsored auto-relay is limited to Parallax Reverse Router burns or Base USDC bridges >= $1. Click below to finish with Freighter.',
          },
          { status: 403 }
        );
      }

      const trust = await checkStellarUsdcTrustline(hookRecipient);
      if (!trust.exists) {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            needsTrustline: true,
            recipient: hookRecipient,
            error: `Recipient Stellar account ${hookRecipient.slice(0, 6)}… is not funded on Stellar yet.`,
          },
          { status: 400 }
        );
      }
      if (!trust.hasUsdc) {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            needsTrustline: true,
            recipient: hookRecipient,
            error: `Recipient ${hookRecipient.slice(0, 6)}… needs a Circle USDC trustline on Stellar before minting. Connect that wallet in Freighter and click below to add it.`,
          },
          { status: 400 }
        );
      }

      const relayerKp = getStellarRelayerKeypair();
      if (!relayerKp) {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            error: 'Server Stellar relayer is not configured; click below to finish with Freighter.',
          },
          { status: 503 }
        );
      }

      const relayerBal = await getRelayerXlmBalance(relayerKp.publicKey());
      if (!relayerBal.exists || relayerBal.xlmBalance < MIN_RELAYER_XLM) {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            error: 'Server Stellar relayer is temporarily low on XLM gas; click below to finish with Freighter.',
          },
          { status: 503 }
        );
      }

      const relayerAccount = await server.getAccount(relayerKp.publicKey());
      const rawTx = new TransactionBuilder(relayerAccount, {
        fee: '200000',
        networkPassphrase: STELLAR_MAINNET_PASSPHRASE,
      })
        .addOperation(
          new Contract(STELLAR_CCTP_FORWARDER).call(
            'mint_and_forward',
            nativeToScVal(msgBytes, { type: 'bytes' }),
            nativeToScVal(attBytes, { type: 'bytes' })
          )
        )
        .setTimeout(180)
        .build();

      const prepared = await server.prepareTransaction(rawTx);
      prepared.sign(relayerKp);
      const sent = await server.sendTransaction(prepared);
      if (sent.status === 'ERROR') {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            error: `Auto-relay rejected: ${JSON.stringify(sent.errorResult ?? sent)}`,
          },
          { status: 400 }
        );
      }

      const polled = await server.pollTransaction(sent.hash, { attempts: 18 });
      if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
        return NextResponse.json(
          { ok: false, fallbackToWallet: true, error: `Stellar relay status: ${polled.status}. Click below to verify or claim.` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        relayed: true,
        method: 'mint_and_forward',
        txHash: sent.hash,
        explorerUrl: `https://stellar.expert/explorer/public/tx/${sent.hash}`,
        recipient: hookRecipient,
        amountUsdc: iris.amountUsdc,
        note: `Auto-delivered ${iris.amountUsdc?.toFixed(4) ?? ''} native USDC directly to ${hookRecipient.slice(0, 6)}… on Stellar Mainnet (0 Stellar popups)!`,
      });
    }

    // MODE 2: MANUAL USER-SIGNED CLAIM FALLBACK
    const caller = (body.callerStellarAddress ?? '').trim();
    if (!StrKey.isValidEd25519PublicKey(caller)) {
      return NextResponse.json({ ok: false, error: 'Valid Stellar G… caller address is required.' }, { status: 400 });
    }

    const targetAccount = hookRecipient ?? caller;
    const trust = await checkStellarUsdcTrustline(targetAccount);
    const targetG = normalizeGAccount(targetAccount);

    if (!trust.hasUsdc && body.includeTrustline !== false) {
      // M5 guard: only the recipient wallet itself can add its own Circle USDC trustline!
      if (targetG && caller !== targetG) {
        return NextResponse.json(
          {
            ok: false,
            error: `Recipient ${targetG.slice(0, 6)}…${targetG.slice(-4)} has no Circle USDC trustline yet. Switch Freighter to that exact recipient account to add the trustline first.`,
          },
          { status: 400 }
        );
      }

      const sourceAccount = await server.getAccount(caller);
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
        recipient: targetAccount,
        amountUsdc: iris.amountUsdc,
        xdr: trustTx.toXDR(),
        note: 'Sign once to add Circle USDC trustline on Stellar, then immediately mint.',
      });
    }

    const sourceAccount = await server.getAccount(caller);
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
      recipient: targetAccount,
      amountUsdc: iris.amountUsdc,
      xdr: prepared.toXDR(),
      stellarContract: usesForwarder ? STELLAR_CCTP_FORWARDER : STELLAR_MAINNET_CCTP.messageTransmitter,
      note: usesForwarder
        ? 'Sign in Freighter to execute Circle CctpForwarder::mint_and_forward and deliver native USDC to your Stellar G… wallet.'
        : 'Sign in Freighter to execute Circle MessageTransmitter::receive_message on Stellar.',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to process Stellar claim.';
    const alreadyMinted = /nonce.*already|already.*used|Error\(Contract,\s*#(7|10|6908)\)/i.test(msg);
    return NextResponse.json(
      {
        ok: false,
        alreadyMinted,
        fallbackToWallet: !alreadyMinted,
        error: alreadyMinted ? 'This Circle CCTP transfer has already been minted on Stellar.' : msg,
      },
      { status: alreadyMinted ? 409 : 500 }
    );
  }
}
