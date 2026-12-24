import { NextResponse } from 'next/server';
import { encodeEvmRecipient32, encodeSolanaRecipient32 } from '@parallax/registry';

export const dynamic = 'force-dynamic';

/**
 * Xebra-style destination wallet validator (/api/recipient).
 * Validates EVM (Base / BSC / X Layer) and Solana addresses BEFORE the user signs a Stellar burn,
 * checking whether a Solana wallet already has a USDC Associated Token Account (ATA) or needs creation.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const network = (searchParams.get('network') || '').toLowerCase();
  const address = (searchParams.get('address') || '').trim();

  if (!address) {
    return NextResponse.json({ valid: false, error: 'Paste a destination wallet address.' }, { status: 400 });
  }

  if (network === 'base' || network === 'bsc' || network === 'xlayer') {
    try {
      encodeEvmRecipient32(address);
      const isZero = /^0x0{40}$/i.test(address);
      if (isZero) {
        return NextResponse.json({ valid: false, error: 'Zero address (0x000...000) is not allowed.' });
      }
      return NextResponse.json({
        valid: true,
        network,
        kind: 'evm',
        address,
        recipientState: 'ready',
        note: `Valid ${network.toUpperCase()} EVM wallet address. Stocks/USDC will settle directly to your non-custodial wallet.`,
      });
    } catch (e) {
      return NextResponse.json({
        valid: false,
        network,
        kind: 'evm',
        error: e instanceof Error ? e.message : 'Invalid EVM address (expected 0x + 40 hex chars).',
      });
    }
  }

  if (network === 'solana') {
    try {
      encodeSolanaRecipient32(address);
      // Optionally check Solana RPC for existing USDC ATA (non-blocking if public RPC throttles)
      let solRpcNote =
        'Valid 32-byte Solana wallet address. Circle CCTP V2 will deliver to your Solana USDC token account for Jupiter xStocks settlement.';
      let hasUsdcAccount: 'exists' | 'missing' | 'unknown' = 'unknown';

      let usdcTokenAccount: string | null = null;
      const solRpc = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
      try {
        const rpcRes = await fetch(solRpc, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getTokenAccountsByOwner',
            params: [
              address,
              { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
              { encoding: 'jsonParsed' },
            ],
          }),
          signal: AbortSignal.timeout(4_500),
        });
        if (rpcRes.ok) {
          const parsed = (await rpcRes.json()) as {
            result?: { value?: Array<{ pubkey?: string }> };
          };
          if (Array.isArray(parsed.result?.value)) {
            hasUsdcAccount = parsed.result.value.length > 0 ? 'exists' : 'missing';
            usdcTokenAccount = parsed.result.value[0]?.pubkey ?? null;
            solRpcNote =
              hasUsdcAccount === 'exists'
                ? `Verified Solana wallet — USDC ATA ready (${usdcTokenAccount ? `${usdcTokenAccount.slice(0, 6)}…${usdcTokenAccount.slice(-4)}` : 'detected'}, lowest forward fee).`
                : 'Valid Solana wallet (first-time USDC recipient — Circle CCTP V2 ATA account-creation hook applies).';
          }
        }
      } catch {
        hasUsdcAccount = 'unknown';
      }

      return NextResponse.json({
        valid: true,
        network: 'solana',
        kind: 'solana',
        address,
        usdcTokenAccount,
        recipientState: hasUsdcAccount,
        note: solRpcNote,
      });
    } catch (e) {
      return NextResponse.json({
        valid: false,
        network: 'solana',
        kind: 'solana',
        error: e instanceof Error ? e.message : 'Invalid Solana Base58 wallet address.',
      });
    }
  }

  return NextResponse.json(
    { valid: false, error: `Unsupported cross-chain destination network "${network}".` },
    { status: 400 }
  );
}
