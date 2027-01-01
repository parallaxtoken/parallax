import { isRobinhoodJurisdictionRestricted } from '@parallax/registry';

/**
 * Server-side gate for Robinhood Stock Token delivery, based on the edge geo header.
 * On Vercel a missing header is treated as restricted; local development has no header.
 */
export function isRobinhoodBlocked(headers: Headers, onVercel = Boolean(process.env.VERCEL)): boolean {
  const country = (headers.get('x-vercel-ip-country') || '').trim();
  return country ? isRobinhoodJurisdictionRestricted(country) : onVercel;
}
