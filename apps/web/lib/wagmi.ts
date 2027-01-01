import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { defineChain } from 'viem';
import { base, bsc } from 'wagmi/chains';
import { createConfig, http, type Config } from 'wagmi';
import { coinbaseWallet, injected } from 'wagmi/connectors';
import { ROBINHOOD_CHAIN_SPEC } from '@parallax/registry';

/** Robinhood Chain Mainnet (Arbitrum Orbit L2, Chain ID 4663) for ERC-8056 Stock Tokens. */
export const robinhoodChain = defineChain({
  id: ROBINHOOD_CHAIN_SPEC.id,
  name: ROBINHOOD_CHAIN_SPEC.name,
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: {
      http: [process.env.NEXT_PUBLIC_ROBINHOOD_RPC || ROBINHOOD_CHAIN_SPEC.rpcUrl],
    },
  },
  blockExplorers: {
    default: {
      name: 'Robinhood Chain Blockscout',
      url: ROBINHOOD_CHAIN_SPEC.explorerUrl,
    },
  },
  contracts: {
    multicall3: {
      address: ROBINHOOD_CHAIN_SPEC.multicall3,
    },
  },
});

const transports = {
  [base.id]: http(process.env.NEXT_PUBLIC_BASE_RPC || 'https://mainnet.base.org'),
  [bsc.id]: http(process.env.NEXT_PUBLIC_BSC_RPC || 'https://bsc-dataseed1.defibit.io'),
  [robinhoodChain.id]: http(process.env.NEXT_PUBLIC_ROBINHOOD_RPC || ROBINHOOD_CHAIN_SPEC.rpcUrl),
};

const serverConfig = createConfig({ chains: [base, robinhoodChain, bsc], transports, ssr: true });
let clientConfig: Config | null = null;

/**
 * Configures Base Mainnet (8453) + Robinhood Chain (4663) + BNB Chain (56) with EIP-6963
 * multi-wallet discovery (MetaMask, Rabby, Phantom EVM, Brave, OKX) and Coinbase Passkey
 * Smart Wallet (works even without an extension installed).
 */
export function getConfig(): Config {
  if (typeof window === 'undefined') return serverConfig;
  const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID?.trim();
  if (!wcProjectId || /^0+$/.test(wcProjectId)) {
    clientConfig ??= createConfig({
      chains: [base, robinhoodChain, bsc],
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
    chains: [base, robinhoodChain, bsc],
    transports,
    ssr: true,
  });
  return clientConfig;
}
