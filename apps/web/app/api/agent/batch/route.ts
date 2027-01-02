import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  SOLANA_VERIFIED_STOCKS,
  STELLAR_TESTNET,
  encodeEvmRecipient32,
  encodeSolanaRecipient32,
  type FlagshipStockTicker,
} from '@parallax/registry';
import {
  Asset,
  Operation,
  StrKey,
  TransactionBuilder,
  rpc,
} from '@stellar/stellar-sdk';
import { PLAIN_ACCOUNT_ONLY, isValidStellarAddress } from '@/lib/stellarAddress';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

const MAX_BATCH_LEGS = 10;
const PYTH_XLM_FEED_ID = 'b7a8eba68a997cd0210c2e1e4ee811ad2d174b3611c22d9ebf16f4cb7e9ba850';

export interface BatchLegInput {
  recipient: string;
  amount: number;
  payAsset?: 'USDC' | 'XLM';
  ticker?: string; // e.g. 'NVDA' or 'USDC' or 'XLM'
}

interface ParsedBatchLeg {
  index: number;
  recipient: string;
  chain: 'stellar' | 'base' | 'solana' | 'invalid';
  payAsset: 'USDC' | 'XLM';
  ticker: string;
  amount: number;
  usdcValue: number;
  estimatedOutput: string;
  valid: boolean;
  error?: string;
}

async function fetchLiveXlmUsd(): Promise<number> {
  try {
    const res = await fetch(
      `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${PYTH_XLM_FEED_ID}`,
      { signal: AbortSignal.timeout(5_000), cache: 'no-store' }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        parsed?: Array<{ price?: { price?: string; expo?: number } }>;
      };
      const p = json.parsed?.[0]?.price;
      if (p?.price && typeof p.expo === 'number') {
        const val = Number(p.price) * 10 ** p.expo;
        if (Number.isFinite(val) && val > 0) return val;
      }
    }
  } catch {
    /* fallback */
  }
  return 0.12;
}

function detectChain(addr: string): 'stellar' | 'base' | 'solana' | 'invalid' {
  const t = addr.trim();
  if (isValidStellarAddress(t)) return 'stellar';
  if (/^0x[0-9a-fA-F]{40}$/.test(t)) {
    try {
      encodeEvmRecipient32(t);
      return 'base';
    } catch {
      return 'invalid';
    }
  }
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) {
    try {
      encodeSolanaRecipient32(t);
      return 'solana';
    } catch {
      return 'invalid';
    }
  }
  return 'invalid';
}

/**
 * Deterministic natural-language agent instruction parser.
 * Supports prompts like:
 *   "Send 5 USDC of NVDA to 0x7BA4... and 3 USDC of AAPL to GABC... and 10 XLM to GXYZ..."
 *   "Pay 2 USDC to G..., 4 USDC of TSLA to 0x..."
 */
function parseNaturalLanguagePrompt(prompt: string): BatchLegInput[] {
  const segments = prompt
    .split(/\band\b|,|;|\n/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const legs: BatchLegInput[] = [];
  const addrRegex = /([GMCW][A-Z2-7]{55,68}|0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})/;
  const amtAssetRegex = /(\d+(?:\.\d+)?)\s*(USDC|XLM|USD)?(?:\s*(?:of|in|for|worth of)?\s*(NVDA|AAPL|TSLA|MSFT|GOOGL|AMZN|META|SPY|QQQ|USDC|XLM))?/i;

  for (const seg of segments) {
    const addrMatch = addrRegex.exec(seg);
    const amtMatch = amtAssetRegex.exec(seg);
    if (!addrMatch || !amtMatch) continue;
    const amount = Number(amtMatch[1]);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const rawPay = (amtMatch[2] || 'USDC').toUpperCase();
    const payAsset: 'USDC' | 'XLM' = rawPay === 'XLM' ? 'XLM' : 'USDC';
    const rawTicker = (amtMatch[3] || payAsset).toUpperCase();
    legs.push({
      recipient: addrMatch[1]!,
      amount,
      payAsset,
      ticker: rawTicker === 'USD' ? 'USDC' : rawTicker,
    });
  }
  return legs;
}

