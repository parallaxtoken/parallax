import { NextResponse } from 'next/server';
import {
  OWNER_ACTIONS,
  STELLAR_ACCOUNT,
  buildOwnerTx,
  ownerOverview,
  type OwnerAction,
} from '@/lib/server/agentVault/vault';

export const dynamic = 'force-dynamic';

/**
 * Parallax Agent vault, Stellar Testnet.
 *
 * GET  ?owner=G...&agents=G...,G...  the owner's rules, plans, pending orders and receipts.
 * POST { action, owner, ... }        an unsigned transaction for the owner's own wallet.
 *
 * This route holds no key and never signs or submits.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const owner = (url.searchParams.get('owner') ?? '').trim();
  if (!STELLAR_ACCOUNT.test(owner)) {
    return NextResponse.json({ error: 'owner must be a Stellar G... address' }, { status: 400 });
  }
  const agents = (url.searchParams.get('agents') ?? '')
    .split(',')
    .map((a) => a.trim())
    .filter((a) => STELLAR_ACCOUNT.test(a) && a !== owner)
    .slice(0, 20);
  try {
    return NextResponse.json(await ownerOverview(owner, agents), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: `Stellar Testnet did not answer: ${(e as Error).message}` }, { status: 502 });
  }
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a JSON body.' }, { status: 400 });
  }
  const action = String(body.action ?? '') as OwnerAction;
  if (!OWNER_ACTIONS.includes(action)) {
    return NextResponse.json({ error: `action must be one of ${OWNER_ACTIONS.join(', ')}` }, { status: 400 });
  }
  try {
    return NextResponse.json(await buildOwnerTx(action, body));
  } catch (e) {
    const err = e as Error & { refused?: boolean };
    return NextResponse.json({ error: err.message }, { status: err.refused ? 409 : 400 });
  }
}
