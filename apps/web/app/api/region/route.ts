import { NextResponse } from 'next/server';
import {
  ROBINHOOD_CHAIN_SPEC,
  ROBINHOOD_RESTRICTED_COUNTRIES,
  ROBINHOOD_RHJ_DISCLOSURE,
  isRobinhoodJurisdictionRestricted,
} from '@parallax/registry';

export const dynamic = 'force-dynamic';

/**
 * Phase 3: Regional eligibility differentiation using Vercel's built-in `x-vercel-ip-country`
 * edge header ($0 cost). Separates globally viewable equity reference data from restricted
 * Stock Token execution (US, UK, CA, CH, AE, sanctioned regions per RHJ Reg S / FSMA Section 21).
 */
export async function GET(req: Request) {
  const country = (
    req.headers.get('x-vercel-ip-country') ||
    req.headers.get('cf-ipcountry') ||
    ''
  )
    .trim()
    .toUpperCase() || null;
  const region = (req.headers.get('x-vercel-ip-country-region') || '').trim() || null;

  const restricted = isRobinhoodJurisdictionRestricted(country);

  return NextResponse.json({
    ok: true,
    country,
    region,
    readOnlyBenchmarkAllowed: true,
    robinhoodStockTokenEligible: !restricted,
    restrictedReason: restricted
      ? `Robinhood Stock Tokens (issued by Robinhood Assets (Jersey) Limited) are not offered or sold in ${country}. Live ERC-8056 price comparison remains available in read-only mode.`
      : null,
    restrictedCountries: Array.from(ROBINHOOD_RESTRICTED_COUNTRIES),
    prospectusUrl: ROBINHOOD_CHAIN_SPEC.prospectusUrl,
    disclosure: ROBINHOOD_RHJ_DISCLOSURE,
  });
}
