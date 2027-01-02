import { NextResponse } from 'next/server';
import {
  FLAGSHIP_STOCK_TICKERS,
  SOLANA_VERIFIED_STOCKS,
  encodeEvmRecipient32,
  encodeSolanaRecipient32,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { validateStellarAddress } from '@/lib/stellarAddress';

export const dynamic = 'force-dynamic';

/**
 * Xebra-style destination wallet validator (/api/recipient).
 * Validates EVM (Base / BSC), Solana, and Stellar addresses BEFORE the user signs a burn,
 * verifying Solana USDC Associated Token Account (ATA) + optional stock Token-2022 ATA.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const network = (searchParams.get('network') || '').toLowerCase();
  const address = (searchParams.get('address') || '').trim();
  const rawTicker = (searchParams.get('ticker') || '').trim().toUpperCase();

  if (!address) {
    return NextResponse.json({ valid: false, error: 'Paste a destination wallet address.' }, { status: 400 });
  }

  if (network === 'stellar') {
    const check = validateStellarAddress(address, { fieldLabel: 'Stellar recipient address' });
    return NextResponse.json({
      valid: check.valid,
      network: 'stellar',
      kind: 'stellar',
      addressKind: check.kind,
      address: check.address,
      recipientState: check.valid ? 'ready' : 'invalid',
      ...(check.valid
        ? { note: 'Valid Stellar G… / M… / C… / W… address for Circle CctpForwarder delivery.' }
        : { error: check.error }),
    });
  }

  if (network === 'base' || network === 'bsc' || network === 'xlayer' || network === 'robinhood') {
    try {
      encodeEvmRecipient32(address);
      const isZero = /^0x0{40}$/i.test(address);
      if (isZero) {
        return NextResponse.json({ valid: false, error: 'Zero address (0x000...000) is not allowed.' });
      }
      const label = network === 'robinhood' ? 'ROBINHOOD CHAIN (4663)' : network.toUpperCase();
      return NextResponse.json({
        valid: true,
        network,
        kind: 'evm',
        address,
        recipientState: 'ready',
        note: `Valid ${label} EVM wallet address. Stocks/USDC will settle directly to your non-custodial wallet.`,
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
      let solRpcNote =
        'Valid 32-byte Solana wallet address. Circle CCTP V2 delivers to your Solana USDC token account.';
      let hasUsdcAccount: 'exists' | 'missing' | 'unknown' = 'unknown';
      let usdcTokenAccount: string | null = null;
      let hasStockAccount: 'exists' | 'missing' | 'unknown' = 'unknown';
      let stockTokenAccount: string | null = null;

      const stockSpec = (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)
        ? SOLANA_VERIFIED_STOCKS[rawTicker as FlagshipStockTicker]
        : null;

      const solRpc = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
      const queryTokenAcc = async (mint: string): Promise<string[] | null> => {
        try {
          const rpcRes = await fetch(solRpc, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'getTokenAccountsByOwner',
              params: [address, { mint }, { encoding: 'jsonParsed' }],
            }),
            signal: AbortSignal.timeout(4_500),
          });
          if (!rpcRes.ok) return null;
          const parsed = (await rpcRes.json()) as {
            result?: { value?: Array<{ pubkey?: string }> };
          };
          if (!Array.isArray(parsed.result?.value)) return null;
          return parsed.result.value.map((x) => x.pubkey).filter((x): x is string => Boolean(x));
        } catch {
          return null;
        }
      };

      const [usdcList, stockList] = await Promise.all([
        queryTokenAcc('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
        stockSpec ? queryTokenAcc(stockSpec.mint) : Promise.resolve(null),
      ]);

      if (usdcList !== null) {
        hasUsdcAccount = usdcList.length > 0 ? 'exists' : 'missing';
        usdcTokenAccount = usdcList[0] ?? null;
        solRpcNote =
          hasUsdcAccount === 'exists'
            ? `Verified Solana wallet — USDC ATA ready (${usdcTokenAccount!.slice(0, 6)}…${usdcTokenAccount!.slice(-4)}).`
            : 'Solana wallet has no USDC token account yet. Open/fund USDC once in Phantom before direct Solana CCTP delivery.';
      }
      if (stockList !== null && stockSpec) {
        hasStockAccount = stockList.length > 0 ? 'exists' : 'missing';
        stockTokenAccount = stockList[0] ?? null;
        if (hasStockAccount === 'missing' && hasUsdcAccount === 'exists') {
          solRpcNote = `USDC ATA ready (${usdcTokenAccount!.slice(0, 6)}…). No ${stockSpec.symbol} ATA yet — USDC will deliver directly to your Phantom wallet for 1-click Jupiter swap.`;
        }
      }

      return NextResponse.json({
        valid: true,
        network: 'solana',
        kind: 'solana',
        address,
        usdcTokenAccount,
        stockTokenAccount,
        hasStockAccount,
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
