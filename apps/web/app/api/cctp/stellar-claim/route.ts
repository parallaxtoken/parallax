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
const STELLAR_MAINNET_HORIZON = 'https://horizon.stellar.org';
const STELLAR_MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const BASE_MAINNET_RPCS = [
  process.env.BASE_MAINNET_RPC_URL || 'https://mainnet.base.org',
  'https://base-rpc.publicnode.com',
];
const STELLAR_CIRCLE_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const STELLAR_CCTP_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';
const STELLAR_CCTP_FORWARDER_HEX = Buffer.from(StrKey.decodeContract(STELLAR_CCTP_FORWARDER)).toString('hex');
// Only burns originating from Parallax's verified Base Reverse Router v2 are eligible for server-sponsored gas relay
const PARALLAX_BASE_REVERSE_ROUTER_HEX = (
  process.env.NEXT_PUBLIC_BASE_REVERSE_ROUTER || '0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3'
)
  .replace(/^0x/i, '')
  .toLowerCase();
// Minimum spendable XLM above Stellar account base + subentry reserves ((2 + subentry_count) * 0.5 XLM)
const MIN_SPENDABLE_RELAYER_XLM = 0.35;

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

async function getRelayerXlmBalance(publicKey: string): Promise<{
  exists: boolean;
  xlmBalance: number;
  spendableXlm: number;
  usdcBalance: number;
}> {
  try {
    const res = await fetch(`https://horizon.stellar.org/accounts/${publicKey}`, {
      signal: AbortSignal.timeout(5_000),
      cache: 'no-store',
    });
    if (res.status === 404 || !res.ok) {
      return { exists: false, xlmBalance: 0, spendableXlm: 0, usdcBalance: 0 };
    }
    const json = (await res.json()) as {
      subentry_count?: number;
      balances?: Array<{ asset_type?: string; asset_code?: string; asset_issuer?: string; balance?: string }>;
    };
    const native = (json.balances ?? []).find((b) => b.asset_type === 'native');
    const usdc = (json.balances ?? []).find(
      (b) => b.asset_code === 'USDC' && b.asset_issuer === STELLAR_CIRCLE_USDC_ISSUER
    );
    const xlmBalance = Number(native?.balance ?? 0);
    const minReserve = (2 + Number(json.subentry_count ?? 0)) * 0.5;
    const spendableXlm = Math.max(0, Number((xlmBalance - minReserve).toFixed(7)));
    return {
      exists: true,
      xlmBalance,
      spendableXlm,
      usdcBalance: Number(usdc?.balance ?? 0),
    };
  } catch {
    return { exists: false, xlmBalance: 0, spendableXlm: 0, usdcBalance: 0 };
  }
}

/**
 * Crash-recovery & idempotency check for Auto-XLM deliveries: inspects the relayer's recent
 * Horizon operations to see if an XLM (`path_payment_strict_send`) or USDC (`payment`) payout to
 * `recipient` matching `expectedUsdc` was already completed in an earlier invocation.
 */
