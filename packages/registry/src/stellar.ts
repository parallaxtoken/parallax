/**
 * Stellar Network & Soroban Configuration for Parallax
 * Testnet contract IDs are verified live on Stellar Testnet (see `.deployments/testnet.json`).
 * Mainnet contract IDs remain empty until Soroban Audit Bank sign-off (see `.deployments/mainnet.json`).
 */

export type AssetBackingModel = 'DTC_1_TO_1' | 'TRACKER_NOTE' | 'TESTNET_DEMO';

export type JurisdictionScope = 'US_AND_GLOBAL' | 'REG_S_NON_US' | 'DEX_PERMISSIONLESS';

export type StellarComplianceMode =
  | 'NONE'
  | 'STELLAR_AUTH_REQUIRED'
  | 'SOROBAN_ERC3643';

export interface DtccReadinessMeta {
  backingModel: AssetBackingModel;
  complianceMode: StellarComplianceMode;
  jurisdictionScope: JurisdictionScope;
  /** Optional 9-character CUSIP when backed 1:1 by DTC-custodied securities. */
  cusip?: string;
  /** True when the asset issuer enforces trustline authorization or transfer compliance hooks. */
  requiresIssuerAuth: boolean;
}

const chainlinkDataId = (prefix16Hex: string): `0x${string}` =>
  `0x${prefix16Hex.padEnd(64, '0')}`;

/**
 * Verified live Chainlink Data Feeds shared Soroban proxy on Stellar Mainnet.
 * Interface verified against Stellar Mainnet RPC (`latest_round(data_id: BytesN<32>, decimals: u32) -> Round`).
 */
export const CHAINLINK_STELLAR_MAINNET = {
  proxyContractId: 'CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ',
  feeds: {
    BTC_USD: chainlinkDataId('01a0b4d920000332'),
    ETH_USD: chainlinkDataId('01d585327c000332'),
  },
} as const;

export interface StellarNetworkConfig {
  networkPassphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  usdcContractId: string;
  parallaxBookContractId: string;
  wrapperRegistryContractId: string;
  parallaxRouterContractId?: string;
  parallaxOracleContractId?: string;
  parallaxCctpEntryContractId?: string;
  parallaxP30OracleContractId?: string;
  parallaxDepositRouterContractId?: string;
  parallaxAgentPolicyContractId?: string;
  parallaxAgentVaultContractId?: string;
  parallaxDvpRouterContractId?: string;
  chainlinkDataFeedsProxyContractId?: string;
  mockCctpMessengerContractId?: string;
  nativeXlmContractId?: string;
}

export const STELLAR_TESTNET: StellarNetworkConfig = {
  networkPassphrase: 'Test SDF Network ; September 2015',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  // Mintable Parallax Testnet Settlement pUSDC SAC (live in .deployments/testnet.json)
  usdcContractId: 'CBA7KQWJZP4RDSWH72X7W7DOYF7Q22KIZFCCMICCFX4K3BIDVOAG24Q5',
  // Live deployed Soroban stack (wasm32v1-none, Protocol 30 "Bell" upgrades in .deployments/testnet.json)
  parallaxBookContractId: 'CBQBFMUKKWW5P6Y37NKRM77PSGZGAGXQKUE2LWKVJ34MUFGYY2OPES4G',
  wrapperRegistryContractId: 'CCMRGJKG2OCHEK47CIWYDEMJIEXGFGZR3MSHCC3JFQSJ3AM55II5ZIZ4',
  parallaxRouterContractId: 'CBARYJ24ZC6JB3XZCOTA6TQ7H7LJPLZGEWGB5S74EMRMZJJKAIBVM5FL',
  parallaxOracleContractId: 'CBTJKZKIOEJUV2ELX7L3NB6D3W2KT7OPLBRGT2ZIC3TORNJFPMF54L42',
  parallaxP30OracleContractId: 'CDJLRUJIKHPMUQ5EK3HUBYS2NJMP7PYKPFGSQ5DHQPAFU2GLIBISLQ46',
  parallaxDepositRouterContractId: 'CDIZM36YYPIYPH2GOSL26S36HAE4QK6CCKXOF4DAXA5MYQFQQHK2CJ4U',
  parallaxAgentPolicyContractId: 'CCFHQJU4FPVP4CRYPJIGTOXV25POOSPLUK7REXOX53JFLBTBBT4RR2ZU',
  parallaxAgentVaultContractId: 'CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK',
  parallaxDvpRouterContractId: 'CALF3AAJZKGR6MNEZB4YAU7F4WIAOL4LBOT57N5T5JXHTCWTAQXZ5DXV',
  parallaxCctpEntryContractId: 'CAKKM3V7OS7X5I76GNWHUCU4243KBCZ3G6CKGXEV34MZCIBYUJCBLT37',
  mockCctpMessengerContractId: 'CBNVUPC44B2JWP3MUSC2VIGRLT2WA6EM4L657HCTXISVFIQ33XMURETI',
  nativeXlmContractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
};

