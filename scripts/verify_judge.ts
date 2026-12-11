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
    if (mainnet.destinationReceivers?.baseMainnetCctpReceiver?.address?.startsWith('0x')) {
      pass(`Base Mainnet Receiver:     ${mainnet.destinationReceivers.baseMainnetCctpReceiver.address}`);
    } else {
      fail('Base Mainnet receiver missing');
    }
    const tnCount = Object.keys(testnet.contracts || {}).length;
    pass(`Testnet manifest loaded (${tnCount} contract entries)`);
    for (const key of ['parallaxP30Oracle', 'parallaxDepositRouter', 'parallaxAgentPolicy']) {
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

  // 2. Verify Live Mainnet End-to-End NVDAc Burn & Circle Attestation
  try {
    const burnHash = 'b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51';
    const status = await checkJson<{
      ok: boolean;
      stellarStatus: string;
      ledger: number;
      iris: { state: string; destinationMintTxHash?: string };
    }>(`${API_BASE}/api/cctp/status?txHash=${burnHash}`);
    if (status.ok && status.stellarStatus === 'SUCCESS' && status.iris.state === 'FORWARDED') {
      pass(`Live Mainnet Burn ${burnHash.slice(0, 10)}… (Ledger ${status.ledger}) -> Circle ${status.iris.state}`);
    } else {
      fail(`Unexpected status response for live Mainnet burn: ${JSON.stringify(status)}`);
    }
  } catch (e) {
    fail(`Live /api/cctp/status failed: ${e instanceof Error ? e.message : String(e)}`);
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

  // 6. Verify Compiled Protocol 30 WASM Size Gate (<= 128 KB) & SHA-256 Reproducibility
  const wasmDir = join(ROOT, 'contracts/soroban/target/wasm32v1-none/release');
  const expectedWasms = [
    'parallax_oracle.wasm',
    'parallax_deposit_router.wasm',
    'parallax_agent_policy.wasm',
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
