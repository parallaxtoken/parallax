import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { bsc } from 'wagmi/chains';
import { createConfig, http, type Config } from 'wagmi';
import { injected } from 'wagmi/connectors';

const transports = { [bsc.id]: http(process.env.NEXT_PUBLIC_BSC_RPC || 'https://bsc-dataseed1.defibit.io') };

const serverConfig = createConfig({ chains: [bsc], transports, ssr: true });
let clientConfig: Config | null = null;

/**
 * Only initialize WalletConnect when a real NEXT_PUBLIC_WC_PROJECT_ID is configured;
 * otherwise use lightweight injected() so pages never fire 401/403 WalletConnect requests.
 */
export function getConfig(): Config {
  if (typeof window === 'undefined') return serverConfig;
  const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID?.trim();
  if (!wcProjectId || /^0+$/.test(wcProjectId)) {
    clientConfig ??= createConfig({
      chains: [bsc],
      connectors: [injected()],
      transports,
      ssr: true,
    });
    return clientConfig;
  }
  clientConfig ??= getDefaultConfig({
    appName: 'Parallax',
    projectId: wcProjectId,
    chains: [bsc],
    transports,
    ssr: true,
  });
  return clientConfig;
}
