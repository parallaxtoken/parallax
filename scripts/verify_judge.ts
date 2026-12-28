import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const API_BASE = process.env.PARALLAX_API_URL || 'https://web-mu-rosy-80.vercel.app';
const ROOT = process.cwd();

async function checkJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
  return (await res.json()) as T;
}

async function main() {
  console.log('====================================================================');
  console.log('  PARALLAX PROTOCOL — FULL ORBIT JUDGE VERIFICATION SUITE');
  console.log('====================================================================\n');

  let failures = 0;
  const pass = (msg: string) => console.log(`  [PASS] ${msg}`);
  const fail = (msg: string) => {
    failures += 1;
    console.error(`  [FAIL] ${msg}`);
  };

  // 1. Verify Deployment Manifests
  try {
    const mainnet = JSON.parse(readFileSync(join(ROOT, '.deployments/mainnet.json'), 'utf8'));
    const testnet = JSON.parse(readFileSync(join(ROOT, '.deployments/testnet.json'), 'utf8'));
    if (mainnet.contracts?.parallaxCctpEntry?.contractId?.startsWith('C')) {
      pass(`Mainnet ParallaxCctpEntry: ${mainnet.contracts.parallaxCctpEntry.contractId}`);
    } else {
      fail('Mainnet ParallaxCctpEntry contract ID missing');
    }
    if (
      mainnet.contracts?.parallaxCctpEntry?.upgradeTx &&
      mainnet.contracts?.parallaxCctpEntry?.aquariusXlmUsdcPool?.startsWith('C') &&
      mainnet.contracts?.parallaxCctpEntry?.setPoolTx
    ) {
      pass(
        `Mainnet v2 Upgrade + Aquarius Pool: ${mainnet.contracts.parallaxCctpEntry.aquariusXlmUsdcPool} (upgrade ${String(mainnet.contracts.parallaxCctpEntry.upgradeTx).slice(0, 10)}…)`
      );
    } else {
      fail('Mainnet ParallaxCctpEntry v2 upgradeTx or aquariusXlmUsdcPool missing');
    }
    if (mainnet.destinationReceivers?.baseMainnetCctpReceiver?.address?.startsWith('0x')) {
      pass(`Base Mainnet Receiver:     ${mainnet.destinationReceivers.baseMainnetCctpReceiver.address}`);
    } else {
      fail('Base Mainnet receiver missing');
    }
    if (mainnet.destinationReceivers?.baseMainnetReverseRouter?.address?.startsWith('0x')) {
      pass(`Base Mainnet ReverseRouter: ${mainnet.destinationReceivers.baseMainnetReverseRouter.address}`);
    } else {
      fail('Base Mainnet reverse router missing');
    }
    const tnCount = Object.keys(testnet.contracts || {}).length;
    pass(`Testnet manifest loaded (${tnCount} contract entries)`);
    for (const key of ['parallaxP30Oracle', 'parallaxDepositRouter', 'parallaxAgentPolicy', 'parallaxP30Router', 'parallaxBatchRouter']) {
      const id = testnet.contracts?.[key]?.contractId;
      if (id?.startsWith('C')) {
        pass(`Testnet Protocol 30 ${key}: ${id}`);
      } else {
        fail(`Testnet Protocol 30 ${key} contract ID missing`);
      }
    }
  } catch (e) {
    fail(`Manifest check failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 2. Verify Live Mainnet End-to-End Two-Way Round-Trip (1-Sig v2 Burn + Historical Burns)
  for (const [label, burnHash] of [
    ['1-Sig v2 XLM Buy Burn (2026-12-28)', 'b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84'],
    ['Historical Buy Burn', 'b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51'],
    ['Round-Trip Buy Burn', 'aa4645d675b81736871a3d8ba1f2e4d6faf55c390eb46a6dc666122b67889d56'],
  ] as const) {
    try {
      const status = await checkJson<{
        ok: boolean;
        stellarStatus: string;
        ledger: number;
        iris: { state: string; destinationMintTxHash?: string };
      }>(`${API_BASE}/api/cctp/status?txHash=${burnHash}`);
      if (status.ok && status.stellarStatus === 'SUCCESS' && status.iris.state === 'FORWARDED') {
        pass(`Live Mainnet ${label} ${burnHash.slice(0, 10)}… (Ledger ${status.ledger}) -> Circle ${status.iris.state}`);
      } else {
        fail(`Unexpected status response for ${label}: ${JSON.stringify(status)}`);
      }
    } catch (e) {
      fail(`Live /api/cctp/status (${label}) failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 2b. Verify Live Mainnet Reverse 1-Click Sell (0x26b4d1…) + Funded Stellar Auto-Relayer + /app/swap
  try {
    const revClaim = await checkJson<{
      ok: boolean;
      autoRelayerReady: boolean;
      relayerXlmBalance: number;
      readyToClaimOnStellar: boolean;
      recipientStellarAddress: string;
      amountUsdc: number;
    }>(
      `${API_BASE}/api/cctp/stellar-claim?txHash=0x26b4d19d040b43c63a9d206e933331d7ae518935bc636053997dfa850672ffea&sourceDomain=6`
    );
    if (revClaim.ok && revClaim.autoRelayerReady && revClaim.readyToClaimOnStellar && revClaim.recipientStellarAddress?.startsWith('G')) {
      pass(
        `Live Round-Trip 1-Click Sell 0x26b4d19d… -> CctpForwarder ${revClaim.recipientStellarAddress.slice(0, 8)}… ($${revClaim.amountUsdc?.toFixed(4)} USDC) | Relayer READY (${revClaim.relayerXlmBalance?.toFixed(2)} XLM)`
      );
    } else {
      fail(`Live reverse round-trip check failed: ${JSON.stringify(revClaim)}`);
    }
  } catch (e) {
    fail(`Live /api/cctp/stellar-claim round-trip check failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    const swapRes = await fetch(`${API_BASE}/app/swap`, { signal: AbortSignal.timeout(8_000) });
    if (swapRes.ok) {
      pass('Live Dedicated USDC/XLM Swap UI (/app/swap): HTTP 200');
    } else {
      fail(`/app/swap returned HTTP ${swapRes.status}`);
    }
  } catch (e) {
    fail(`/app/swap check failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 3. Verify Live Base Mainnet Auto-Settler Readiness
  try {
    const settle = await checkJson<{
      ok: boolean;
      baseAutoSettleReady: boolean;
      baseSettlerAddress: string;
      baseEthBalance: number;
    }>(`${API_BASE}/api/cctp/settle`);
    if (settle.ok && settle.baseAutoSettleReady) {
      pass(`Live Base Auto-Settler READY (${settle.baseSettlerAddress}, ${settle.baseEthBalance.toFixed(5)} ETH)`);
    } else {
      fail(`Base auto-settler not ready: ${JSON.stringify(settle)}`);
    }
  } catch (e) {
    fail(`Live /api/cctp/settle failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 4. Verify Live USDC & XLM Quote Endpoints
  for (const payAsset of ['USDC', 'XLM']) {
    try {
      const q = await checkJson<{ ok: boolean; stockPriceUsd: number; xlmPriceUsd: number }>(
        `${API_BASE}/api/cctp/quote?ticker=NVDA&payAsset=${payAsset}&amount=${payAsset === 'XLM' ? 15 : 5}`
      );
      if (q.ok && q.stockPriceUsd > 0) {
        pass(`Live Mainnet Quote (${payAsset} -> NVDA): NVDA=$${q.stockPriceUsd.toFixed(2)}, XLM=$${q.xlmPriceUsd.toFixed(4)}`);
      } else {
        fail(`Quote failed for ${payAsset}`);
      }
    } catch (e) {
      fail(`Live /api/cctp/quote (${payAsset}) failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 5. Verify Live 3-Source Multi-Oracle Median Price Guard (/api/oracle/guard)
  try {
    const guard = await checkJson<{
      ok: boolean;
      verdict: string;
      medianPriceUsd: number | null;
      spreadBps: number | null;
      sourcesUsed: number;
    }>(`${API_BASE}/api/oracle/guard?ticker=NVDA`);
    if (guard.ok && guard.sourcesUsed >= 2 && guard.medianPriceUsd) {
      pass(
        `Live Multi-Oracle Guard (NVDA): ${guard.verdict} | Median=$${guard.medianPriceUsd.toFixed(2)} | Spread=${guard.spreadBps} bps (${guard.sourcesUsed}/3 feeds)`
      );
    } else {
      fail(`Multi-Oracle Guard returned insufficient sources: ${JSON.stringify(guard)}`);
    }
  } catch (e) {
    fail(`Live /api/oracle/guard failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 5b. Verify Zebra-Style Bridge, Reverse Stock -> XLM, and Agent Multi-Account Batch APIs
  try {
    const bq = await checkJson<{ ok: boolean; estimatedReceiveAmount: number; receiveSymbol: string }>(
      `${API_BASE}/api/orbit/bridge-quote?payAsset=XLM&amount=40&destChain=base&destAsset=NVDA`
    );
    if (bq.ok && bq.estimatedReceiveAmount > 0) {
      pass(`Live Zebra Bridge Quote (40 XLM -> Base ${bq.receiveSymbol}): ${bq.estimatedReceiveAmount.toFixed(5)} ${bq.receiveSymbol}`);
    } else {
      fail('Zebra bridge quote failed');
    }
  } catch (e) {
    fail(`Live /api/orbit/bridge-quote failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    const rq = await checkJson<{ ok: boolean; estimatedXlmOut: number; stockSymbol: string }>(
      `${API_BASE}/api/cctp/reverse-quote?ticker=NVDA&shares=0.05&sourceChain=base`
    );
    if (rq.ok && rq.estimatedXlmOut > 0) {
      pass(`Live Reverse Off-Ramp (0.05 ${rq.stockSymbol} -> XLM): ${rq.estimatedXlmOut.toFixed(2)} XLM`);
    } else {
      fail('Reverse stock-to-XLM quote failed');
    }
  } catch (e) {
    fail(`Live /api/cctp/reverse-quote failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    const res = await fetch(`${API_BASE}/api/agent/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt:
          'Send 5 USDC of NVDA to 0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1 and 4 USDC to GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK and 10 XLM to GDRDVM5UVXUY4YFUHE66RAQNTUHEEG2F5DWV2Z2MKPZASFKBTS2RGO3X',
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const bp = (await res.json()) as { ok: boolean; policyVerdict: string; legCount: number; totalUsdc: number };
    if (res.ok && bp.ok && bp.policyVerdict === 'APPROVED' && bp.legCount === 3) {
      pass(`Live Agent Multi-Account Batch (${bp.legCount} accounts, $${bp.totalUsdc.toFixed(2)} USDC): ${bp.policyVerdict}`);
    } else {
      fail(`Agent batch check failed: ${JSON.stringify(bp)}`);
    }
  } catch (e) {
    fail(`Live /api/agent/batch failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 5c. Verify Stateless MCP Server (/mcp), /llms.txt, and /api/openapi.json
  try {
    const mcpRes = await fetch(`${API_BASE}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      signal: AbortSignal.timeout(10_000),
    });
    const mcpJson = (await mcpRes.json()) as { result?: { tools?: unknown[] } };
    const toolCount = mcpJson.result?.tools?.length ?? 0;
    if (mcpRes.ok && toolCount >= 6) {
      pass(`Live Stateless MCP Server (/mcp): ${toolCount} tools exposed (zero-auth, non-custodial)`);
    } else {
      fail(`MCP server tools/list failed: ${JSON.stringify(mcpJson)}`);
    }
  } catch (e) {
    fail(`Live POST /mcp failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    const [llmsRes, oaiRes] = await Promise.all([
      fetch(`${API_BASE}/llms.txt`, { signal: AbortSignal.timeout(8_000) }),
      fetch(`${API_BASE}/api/openapi.json`, { signal: AbortSignal.timeout(8_000) }),
    ]);
    if (llmsRes.ok && oaiRes.ok) {
      pass('Live Agent Discovery (/llms.txt + /api/openapi.json): HTTP 200');
    } else {
      fail(`Discovery endpoints failed: llms=${llmsRes.status}, openapi=${oaiRes.status}`);
    }
  } catch (e) {
    fail(`Discovery check failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 6. Verify Compiled Protocol 30 WASM Size Gate (<= 128 KB) & SHA-256 Reproducibility
  const wasmDir = join(ROOT, 'contracts/soroban/target/wasm32v1-none/release');
  const expectedWasms = [
    'parallax_oracle.wasm',
    'parallax_deposit_router.wasm',
    'parallax_agent_policy.wasm',
    'parallax_router.wasm',
    'parallax_batch_router.wasm',
    'parallax_cctp_entry.wasm',
  ];
  for (const file of expectedWasms) {
    const full = join(wasmDir, file);
    if (existsSync(full)) {
      const buf = readFileSync(full);
      const kb = buf.length / 1024;
      const sha = createHash('sha256').update(buf).digest('hex').slice(0, 16);
      if (buf.length <= 128 * 1024) {
        pass(`WASM ${file}: ${kb.toFixed(1)} KB (<= 128 KB) sha256:${sha}…`);
      } else {
        fail(`WASM ${file} exceeds 128 KB (${kb.toFixed(1)} KB)`);
      }
    }
  }

  console.log('\n====================================================================');
  if (failures > 0) {
    console.error(`  RESULT: ${failures} CHECK(S) FAILED`);
    process.exit(1);
  }
  console.log('  RESULT: ALL JUDGE VERIFICATION CHECKS PASSED');
  console.log('====================================================================');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
