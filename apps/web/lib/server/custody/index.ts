export * from './adapter';
export * from './dinari';
export * from './receipt';

import { DinariSandboxAdapter } from './dinari';
import type { CustodyConversionAdapter } from './adapter';

let cachedAdapter: CustodyConversionAdapter | null = null;

/** Returns the active custody conversion adapter (Dinari Sandbox by default; KYC deferred). */
export function getDefaultCustodyAdapter(): CustodyConversionAdapter {
  if (!cachedAdapter) {
    cachedAdapter = new DinariSandboxAdapter();
  }
  return cachedAdapter;
}
