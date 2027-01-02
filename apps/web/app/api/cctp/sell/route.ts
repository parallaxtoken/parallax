import { NextResponse } from 'next/server';
import { ORDER_VENUE_LABELS, baseTokenFor, encodeSolanaRecipient32 } from '@parallax/registry';
import { PLAIN_ACCOUNT_ONLY, isValidStellarAddress, validateStellarAddress } from '@/lib/stellarAddress';
import { isAddress, type Address } from 'viem';
import {
  BASE_USDC,
  evmBalance,
  findSellRoute,
  isSellVenue,
  sellToken,
  sharesToRaw,
  solanaBalance,
  type SellVenue,
} from '@/lib/server/sellRoute';
import { kyberRoute } from '@/lib/server/kyber';
import { PriceBusyError, lifiQuote } from '@/lib/server/lifi';
import type { PayoutAsset } from '@/lib/server/payout';
import { marketShareUsd } from '@/lib/server/robinhood';
import { payoutProblem, usdcToXlm } from '@/lib/server/stellarPath';
import { ThinMarketError, refuseThinMarket } from '@/lib/server/thinMarket';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

/** Circle's Base to Stellar fee, rounded up. */
const BRIDGE_FEE_USD = 0.08;
/** Circle will not relay less than 1 USDC. */
const MIN_NET_USDC = 1.1;
/** Any address works for a preview quote; the real one is used when the sale is built. */
const PREVIEW_EVM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const PREVIEW_STELLAR = 'GBK7FP2FW7HYYRAPEXTTNUKCDQBUN4NAES4S2ZZXBH453Q2NCPN5D2XF';

const payoutAsset = (v: unknown): PayoutAsset => (v === 'XLM' ? 'XLM' : 'USDC');
const noRoute = (ticker: string, venue: SellVenue) =>
  `No buyer for that amount of ${ticker} on ${ORDER_VENUE_LABELS[venue]} right now. Try a larger amount, or try again shortly.`;

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, error, ...extra }, { status });

function validSender(venue: SellVenue, address: string): boolean {
  if (venue !== 'solana') return isAddress(address);
  try {
    encodeSolanaRecipient32(address);
    return true;
  } catch {
    return false;
  }
}

async function baseUsdcOut(ticker: string, shares: number | null, raw: string | null) {
  const token = baseTokenFor(ticker);
  if (!token) return null;
  const amountRaw = raw ? BigInt(raw) : BigInt(Math.floor((shares ?? 0) * 10 ** token.decimals));
  if (amountRaw <= 0n) return null;
  // Building a Base sale needs KyberSwap's small allowance, so the preview asks LI.FI first.
  const preview = await lifiQuote<{ estimate?: { toAmount?: string } }>({
    fromChain: '8453',
    toChain: '8453',
    fromToken: token.address,
    toToken: BASE_USDC,
    fromAmount: amountRaw.toString(),
    fromAddress: PREVIEW_EVM,
    slippage: '0.015',
    skipSimulation: 'true',
  }).catch(() => null);
  const out = Number(preview?.estimate?.toAmount ?? 0) || Number((await kyberRoute('base', token.address, BASE_USDC, amountRaw))?.amountOut ?? 0);
  if (!(out > 0)) return null;
  const shareUsd = await marketShareUsd(ticker);
  refuseThinMarket({
    ticker,
    venue: 'base',
    side: 'sell',
    valueIn: shareUsd ? (Number(amountRaw) / 10 ** token.decimals) * shareUsd : null,
    valueOut: out / 1e6,
  });
  return { amountRaw, usdcOut: out / 1e6 };
}

/** A known reason, in words the seller can act on. */
const known = (e: unknown) => (e instanceof ThinMarketError ? fail(422, e.message) : e instanceof PriceBusyError ? fail(429, e.message) : null);

/** Live quote for selling one stock on one network, paid out on Stellar. */
export async function GET(req: Request) {
  try {
    return await quote(req);
  } catch (e) {
    return known(e) ?? fail(502, 'No live price right now. Try again shortly.');
  }
}

