import 'server-only';

const STELLAR_CIRCLE_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

/** XLM that `usdcAmount` of Circle USDC buys on the Stellar exchange right now. Null when it cannot be read. */
export async function usdcToXlm(usdcAmount: number): Promise<number | null> {
  if (usdcAmount <= 0) return null;
  try {
    const res = await fetch(
      `https://horizon.stellar.org/paths/strict-send?source_asset_type=credit_alphanum4&source_asset_code=USDC` +
        `&source_asset_issuer=${STELLAR_CIRCLE_USDC_ISSUER}&source_amount=${usdcAmount.toFixed(6)}&destination_assets=native`,
      { signal: AbortSignal.timeout(6_000), cache: 'no-store' },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { _embedded?: { records?: Array<{ destination_amount?: string }> } };
    const best = Number(json._embedded?.records?.[0]?.destination_amount ?? 0);
    return best > 0 ? best : null;
  } catch {
    return null;
  }
}

/** Why a Stellar wallet could not receive this payout, or null when it can. */
export async function payoutProblem(address: string, asset: 'USDC' | 'XLM'): Promise<string | null> {
  const res = await fetch(`https://horizon.stellar.org/accounts/${address}`, {
    signal: AbortSignal.timeout(6_000),
    cache: 'no-store',
  }).catch(() => null);
  if (res?.status === 404) return 'That Stellar wallet is not active yet. Send it a little XLM first.';
  if (!res?.ok) return 'Could not check your Stellar wallet. Try again in a moment.';
  if (asset === 'XLM') return null;
  const json = (await res.json()) as { balances?: Array<{ asset_code?: string; asset_issuer?: string }> };
  const canHold = (json.balances ?? []).some((b) => b.asset_code === 'USDC' && b.asset_issuer === STELLAR_CIRCLE_USDC_ISSUER);
  return canHold ? null : 'That Stellar wallet cannot hold USDC yet. Choose XLM, or add USDC in your wallet first.';
}