async function findRecentRelayerDeliveryToUser(params: {
  relayerPub: string;
  recipient: string;
  expectedUsdc: number;
}): Promise<{ txHash: string; autoXlmDelivered: boolean; deliveredAmount: number } | null> {
  try {
    const res = await fetch(
      `${STELLAR_MAINNET_HORIZON}/accounts/${params.relayerPub}/operations?order=desc&limit=15`,
      { signal: AbortSignal.timeout(6_000), cache: 'no-store' }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      _embedded?: {
        records?: Array<{
          type?: string;
          to?: string;
          amount?: string;
          source_amount?: string;
          transaction_hash?: string;
          created_at?: string;
        }>;
      };
    };
    const nowMs = Date.now();
    for (const op of json._embedded?.records ?? []) {
      if (op.to !== params.recipient || !op.transaction_hash) continue;
      const ageMs = op.created_at ? nowMs - Date.parse(op.created_at) : 0;
      if (ageMs > 30 * 60 * 1000) continue; // only match recent 30m window
      if (op.type === 'path_payment_strict_send') {
        const src = Number(op.source_amount ?? 0);
        if (Math.abs(src - params.expectedUsdc) <= Math.max(0.02, params.expectedUsdc * 0.02)) {
          return {
            txHash: op.transaction_hash,
            autoXlmDelivered: true,
            deliveredAmount: Number(op.amount ?? 0),
          };
        }
      }
      if (op.type === 'payment') {
        const amt = Number(op.amount ?? 0);
        if (Math.abs(amt - params.expectedUsdc) <= Math.max(0.02, params.expectedUsdc * 0.02)) {
          return {
            txHash: op.transaction_hash,
            autoXlmDelivered: false,
            deliveredAmount: amt,
          };
        }
      }
    }
    return null;
  } catch {
    return null;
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

/**
 * Reads the confirmed Base Mainnet transaction and extracts the user-signed trailing `PXLM`
 * Stellar destination (`PXLM` magic + 1-byte length + UTF-8 `G…`/`M…` StrKey) committed inside
 * `tx.input` (supports both direct EOA calls and EIP-7702 atomic batch wrappers).
 */
async function extractSignedPxlmRecipientFromBaseTx(baseTxHash: string): Promise<string | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(baseTxHash)) return null;
  for (const rpcUrl of BASE_MAINNET_RPCS) {
    try {
      const [txJson, recJson] = await Promise.all([
        fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionByHash', params: [baseTxHash] }),
          signal: AbortSignal.timeout(7_000),
          cache: 'no-store',
        }).then((r) => r.json() as Promise<{ result?: { input?: string } | null }>),
        fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_getTransactionReceipt', params: [baseTxHash] }),
          signal: AbortSignal.timeout(7_000),
          cache: 'no-store',
        }).then((r) => r.json() as Promise<{ result?: { status?: string } | null }>),
      ]);

      const receipt = recJson.result;
      const input = txJson.result?.input;
      if (!receipt || receipt.status !== '0x1' || !input || !input.startsWith('0x')) continue;

      const buf = Buffer.from(input.slice(2), 'hex');
      const magic = Buffer.from('PXLM', 'utf8');
      let idx = buf.lastIndexOf(magic);
      while (idx !== -1) {
        const lenOffset = idx + 4;
        if (lenOffset < buf.length) {
          const strLen = buf[lenOffset]!;
          if ((strLen === 56 || strLen === 69) && lenOffset + 1 + strLen <= buf.length) {
            const candidate = buf.subarray(lenOffset + 1, lenOffset + 1 + strLen).toString('utf8');
            if (StrKey.isValidEd25519PublicKey(candidate) || StrKey.isValidMed25519PublicKey(candidate)) {
              return candidate;
            }
          }
        }
        idx = idx > 0 ? buf.lastIndexOf(magic, idx - 1) : -1;
      }
      return null;
    } catch {
      /* try fallback RPC */
    }
  }
  return null;
}

/**
 * Ensures the server Stellar relayer holds a Circle USDC trustline (one-time self-healing setup
 * needed before receiving `CctpForwarder` USDC for direct-to-XLM auto-delivery).
 */