async function quote(req: Request) {
  const sp = new URL(req.url).searchParams;
  const ticker = (sp.get('ticker') ?? '').trim().toUpperCase();
  const venue = sp.get('venue');
  const from = (sp.get('from') ?? '').trim();
  const raw = /^\d{1,40}$/.test(sp.get('amountRaw') ?? '') ? sp.get('amountRaw') : null;
  const shares = Number(sp.get('shares') ?? 0);
  if (!raw && !(Number.isFinite(shares) && shares > 0)) return fail(400, 'Enter an amount to sell.');

  let amountRaw: bigint;
  let usdcOut: number;
  if (venue === 'base') {
    if (!baseTokenFor(ticker)) return fail(400, `${ticker} is not listed on Base.`);
    const q = await baseUsdcOut(ticker, shares, raw);
    if (!q) return fail(503, `No buyer for ${ticker} on Base right now. Try again shortly.`);
    ({ amountRaw, usdcOut } = q);
  } else if (isSellVenue(venue)) {
    const token = sellToken(venue, ticker);
    if (!token) return fail(400, `${ticker} is not listed on ${ORDER_VENUE_LABELS[venue]}.`);
    const sender = from || (venue === 'solana' ? '' : PREVIEW_EVM);
    if (!validSender(venue, sender)) return fail(400, 'Connect the wallet that holds the stock.');
    amountRaw = raw ? BigInt(raw) : await sharesToRaw(venue, ticker, shares, token.decimals);
    if (amountRaw <= 0n) return fail(400, 'Enter an amount to sell.');
    const balance = venue === 'solana' ? ((await solanaBalance(sender, token.address))?.toString() ?? null) : null;
    const to = (sp.get('to') ?? '').trim();
    const receive = payoutAsset(sp.get('receive'));
    const route = await findSellRoute({
      venue,
      ticker,
      token: token.address,
      decimals: token.decimals,
      amountRaw,
      from: sender,
      to: isValidStellarAddress(to, PLAIN_ACCOUNT_ONLY) ? to : PREVIEW_STELLAR,
      receive,
      preview: true,
    });
    if (!route) return fail(503, noRoute(ticker, venue), { balanceRaw: balance });
    return NextResponse.json({
      ok: true,
      ticker,
      venue,
      amountRaw: amountRaw.toString(),
      balanceRaw: balance,
      feeUsd: null,
      netUsdc: receive === 'USDC' ? route.out : null,
      netXlm: receive === 'XLM' ? route.out : null,
    });
  } else {
    return fail(400, 'Unknown network.');
  }

  const netUsdc = Math.max(0, usdcOut - BRIDGE_FEE_USD);
  if (netUsdc < MIN_NET_USDC) return fail(400, 'Sell at least $1.20 worth.');
  return NextResponse.json({
    ok: true,
    ticker,
    venue,
    amountRaw: amountRaw.toString(),
    balanceRaw: null,
    feeUsd: BRIDGE_FEE_USD,
    netUsdc,
    netXlm: await usdcToXlm(netUsdc),
  });
}

/** Builds a sale on Robinhood, Binance or Solana that pays straight into the seller's Stellar wallet. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      ticker?: string;
      venue?: string;
      amountRaw?: string;
      from?: string;
      to?: string;
      receive?: string;
      minOut?: number;
    };
    const ticker = (body.ticker ?? '').trim().toUpperCase();
    const venue = body.venue;
    if (!isSellVenue(venue)) return fail(400, 'Unknown network.');
    const token = sellToken(venue, ticker);
    if (!token) return fail(400, `${ticker} is not listed on ${ORDER_VENUE_LABELS[venue]}.`);
    const from = (body.from ?? '').trim();
    const to = (body.to ?? '').trim();
    const receive = payoutAsset(body.receive);
    if (!validSender(venue, from)) return fail(400, 'Connect the wallet that holds the stock.');
    const payoutCheck = validateStellarAddress(to, {
      allowedKinds: PLAIN_ACCOUNT_ONLY,
      fieldLabel: 'Payout destination',
    });
    if (!payoutCheck.valid) return fail(400, payoutCheck.error!);
    if (!/^\d{1,40}$/.test(body.amountRaw ?? '') || BigInt(body.amountRaw!) <= 0n) return fail(400, 'Enter an amount to sell.');
    const amountRaw = BigInt(body.amountRaw!);

    const evm = venue === 'solana' ? null : venue;
    const [problem, balance] = await Promise.all([
      payoutProblem(to, receive),
      evm ? evmBalance(evm, token.address as Address, from as Address) : solanaBalance(from, token.address),
    ]);
    if (problem) return fail(400, problem);
    if (balance !== null && balance < amountRaw) return fail(400, `This wallet does not hold that much ${ticker} on ${ORDER_VENUE_LABELS[venue]}.`);
    const route = await findSellRoute({
      venue,
      ticker,
      token: token.address,
      decimals: token.decimals,
      amountRaw,
      from,
      to,
      receive,
      preview: false,
    });
    if (!route?.depositAddress) return fail(503, noRoute(ticker, venue));
    if (typeof body.minOut === 'number' && body.minOut > 0 && route.outMin < body.minOut) {
      return fail(409, `The price moved: this sale could pay as little as ${route.outMin.toFixed(2)} ${receive}. Lower your minimum or try again.`);
    }
    return NextResponse.json({
      ok: true,
      calls: route.calls,
      solanaTransaction: route.solanaTransaction,
      depositAddress: route.depositAddress,
      out: route.out,
      outMin: route.outMin,
    });
  } catch (e) {
    return known(e) ?? fail(502, e instanceof Error ? e.message.split('\n')[0]! : 'Could not prepare the sale.');
  }
}
