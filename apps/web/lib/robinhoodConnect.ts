/**
 * Phase 3: Robinhood Connect Fiat / Buying-Power On-Ramp Helper.
 *
 * Robinhood Connect lets verified Robinhood users move cash buying power ($0 platform fee)
 * or bank/debit funds directly into their self-custody wallet without redoing KYC.
 * Activates automatically once `NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID` is configured
 * after partner onboarding at https://robinhood.com/connect.
 */

export interface RobinhoodConnectUrlParams {
  walletAddress: string;
  assetCode?: 'USDC' | 'ETH' | 'XLM';
  network?: 'BASE' | 'STELLAR' | 'ETHEREUM' | 'ARBITRUM';
  fiatAmount?: number;
  redirectUrl?: string;
}

export function getRobinhoodConnectAppId(): string | null {
  const id = (process.env.NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID ?? '').trim();
  return id.length > 0 ? id : null;
}

export function isRobinhoodConnectConfigured(): boolean {
  return getRobinhoodConnectAppId() !== null;
}

/**
 * Builds the official Robinhood Connect on-ramp checkout URL for a user's self-custody wallet.
 * Returns `null` when partner `NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID` is not yet configured.
 */
export function buildRobinhoodConnectUrl(params: RobinhoodConnectUrlParams): string | null {
  const appId = getRobinhoodConnectAppId();
  if (!appId || !params.walletAddress.trim()) return null;

  const url = new URL('https://applink.robinhood.com/u/connect');
  url.searchParams.set('applicationId', appId);
  url.searchParams.set('walletAddress', params.walletAddress.trim());
  url.searchParams.set('supportedAssets', params.assetCode ?? 'USDC');
  url.searchParams.set('supportedNetworks', params.network ?? 'BASE');
  url.searchParams.set('offRamp', 'false');
  if (params.fiatAmount && Number.isFinite(params.fiatAmount) && params.fiatAmount > 0) {
    url.searchParams.set('fiatAmount', String(Math.round(params.fiatAmount)));
  }
  if (params.redirectUrl) {
    url.searchParams.set('redirectUrl', params.redirectUrl);
  }
  return url.toString();
}