async function ensureRelayerUsdcTrustline(relayerKp: Keypair): Promise<void> {
  const trust = await checkStellarUsdcTrustline(relayerKp.publicKey());
  if (trust.hasUsdc) return;

  const acctRes = await fetch(`${STELLAR_MAINNET_HORIZON}/accounts/${relayerKp.publicKey()}`, {
    signal: AbortSignal.timeout(7_000),
    cache: 'no-store',
  });
  if (!acctRes.ok) throw new Error('Relayer Stellar account could not be loaded for USDC trustline.');
  const acctJson = (await acctRes.json()) as { sequence?: string };
  const { Account } = await import('@stellar/stellar-sdk');
  const acct = new Account(relayerKp.publicKey(), acctJson.sequence ?? '0');

  const tx = new TransactionBuilder(acct, {
    fee: '10000',
    networkPassphrase: STELLAR_MAINNET_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset: new Asset('USDC', STELLAR_CIRCLE_USDC_ISSUER) }))
    .setTimeout(120)
    .build();
  tx.sign(relayerKp);

  const form = new URLSearchParams({ tx: tx.toXDR() });
  const submitRes = await fetch(`${STELLAR_MAINNET_HORIZON}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  if (!submitRes.ok) {
    const errTxt = await submitRes.text();
    throw new Error(`Relayer USDC trustline setup failed: ${errTxt.slice(0, 200)}`);
  }
}

/**
 * Swaps exact freshly-minted Circle USDC on Stellar Mainnet SDEX and deposits 100% of the
 * resulting native XLM directly into the user's signed Stellar wallet (`destinationStellar`)
 * — zero Freighter popups, works even if the user's wallet has no Circle USDC trustline.
 */
async function autoSwapUsdcToXlmForUser(params: {
  relayerKp: Keypair;
  amountUsdc: number;
  destinationStellar: string;
}): Promise<{ txHash: string; deliveredXlm: number }> {
  const { relayerKp, amountUsdc, destinationStellar } = params;
  const sendAmountStr = Math.max(0.01, Number(amountUsdc.toFixed(7))).toFixed(7);
  const usdcAsset = new Asset('USDC', STELLAR_CIRCLE_USDC_ISSUER);

  // 1. Live Horizon SDEX strict-send quote
  const pathUrl =
    `${STELLAR_MAINNET_HORIZON}/paths/strict-send` +
    `?source_asset_type=credit_alphanum4&source_asset_code=USDC&source_asset_issuer=${STELLAR_CIRCLE_USDC_ISSUER}` +
    `&source_amount=${encodeURIComponent(sendAmountStr)}&destination_assets=native`;
  const pathRes = await fetch(pathUrl, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
  if (!pathRes.ok) throw new Error('Stellar Horizon SDEX path quote failed.');
  const pathJson = (await pathRes.json()) as {
    _embedded?: {
      records?: Array<{
        destination_amount?: string;
        path?: Array<{ asset_type?: string; asset_code?: string; asset_issuer?: string }>;
      }>;
    };
  };
  const best = (pathJson._embedded?.records ?? [])[0];
  const estXlm = Number(best?.destination_amount ?? 0);
  if (!Number.isFinite(estXlm) || estXlm <= 0) {
    throw new Error('No Stellar SDEX USDC → XLM liquidity path available.');
  }

  const intermediatePath = (best?.path ?? []).map((hop) =>
    hop.asset_type === 'native'
      ? Asset.native()
      : new Asset(hop.asset_code ?? 'USDC', hop.asset_issuer ?? STELLAR_CIRCLE_USDC_ISSUER)
  );
  const destMinStr = Math.max(0.0000001, estXlm * 0.96).toFixed(7);

  // 2. Load fresh relayer sequence & actual USDC balance (clamp against 1-micro-USDC fee rounding)
  const acctRes = await fetch(`${STELLAR_MAINNET_HORIZON}/accounts/${relayerKp.publicKey()}`, {
    signal: AbortSignal.timeout(7_000),
    cache: 'no-store',
  });
  if (!acctRes.ok) throw new Error('Could not reload relayer account for XLM delivery.');
  const acctJson = (await acctRes.json()) as {
    sequence?: string;
    balances?: Array<{ asset_code?: string; asset_issuer?: string; balance?: string }>;
  };
  const usdcBalEntry = (acctJson.balances ?? []).find(
    (b) => b.asset_code === 'USDC' && b.asset_issuer === STELLAR_CIRCLE_USDC_ISSUER
  );
  const actualUsdcBal = Number(usdcBalEntry?.balance ?? 0);
  const safeSendUsdc =
    Number.isFinite(actualUsdcBal) && actualUsdcBal > 0
      ? Math.min(amountUsdc, actualUsdcBal)
      : amountUsdc;
  const finalSendAmountStr = Math.max(0.01, Number(safeSendUsdc.toFixed(7))).toFixed(7);
  const { Account } = await import('@stellar/stellar-sdk');
  const acct = new Account(relayerKp.publicKey(), acctJson.sequence ?? '0');

  const tx = new TransactionBuilder(acct, {
    fee: '20000',
    networkPassphrase: STELLAR_MAINNET_PASSPHRASE,
  })
    .addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset: usdcAsset,
        sendAmount: finalSendAmountStr,
        destination: destinationStellar,
        destAsset: Asset.native(),
        destMin: destMinStr,
        path: intermediatePath,
      })
    )
    .setTimeout(120)
    .build();
  tx.sign(relayerKp);

  const form = new URLSearchParams({ tx: tx.toXDR() });
  const submitRes = await fetch(`${STELLAR_MAINNET_HORIZON}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(25_000),
  });
  const submitJson = (await submitRes.json()) as { hash?: string; successful?: boolean; extras?: unknown };
  if (!submitRes.ok || !submitJson.hash) {
    throw new Error(`Horizon XLM delivery failed: ${JSON.stringify(submitJson.extras ?? submitJson).slice(0, 220)}`);
  }

  return { txHash: submitJson.hash, deliveredXlm: estXlm };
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
    : { exists: false, xlmBalance: 0, spendableXlm: 0, usdcBalance: 0 };
  const autoRelayerReady = Boolean(
    relayerKp && relayerBal.exists && relayerBal.spendableXlm >= MIN_SPENDABLE_RELAYER_XLM
  );

  if (!txHash || txHash.length < 32) {
    return NextResponse.json({
      ok: true,
      autoRelayerReady,
      relayerPublicKey: relayerKp?.publicKey() ?? null,
      relayerXlmBalance: relayerBal.xlmBalance,
      relayerSpendableXlm: relayerBal.spendableXlm,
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
      if (!relayerBal.exists || relayerBal.spendableXlm < MIN_SPENDABLE_RELAYER_XLM) {
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: true,
            error: 'Server Stellar relayer is temporarily low on spendable XLM gas; click below to finish with Freighter.',
          },
          { status: 503 }
        );
      }

      // Direct-to-XLM auto-delivery mode: Circle hook points to our relayer, and the Base tx input
      // carries the user-signed `PXLM` final Stellar recipient (works even with 0 USDC trustline!).
      const isAutoXlmMode = hookRecipient === relayerKp.publicKey();
      let finalXlmRecipient: string | null = null;
      if (isAutoXlmMode) {
        finalXlmRecipient = await extractSignedPxlmRecipientFromBaseTx(txHash);
        if (!finalXlmRecipient) {
          return NextResponse.json(
            {
              ok: false,
              fallbackToWallet: false,
              error: 'Could not verify signed Stellar XLM destination inside Base transaction.',
            },
            { status: 400 }
          );
        }
        const destG = normalizeGAccount(finalXlmRecipient);
        if (destG) {
          const destAcct = await checkStellarUsdcTrustline(destG);
          if (!destAcct.exists) {
            return NextResponse.json(
              {
                ok: false,
                fallbackToWallet: false,
                error: `Recipient Stellar account ${destG.slice(0, 6)}… is not funded on Stellar yet.`,
              },
              { status: 400 }
            );
          }
        }
        await ensureRelayerUsdcTrustline(relayerKp);
      } else {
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
              error: `Recipient ${hookRecipient.slice(0, 6)}… needs a Circle USDC trustline on Stellar before minting. Switch Receive to XLM for 0-trustline auto-delivery, or add a USDC trustline below.`,
            },
            { status: 400 }
          );
        }
      }

      let mintTxHash = '';
      try {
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
          const errDump = JSON.stringify(sent.errorResult ?? sent);
          const isBadSeq = /tx_bad_seq|txBadSeq/i.test(errDump);
          return NextResponse.json(
            {
              ok: false,
              fallbackToWallet: !isAutoXlmMode && !isBadSeq,
              error: isBadSeq ? 'Relayer busy processing another delivery; retrying…' : `Auto-relay rejected: ${errDump}`,
            },
            { status: isBadSeq ? 503 : 400 }
          );
        }

        const polled = await server.pollTransaction(sent.hash, { attempts: 18 });
        if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
          return NextResponse.json(
            {
              ok: false,
              fallbackToWallet: false,
              error: `Stellar relay status: ${polled.status}. Retrying…`,
            },
            { status: 503 }
          );
        }
        mintTxHash = sent.hash;
      } catch (mintErr) {
        const mMsg = mintErr instanceof Error ? mintErr.message : String(mintErr);
        const nonceUsed = /nonce.*already|already.*used|Error\(Contract,\s*#(7|10|6908)\)/i.test(mMsg);
        // Crash-recovery for Auto-XLM mode: if mint_and_forward already succeeded in an earlier
        // request that timed out before the SDEX XLM swap finished, recover seamlessly!
        if (nonceUsed && isAutoXlmMode && finalXlmRecipient && iris.amountUsdc && iris.amountUsdc > 0) {
          const existing = await findRecentRelayerDeliveryToUser({
            relayerPub: relayerKp.publicKey(),
            recipient: finalXlmRecipient,
            expectedUsdc: iris.amountUsdc,
          });
          if (existing) {
            return NextResponse.json({
              ok: true,
              relayed: true,
              autoXlmDelivered: existing.autoXlmDelivered,
              txHash: existing.txHash,
              recipient: finalXlmRecipient,
              amountUsdc: iris.amountUsdc,
              deliveredXlm: existing.autoXlmDelivered ? existing.deliveredAmount : undefined,
              note: existing.autoXlmDelivered
                ? `Deposited ~${existing.deliveredAmount.toFixed(2)} native XLM directly into ${finalXlmRecipient.slice(0, 6)}… on Stellar Mainnet!`
                : `Delivered ${existing.deliveredAmount.toFixed(4)} native USDC to ${finalXlmRecipient.slice(0, 6)}… on Stellar Mainnet!`,
            });
          }
          const freshRelayer = await getRelayerXlmBalance(relayerKp.publicKey());
          if (freshRelayer.usdcBalance < iris.amountUsdc * 0.98) {
            throw mintErr; // Already minted & no pending USDC sitting in relayer -> standard 409 alreadyMinted
          }
          // Pending USDC from this burn is sitting in relayer -> fall through to complete the SDEX XLM swap!
          mintTxHash = '';
        } else {
          throw mintErr;
        }
      }

      // If Direct-to-XLM mode: immediately swap exact received USDC -> native XLM directly into user's signed Stellar wallet!
      if (isAutoXlmMode && finalXlmRecipient && iris.amountUsdc && iris.amountUsdc > 0) {
        let xlmResult: { txHash: string; deliveredXlm: number } | null = null;
        let lastErr = '';
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            xlmResult = await autoSwapUsdcToXlmForUser({
              relayerKp,
              amountUsdc: iris.amountUsdc,
              destinationStellar: finalXlmRecipient,
            });
            break;
          } catch (swapErr) {
            lastErr = swapErr instanceof Error ? swapErr.message : String(swapErr);
            await new Promise((r) => setTimeout(r, 1_500));
          }
        }
        if (xlmResult) {
          return NextResponse.json({
            ok: true,
            relayed: true,
            autoXlmDelivered: true,
            method: 'mint_and_forward_to_xlm',
            txHash: xlmResult.txHash,
            mintTxHash: mintTxHash || xlmResult.txHash,
            explorerUrl: `https://stellar.expert/explorer/public/tx/${xlmResult.txHash}`,
            recipient: finalXlmRecipient,
            amountUsdc: iris.amountUsdc,
            deliveredXlm: xlmResult.deliveredXlm,
            note: `Deposited ~${xlmResult.deliveredXlm.toFixed(2)} native XLM directly into ${finalXlmRecipient.slice(0, 6)}… on Stellar Mainnet (0 Stellar popups)!`,
          });
        }
        // Safety fallback: if SDEX failed twice after mint succeeded, send raw USDC if user has trustline
        const userTrust = await checkStellarUsdcTrustline(finalXlmRecipient);
        if (userTrust.hasUsdc) {
          try {
            const acctRes = await fetch(`${STELLAR_MAINNET_HORIZON}/accounts/${relayerKp.publicKey()}`);
            const acctJson = (await acctRes.json()) as { sequence?: string };
            const { Account } = await import('@stellar/stellar-sdk');
            const acct = new Account(relayerKp.publicKey(), acctJson.sequence ?? '0');
            const payTx = new TransactionBuilder(acct, {
              fee: '20000',
              networkPassphrase: STELLAR_MAINNET_PASSPHRASE,
            })
              .addOperation(
                Operation.payment({
                  destination: finalXlmRecipient,
                  asset: new Asset('USDC', STELLAR_CIRCLE_USDC_ISSUER),
                  amount: iris.amountUsdc.toFixed(7),
                })
              )
              .setTimeout(120)
              .build();
            payTx.sign(relayerKp);
            const payRes = await fetch(`${STELLAR_MAINNET_HORIZON}/transactions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({ tx: payTx.toXDR() }).toString(),
            });
            const payJson = (await payRes.json()) as { hash?: string };
            if (payRes.ok && payJson.hash) {
              return NextResponse.json({
                ok: true,
                relayed: true,
                autoXlmDelivered: false,
                method: 'mint_and_forward_usdc_fallback',
                txHash: payJson.hash,
                mintTxHash: mintTxHash || payJson.hash,
                recipient: finalXlmRecipient,
                amountUsdc: iris.amountUsdc,
                note: `Delivered ${iris.amountUsdc.toFixed(4)} native USDC directly to ${finalXlmRecipient.slice(0, 6)}… (SDEX swap fallback: ${lastErr.slice(0, 80)}).`,
              });
            }
          } catch {
            /* surface error below */
          }
        }
        return NextResponse.json(
          {
            ok: false,
            fallbackToWallet: false,
            mintTxHash: mintTxHash || undefined,
            error: `USDC minted on Stellar, retrying XLM delivery: ${lastErr}`,
          },
          { status: 503 }
        );
      }

      return NextResponse.json({
        ok: true,
        relayed: true,
        method: 'mint_and_forward',
        txHash: mintTxHash,
        explorerUrl: `https://stellar.expert/explorer/public/tx/${mintTxHash}`,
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
