import { Keypair } from '@stellar/stellar-sdk';

export const dynamic = 'force-dynamic';

function buildToml(): string {
  const domain = process.env.NEXT_PUBLIC_APP_DOMAIN || 'web-mu-rosy-80.vercel.app';
  const passphrase =
    process.env.STELLAR_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015';
  let signingKeyLine = '';
  if (process.env.STELLAR_SIGNING_SECRET) {
    try {
      const pub = Keypair.fromSecret(process.env.STELLAR_SIGNING_SECRET).publicKey();
      signingKeyLine = `SIGNING_KEY = "${pub}"\n`;
    } catch {
      signingKeyLine = '';
    }
  }

  return `# Parallax Protocol Stellar Discovery Configuration (SEP-1 — Testnet MVP)
VERSION = "2.0.0"
NETWORK_PASSPHRASE = "${passphrase}"
${signingKeyLine}WEB_AUTH_ENDPOINT = "https://${domain}/api/sep10"

[DOCUMENTATION]
ORG_NAME = "Parallax Protocol"
ORG_URL = "https://github.com/parallaxtoken/parallax"
ORG_DESCRIPTION = "Non-custodial share-equivalence standing limit order & CCTP V2 cross-chain stock protocol on Stellar"
ORG_OFFICIAL_EMAIL = "contact@parallax.finance"

[[CURRENCIES]]
code = "USDC"
issuer = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
status = "test"
is_asset_anchor = false
desc = "Circle USD Coin on Stellar Testnet"

[[CURRENCIES]]
code = "pUSDC"
issuer = "GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK"
status = "test"
is_asset_anchor = false
desc = "Parallax Testnet Settlement USD Coin SAC"

[[CURRENCIES]]
code = "pNVDA"
issuer = "GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK"
status = "test"
is_asset_anchor = false
desc = "Parallax Testnet demo NVDA equity SAC wrapper"

[[CURRENCIES]]
code = "pAAPL"
issuer = "GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK"
status = "test"
is_asset_anchor = false
desc = "Parallax Testnet demo AAPL equity SAC wrapper"

[[CURRENCIES]]
code = "pTSLA"
issuer = "GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK"
status = "test"
is_asset_anchor = false
desc = "Parallax Testnet demo TSLA equity SAC wrapper"

[[CURRENCIES]]
code = "pMSFT"
issuer = "GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK"
status = "test"
is_asset_anchor = false
desc = "Parallax Testnet demo MSFT equity SAC wrapper"
`;
}

export async function GET() {
  return new Response(buildToml(), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