export const STELLAR_MAINNET: StellarNetworkConfig = {
  networkPassphrase: 'Public Global Stellar Network ; September 2015',
  rpcUrl: 'https://mainnet.sorobanrpc.com',
  horizonUrl: 'https://horizon.stellar.org',
  // Official Circle Native USDC SAC & live deployed Mainnet contracts (see .deployments/mainnet.json)
  usdcContractId: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
  nativeXlmContractId: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
  parallaxBookContractId: '',
  wrapperRegistryContractId: '',
  parallaxRouterContractId: 'CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6',
  parallaxOracleContractId: '',
  parallaxCctpEntryContractId: 'CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3',
  chainlinkDataFeedsProxyContractId: CHAINLINK_STELLAR_MAINNET.proxyContractId,
};

export interface StellarWrapperRecord {
  ticker: string;
  symbol: string;
  tokenAddress: string;
  issuerName: string;
  decimals: number;
  active: boolean;
}

/** Verified Stellar Testnet Demo Equity SAC Wrappers (deployed in .deployments/testnet.json) */
export const STELLAR_WRAPPERS: StellarWrapperRecord[] = [
  {
    ticker: 'NVDA',
    symbol: 'pNVDA',
    tokenAddress: 'CAOZ7W4UWQABE4ODOEJXTHLAJABBQCFN5QWTHYCBN6YV7HEKAQNXUEQ4',
    issuerName: 'Parallax Testnet Demo SAC',
    decimals: 7,
    active: true,
  },
  {
    ticker: 'AAPL',
    symbol: 'pAAPL',
    tokenAddress: 'CD7J2P4S6PL6ARDWJBPZQZDMNQWOOKIP5UHKW3RPU2YGOE2FTRDYBATZ',
    issuerName: 'Parallax Testnet Demo SAC',
    decimals: 7,
    active: true,
  },
  {
    ticker: 'TSLA',
    symbol: 'pTSLA',
    tokenAddress: 'CBRULU2SD2XEQNXMUV47L373U6XNUW2T7SS2OHNS2AQV4GLBZEI37EJC',
    issuerName: 'Parallax Testnet Demo SAC',
    decimals: 7,
    active: true,
  },
];

export const STELLAR_EQUITY_TICKERS = ['NVDA', 'AAPL', 'TSLA', 'BENJI'] as const;
export type StellarEquityTicker = (typeof STELLAR_EQUITY_TICKERS)[number];

export function getStellarWrapper(ticker: string): StellarWrapperRecord | undefined {
  return STELLAR_WRAPPERS.find((w) => w.ticker.toUpperCase() === ticker.toUpperCase());
}

export function getStellarWrapperByToken(tokenAddress: string): StellarWrapperRecord | undefined {
  return STELLAR_WRAPPERS.find((w) => w.tokenAddress.toUpperCase() === tokenAddress.toUpperCase());
}

export function isStellarEquity(ticker: string): boolean {
  return (STELLAR_EQUITY_TICKERS as readonly string[]).includes(ticker.toUpperCase());
}

export function getStellarIssuerEnum(issuerName: string): number {
  if (issuerName.includes('Backed')) return 0; // BStocks
  if (issuerName.includes('Ondo')) return 1; // Ondo
  if (issuerName.includes('XStocks')) return 2; // XStocks
  if (issuerName.includes('Franklin')) return 3; // Benji
  return 4; // Custom
}