/**
 * Agentic Multi-Recipient Batch Planner, Policy Guardrail Enforcer, & Atomic XDR Builder.
 * Mirrors on-chain `ParallaxAgentPolicy::execute_agent_batch_payout` (Protocol 30) and builds
 * a real atomic multi-operation Stellar transaction XDR for all Stellar recipients.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      prompt?: string;
      legs?: BatchLegInput[];
      sourceStellarAddress?: string;
      network?: 'testnet' | 'mainnet';
      policy?: {
        maxPerTxUsdc?: number;
        dailyCapUsdc?: number;
        spentTodayUsdc?: number;
        allowedTickers?: string[];
      };
    };

    const rawLegs =
      Array.isArray(body.legs) && body.legs.length > 0
        ? body.legs
        : typeof body.prompt === 'string' && body.prompt.trim().length > 0
          ? parseNaturalLanguagePrompt(body.prompt)
          : [];

    if (rawLegs.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Could not parse any transfer legs. Example: "Send 5 USDC of NVDA to 0x7BA4... and 10 XLM to G..."',
        },
        { status: 400 }
      );
    }

    if (rawLegs.length > MAX_BATCH_LEGS) {
      return NextResponse.json(
        { ok: false, error: `Batch exceeds maximum of ${MAX_BATCH_LEGS} simultaneous recipients.` },
        { status: 400 }
      );
    }

    const xlmPriceUsd = await fetchLiveXlmUsd();
    const maxPerTxUsdc = Number(body.policy?.maxPerTxUsdc ?? 25);
    const dailyCapUsdc = Number(body.policy?.dailyCapUsdc ?? 100);
    const spentTodayUsdc = Number(body.policy?.spentTodayUsdc ?? 0);
    const allowedSet = new Set(
      (body.policy?.allowedTickers ?? ['NVDA', 'AAPL', 'TSLA', 'USDC', 'XLM']).map((t) => t.toUpperCase())
    );

    const parsedLegs: ParsedBatchLeg[] = rawLegs.map((leg, i) => {
      const chain = detectChain(leg.recipient);
      const payAsset: 'USDC' | 'XLM' = leg.payAsset === 'XLM' ? 'XLM' : 'USDC';
      const ticker = (leg.ticker || payAsset).toUpperCase();
      const amount = Number(leg.amount);
      const usdcValue = payAsset === 'XLM' ? amount * xlmPriceUsd : amount;

      let valid = true;
      let error: string | undefined;
      if (chain === 'invalid') {
        valid = false;
        error = 'Unrecognized wallet address (expected Stellar G.../M.../C.../W..., EVM 0x..., or Solana Base58).';
      } else if (!Number.isFinite(amount) || amount <= 0) {
        valid = false;
        error = 'Amount must be positive.';
      } else if (!allowedSet.has(ticker)) {
        valid = false;
        error = `Ticker ${ticker} blocked by Agent Policy allowlist.`;
      }

      const isStock = (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(ticker);
      const outSym =
        isStock && chain === 'base'
          ? BASE_VERIFIED_STOCKS[ticker as FlagshipStockTicker].symbol
          : isStock && chain === 'solana'
            ? SOLANA_VERIFIED_STOCKS[ticker as FlagshipStockTicker].symbol
            : ticker;

      return {
        index: i + 1,
        recipient: leg.recipient.trim(),
        chain,
        payAsset,
        ticker,
        amount: Number(amount.toFixed(6)),
        usdcValue: Number(usdcValue.toFixed(4)),
        estimatedOutput:
          chain === 'stellar'
            ? `${amount.toFixed(2)} ${payAsset} (Atomic Stellar Op)`
            : `~$${Math.max(0, usdcValue - 0.3).toFixed(2)} -> ${outSym} via CCTP V2`,
        valid,
        error,
      };
    });

    const totalUsdc = Number(parsedLegs.reduce((acc, l) => acc + l.usdcValue, 0).toFixed(4));
    const violations: string[] = [];

    for (const l of parsedLegs) {
      if (!l.valid && l.error) violations.push(`Leg #${l.index}: ${l.error}`);
    }
    if (totalUsdc > maxPerTxUsdc) {
      violations.push(`TX_CAP_EXCEEDED: Batch total $${totalUsdc.toFixed(2)} exceeds per-tx cap $${maxPerTxUsdc.toFixed(2)}.`);
    }
    if (spentTodayUsdc + totalUsdc > dailyCapUsdc) {
      violations.push(
        `DAILY_CAP_EXCEEDED: $${(spentTodayUsdc + totalUsdc).toFixed(2)} exceeds 24h daily cap $${dailyCapUsdc.toFixed(2)}.`
      );
    }

    const policyVerdict = violations.length === 0 ? 'APPROVED' : 'BLOCKED_BY_POLICY';

    // Build an atomic multi-operation Stellar transaction XDR for all Stellar G... legs if source address is given
    let atomicStellarXdr: string | null = null;
    const stellarLegs = parsedLegs.filter((l) => l.valid && l.chain === 'stellar');
    const network = body.network === 'mainnet' ? 'mainnet' : 'testnet';

    if (
      policyVerdict === 'APPROVED' &&
      stellarLegs.length > 0 &&
      body.sourceStellarAddress &&
      isValidStellarAddress(body.sourceStellarAddress.trim(), PLAIN_ACCOUNT_ONLY)
    ) {
      try {
        const rpcUrl =
          network === 'mainnet' ? 'https://mainnet.sorobanrpc.com' : STELLAR_TESTNET.rpcUrl;
        const passphrase =
          network === 'mainnet'
            ? 'Public Global Stellar Network ; September 2015'
            : STELLAR_TESTNET.networkPassphrase;
        const server = new rpc.Server(rpcUrl);
        const sourceAcc = await server.getAccount(body.sourceStellarAddress.trim());

        const builder = new TransactionBuilder(sourceAcc, {
          fee: String(1000 * stellarLegs.length),
          networkPassphrase: passphrase,
        });
        for (const leg of stellarLegs) {
          const asset =
            leg.payAsset === 'XLM'
              ? Asset.native()
              : network === 'mainnet'
                ? new Asset('USDC', 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN')
                : new Asset('pUSDC', 'GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK');
          builder.addOperation(
            Operation.payment({
              destination: leg.recipient,
              asset,
              amount: leg.amount.toFixed(7),
            })
          );
        }
        atomicStellarXdr = builder.setTimeout(180).build().toXDR();
      } catch {
        atomicStellarXdr = null;
      }
    }

    // Build exact Soroban `ParallaxAgentPolicy::execute_agent_batch_payout` legs payload
    const sorobanBatchPayload = parsedLegs
      .filter((l) => l.valid && l.chain === 'stellar')
      .map((l) => ({
        recipient: l.recipient,
        ticker: l.ticker,
        amount_usdc: String(Math.floor(l.usdcValue * 1_000_000) * 10), // 10-stroop canonicalized
      }));

    return NextResponse.json({
      ok: true,
      policyVerdict,
      violations,
      xlmPriceUsd: Number(xlmPriceUsd.toFixed(5)),
      legCount: parsedLegs.length,
      totalUsdc,
      remainingDailyCapUsdc: Number(Math.max(0, dailyCapUsdc - spentTodayUsdc - totalUsdc).toFixed(4)),
      legs: parsedLegs,
      stellarAtomicOpCount: stellarLegs.length,
      atomicStellarXdr,
      sorobanAgentPolicyContract:
        process.env.NEXT_PUBLIC_STELLAR_AGENT_POLICY_ID || STELLAR_TESTNET.parallaxAgentPolicyContractId,
      sorobanBatchPayload,
      plannedAt: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Agent batch planning failed.' },
      { status: 500 }
    );
  }
}
