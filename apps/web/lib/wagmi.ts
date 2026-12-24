import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { base, bsc } from 'wagmi/chains';
import { createConfig, http, type Config } from 'wagmi';
import { coinbaseWallet, injected } from 'wagmi/connectors';

const transports = {
  [base.id]: http(process.env.NEXT_PUBLIC_BASE_RPC || 'https://mainnet.base.org'),
  [bsc.id]: http(process.env.NEXT_PUBLIC_BSC_RPC || 'https://bsc-dataseed1.defibit.io'),
};

const serverConfig = createConfig({ chains: [base, bsc], transports, ssr: true });
let clientConfig: Config | null = null;

/**
 * Configures Base Mainnet (8453) + BNB Chain (56) with EIP-6963 multi-wallet discovery
 * (MetaMask, Rabby, Phantom EVM, Brave, OKX) and Coinbase Smart Wallet (works even without
 * an extension installed). Automatically enables WalletConnect QR when NEXT_PUBLIC_WC_PROJECT_ID is set.
 */
export function getConfig(): Config {
  if (typeof window === 'undefined') return serverConfig;
  const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID?.trim();
  if (!wcProjectId || /^0+$/.test(wcProjectId)) {
    clientConfig ??= createConfig({
      chains: [base, bsc],
      connectors: [
        injected(),
        coinbaseWallet({ appName: 'Parallax Protocol' }),
      ],
      multiInjectedProviderDiscovery: true,
      transports,
      ssr: true,
    });
    return clientConfig;
  }
  clientConfig ??= getDefaultConfig({
    appName: 'Parallax',
    projectId: wcProjectId,
    chains: [base, bsc],
    transports,
    ssr: true,
  });
  return clientConfig;
}
