#!/usr/bin/env node
/**
 * Parallax CLI — Terminal Stock Quoting, Multi-Oracle Price Guard, & Mainnet Verification Tool.
 * Usage:
 *   parallax quote --ticker NVDA --amount 5 --pay USDC|XLM
 *   parallax guard --ticker NVDA
 *   parallax status --tx <64-hex-stellar-hash>
 *   parallax verify
 */

const DEFAULT_BASE_URL = process.env.PARALLAX_API_URL || 'https://web-mu-rosy-80.vercel.app';

function getArg(args: string[], flag: string, fallback?: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1]!.startsWith('--')) {
    return args[idx + 1];
  }
  return fallback;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 200)}`);
  }
  return JSON.parse(text) as T;
}

function printHelp(): void {
  console.log(`
Parallax Protocol CLI (@parallaxtoken/stellar-sdk)
Non-custodial tokenized US stocks from Stellar Mainnet (USDC & XLM)

Commands:
  parallax quote   --ticker NVDA --amount 5 [--pay USDC|XLM]  Live cross-chain stock quote + fees
  parallax reverse --ticker NVDA --shares 0.05 [--source base|solana]  Reverse Stock -> Native Stellar XLM quote
  parallax batch   --prompt "Send 5 USDC of NVDA to 0x... and 10 XLM to G..."  Agentic multi-account payout planner
  parallax guard   --ticker NVDA                              3-source Multi-Oracle Median Price Guard
  parallax status  --tx <64-char-stellar-hash>                Track Stellar burn -> Circle CCTP V2 -> Base mint
  parallax verify                                             Verify live Mainnet contracts & NVDAc delivery receipt
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp();
    return;
  }

  if (cmd === 'quote') {
    const ticker = (getArg(args, '--ticker', 'NVDA') || 'NVDA').toUpperCase();
    const amount = getArg(args, '--amount', '5') || '5';
    const pay = (getArg(args, '--pay', 'USDC') || 'USDC').toUpperCase();
    const [quote, guard] = await Promise.all([
      fetchJson<{
        ok: boolean;
        mode: string;
        stockPriceUsd: number;
        xlmPriceUsd: number;
        quotes: Array<{
          networkId: string;
          usdcEquivalent: number;
          forwardFeeUsd: number;
          wrapperFeeUsd: number;
          estimatedRealShares: number;
        }>;
      }>(
        `${DEFAULT_BASE_URL}/api/cctp/quote?ticker=${encodeURIComponent(ticker)}&payAsset=${encodeURIComponent(pay)}&amount=${encodeURIComponent(amount)}`
      ),
      fetchJson<{
        verdict: string;
        medianPriceUsd: number | null;
        spreadBps: number | null;
        sourcesUsed: number;
      }>(`${DEFAULT_BASE_URL}/api/oracle/guard?ticker=${encodeURIComponent(ticker)}`).catch(() => null),
    ]);

    console.log(`\nParallax Live Quote [${quote.mode.toUpperCase()}] — ${amount} ${pay} -> ${ticker}`);
    console.log(`Reference Price: $${quote.stockPriceUsd.toFixed(2)} | 1 XLM = $${quote.xlmPriceUsd.toFixed(4)}`);
    if (guard) {
      console.log(
        `Multi-Oracle Guard: ${guard.verdict} (${guard.sourcesUsed} sources, median $${guard.medianPriceUsd ?? 'N/A'}, spread ${guard.spreadBps ?? 'N/A'} bps)`
      );
    }
    console.log('------------------------------------------------------------------');
    for (const row of quote.quotes) {
      console.log(
        `  ${row.networkId.padEnd(8)} | Est. Shares: ${row.estimatedRealShares.toFixed(6)} ${ticker} | Fees: $${(row.forwardFeeUsd + row.wrapperFeeUsd).toFixed(4)}`
      );
    }
    console.log(`\nExecute in browser: ${DEFAULT_BASE_URL}/app/t/${ticker}\n`);
    return;
  }

  if (cmd === 'reverse') {
    const ticker = (getArg(args, '--ticker', 'NVDA') || 'NVDA').toUpperCase();
    const shares = getArg(args, '--shares', '0.05') || '0.05';
    const source = (getArg(args, '--source', 'base') || 'base').toLowerCase();
    const data = await fetchJson<{
      ticker: string;
      shares: number;
      stockSymbol: string;
      sourceChain: string;
      usdcOutGross: number;
      cctpBridgeFeeUsd: number;
      netUsdcOnStellar: number;
      estimatedXlmOut: number;
      recommendedMinXlmOut: number;
      steps: string[];
    }>(
      `${DEFAULT_BASE_URL}/api/cctp/reverse-quote?ticker=${encodeURIComponent(ticker)}&shares=${encodeURIComponent(shares)}&sourceChain=${encodeURIComponent(source)}`
    );
    console.log(`\nParallax Reverse Off-Ramp — ${data.shares} ${data.stockSymbol} (${data.sourceChain.toUpperCase()}) -> Native XLM`);
    console.log(`Gross Exit: $${data.usdcOutGross.toFixed(4)} USDC | CCTP Fee: $${data.cctpBridgeFeeUsd.toFixed(2)} | Net Stellar USDC: $${data.netUsdcOnStellar.toFixed(4)}`);
    console.log(`Estimated Native XLM Received: ${data.estimatedXlmOut.toFixed(2)} XLM (2% min floor: ${data.recommendedMinXlmOut.toFixed(2)} XLM)`);
    for (const s of data.steps) console.log(`  ${s}`);
    console.log('');
    return;
  }

  if (cmd === 'batch') {
    const prompt = getArg(args, '--prompt');
    if (!prompt) {
      throw new Error('Provide a multi-recipient instruction via --prompt "Send 5 USDC of NVDA to 0x... and 10 XLM to G..."');
    }
    const res = await fetch(`${DEFAULT_BASE_URL}/api/agent/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      policyVerdict?: string;
      totalUsdc?: number;
      legCount?: number;
      violations?: string[];
      legs?: Array<{ index: number; chain: string; recipient: string; amount: number; payAsset: string; ticker: string; usdcValue: number }>;
      error?: string;
    };
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    console.log(`\nParallax Agentic Multi-Account Batch Plan`);
    console.log(`Verdict: ${data.policyVerdict} | Recipients: ${data.legCount} | Total: $${data.totalUsdc?.toFixed(2)} USDC`);
    for (const l of data.legs ?? []) {
      console.log(`  #${l.index} [${l.chain.toUpperCase().padEnd(7)}] ${l.recipient.slice(0, 12)}... <- ${l.amount} ${l.payAsset} (${l.ticker}, $${l.usdcValue.toFixed(2)})`);
    }
    for (const v of data.violations ?? []) console.log(`  [VIOLATION] ${v}`);
    console.log('');
    return;
  }

  if (cmd === 'guard') {
    const ticker = (getArg(args, '--ticker', 'NVDA') || 'NVDA').toUpperCase();
    const data = await fetchJson<{
      ticker: string;
      verdict: string;
      medianPriceUsd: number | null;
      spreadBps: number | null;
      maxDeviationBps: number;
      sourcesUsed: number;
      readings: Array<{ source: string; priceUsd: number | null; status: string }>;
    }>(`${DEFAULT_BASE_URL}/api/oracle/guard?ticker=${encodeURIComponent(ticker)}`);

    console.log(`\nParallax Multi-Oracle Median Guard — ${data.ticker}`);
    console.log(`Verdict: ${data.verdict} (max spread ${data.maxDeviationBps} bps)`);
    console.log(`Median: $${data.medianPriceUsd ?? 'N/A'} | Spread: ${data.spreadBps ?? 'N/A'} bps | Sources: ${data.sourcesUsed}`);
    for (const r of data.readings) {
      console.log(`  - ${r.source.padEnd(36)} ${r.priceUsd !== null ? `$${r.priceUsd.toFixed(4)}` : 'UNAVAILABLE'}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'status') {
    const txHash = getArg(args, '--tx');
    if (!txHash || !/^[0-9a-fA-F]{64}$/.test(txHash)) {
      throw new Error('Provide a valid 64-character hex Stellar tx hash via --tx <hash>.');
    }
    const status = await fetchJson<{
      network: string;
      stellarStatus: string;
      ledger: number | null;
      explorerUrl: string;
      iris: { state: string; forwardState?: string | null; destinationExplorerUrl?: string | null; note: string };
      steps: Array<{ label: string; status: string }>;
    }>(`${DEFAULT_BASE_URL}/api/cctp/status?txHash=${txHash}`);

    console.log(`\nParallax CCTP Status [${status.network.toUpperCase()}]`);
    console.log(`Stellar: ${status.stellarStatus} (Ledger ${status.ledger ?? 'pending'})`);
    console.log(`Iris:    ${status.iris.state} (Forward: ${status.iris.forwardState ?? 'N/A'})`);
    for (const s of status.steps) {
      console.log(`  [${s.status.toUpperCase().padEnd(7)}] ${s.label}`);
    }
    console.log(`StellarExpert: ${status.explorerUrl}`);
    if (status.iris.destinationExplorerUrl) {
      console.log(`Destination:   ${status.iris.destinationExplorerUrl}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'verify') {
    const sampleTx = 'b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51';
    const [settle, status] = await Promise.all([
      fetchJson<{ baseAutoSettleReady: boolean; baseSettlerAddress: string; baseEthBalance: number }>(
        `${DEFAULT_BASE_URL}/api/cctp/settle`
      ),
      fetchJson<{ stellarStatus: string; iris: { state: string; destinationExplorerUrl?: string } }>(
        `${DEFAULT_BASE_URL}/api/cctp/status?txHash=${sampleTx}`
      ),
    ]);
    console.log('\nParallax Mainnet Live Verification');
    console.log(`App URL:           ${DEFAULT_BASE_URL}`);
    console.log(`Base Auto-Settle:  ${settle.baseAutoSettleReady ? 'READY' : 'OFFLINE'} (${settle.baseSettlerAddress}, ${settle.baseEthBalance.toFixed(5)} ETH)`);
    console.log(`Live Proof Burn:   ${status.stellarStatus} / Circle ${status.iris.state}`);
    console.log(`Base Mint Proof:   ${status.iris.destinationExplorerUrl ?? 'N/A'}`);
    console.log(`Base NVDAc Swap:   https://basescan.org/tx/0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5\n`);
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "parallax --help" for usage.`);
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
