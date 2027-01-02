import {
  STELLAR_MAINNET,
  STELLAR_MAINNET_CCTP,
  STELLAR_TESTNET,
} from '@parallax/registry';

export type StellarNetworkMode = 'mainnet' | 'testnet';

/**
 * Live Stellar Testnet ParallaxCctpEntry v2 sandbox and MockAquariusPool
 * deployed for Protocol 30 ("Bell") end-to-end testing (listed in AGENTS.md).
 */
export const STELLAR_TESTNET_SANDBOX_CCTP_ENTRY_ID =
  'CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA';
export const STELLAR_TESTNET_MOCK_AQUARIUS_POOL_ID =
  'CAOZQB7HVMRDPBAKKGC3ASCZLXZZYLTZU6JYMMQDRCJWGTDCFNMMOVGA';

/** Pinned Stellar Mainnet Aquarius XLM/USDC pool (listed in AGENTS.md). */
export const STELLAR_MAINNET_AQUARIUS_POOL_ID =
  'CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE';

/** Every known Stellar Mainnet contract ID that Testnet mode must never reach. */
export const STELLAR_MAINNET_CONTRACT_IDS: ReadonlySet<string> = new Set(
  [
    STELLAR_MAINNET.parallaxCctpEntryContractId,
    STELLAR_MAINNET.parallaxRouterContractId,
    STELLAR_MAINNET.usdcContractId,
    STELLAR_MAINNET.nativeXlmContractId,
    STELLAR_MAINNET_CCTP.tokenMessengerMinter,
    STELLAR_MAINNET_CCTP.messageTransmitter,
    STELLAR_MAINNET_CCTP.cctpForwarder,
    STELLAR_MAINNET_CCTP.usdcSac,
    STELLAR_MAINNET_AQUARIUS_POOL_ID,
  ].filter((id): id is string => Boolean(id)),
);

export interface BuyPageNetworkEnv {
  NEXT_PUBLIC_STELLAR_NETWORK?: string;
  NEXT_PUBLIC_STELLAR_RPC_URL?: string;
  NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE?: string;
  NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID?: string;
}

export interface BuyPageNetworkConfig {
  mode: StellarNetworkMode;
  isTestnet: boolean;
  label: 'Mainnet' | 'Testnet';
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
  cctpEntryContractId: string;
  xlmSwapPoolContractId: string;
  explorerTxBaseUrl: string;
}

export function buildStellarExplorerTxUrl(
  mode: StellarNetworkMode,
  txHash: string,
): string {
  const segment = mode === 'mainnet' ? 'public' : 'testnet';
  return `https://stellar.expert/explorer/${segment}/tx/${txHash}`;
}

function readDefaultEnv(): BuyPageNetworkEnv {
  return {
    NEXT_PUBLIC_STELLAR_NETWORK: process.env.NEXT_PUBLIC_STELLAR_NETWORK,
    NEXT_PUBLIC_STELLAR_RPC_URL: process.env.NEXT_PUBLIC_STELLAR_RPC_URL,
    NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE:
      process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE,
    NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID: process.env.NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID,
  };
}

/**
 * Resolves the active Stellar network configuration for the buy page.
 *
 * When `testnetMode` is `true`, this unconditionally isolates to Stellar Testnet
 * and the Testnet `ParallaxCctpEntry` v2 sandbox from AGENTS.md, ignoring any
 * Mainnet environment variables.
 */
export function resolveBuyPageNetworkConfig(
  testnetMode: boolean,
  env: BuyPageNetworkEnv = readDefaultEnv(),
): BuyPageNetworkConfig {
  const useMainnet = !testnetMode && env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet';

  if (!useMainnet) {
    const config: BuyPageNetworkConfig = {
      mode: 'testnet',
      isTestnet: true,
      label: 'Testnet',
      rpcUrl: STELLAR_TESTNET.rpcUrl,
      horizonUrl: STELLAR_TESTNET.horizonUrl,
      networkPassphrase: STELLAR_TESTNET.networkPassphrase,
      cctpEntryContractId: STELLAR_TESTNET_SANDBOX_CCTP_ENTRY_ID,
      xlmSwapPoolContractId: STELLAR_TESTNET_MOCK_AQUARIUS_POOL_ID,
      explorerTxBaseUrl: 'https://stellar.expert/explorer/testnet/tx',
    };
    assertTestnetIsolation(config);
    return config;
  }

  return {
    mode: 'mainnet',
    isTestnet: false,
    label: 'Mainnet',
    rpcUrl: env.NEXT_PUBLIC_STELLAR_RPC_URL || STELLAR_MAINNET.rpcUrl,
    horizonUrl: STELLAR_MAINNET.horizonUrl,
    networkPassphrase:
      env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || STELLAR_MAINNET.networkPassphrase,
    cctpEntryContractId:
      env.NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID || STELLAR_MAINNET.parallaxCctpEntryContractId!,
    xlmSwapPoolContractId: STELLAR_MAINNET_AQUARIUS_POOL_ID,
    explorerTxBaseUrl: 'https://stellar.expert/explorer/public/tx',
  };
}

/**
 * Hard runtime invariant ensuring a Testnet-mode buy configuration can never
 * invoke a Mainnet contract, sign with the Mainnet passphrase, or talk to
 * Mainnet RPC / Horizon endpoints.
 */
export function assertTestnetIsolation(config: BuyPageNetworkConfig): void {
  if (config.mode !== 'testnet' && !config.isTestnet) return;

  if (config.networkPassphrase === STELLAR_MAINNET.networkPassphrase) {
    throw new Error('Testnet mode cannot use the Stellar Mainnet network passphrase.');
  }
  if (config.networkPassphrase !== STELLAR_TESTNET.networkPassphrase) {
    throw new Error(
      `Testnet mode must use the Stellar Testnet passphrase, got "${config.networkPassphrase}".`,
    );
  }
  if (STELLAR_MAINNET_CONTRACT_IDS.has(config.cctpEntryContractId)) {
    throw new Error(
      `Testnet mode cannot target Mainnet contract ${config.cctpEntryContractId}.`,
    );
  }
  if (STELLAR_MAINNET_CONTRACT_IDS.has(config.xlmSwapPoolContractId)) {
    throw new Error(
      `Testnet mode cannot target Mainnet swap pool ${config.xlmSwapPoolContractId}.`,
    );
  }
  if (
    config.rpcUrl === STELLAR_MAINNET.rpcUrl ||
    config.rpcUrl.includes('mainnet')
  ) {
    throw new Error(`Testnet mode cannot use Mainnet RPC URL ${config.rpcUrl}.`);
  }
  if (
    config.horizonUrl === STELLAR_MAINNET.horizonUrl ||
    config.horizonUrl === 'https://horizon.stellar.org'
  ) {
    throw new Error(`Testnet mode cannot use Mainnet Horizon URL ${config.horizonUrl}.`);
  }
}
