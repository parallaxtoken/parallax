import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import {
  DVP_ROUTER_ERRORS,
  ParallaxDvpRouterClient,
  encodeCusip9,
} from '../src/contracts/dvp_router.js';

const MOCK_CONTRACT = 'CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK';
const MOCK_ASSET_A = 'CAOZ7W4UWQABE4ODOEJXTHLAJABBQCFN5QWTHYCBN6YV7HEKAQNXUEQ4';
const MOCK_ASSET_B = 'CD7J2P4S6PL6ARDWJBPZQZDMNQWOOKIP5UHKW3RPU2YGOE2FTRDYBATZ';

describe('ParallaxDvpRouterClient (Lane 2 Zero-Custody Atomic DvP)', () => {
  it('encodes valid 9-char CUSIPs and rejects malformed values', () => {
    const buf = encodeCusip9('67066g104');
    expect(buf.length).toBe(9);
    expect(Buffer.from(buf).toString('ascii')).toBe('67066G104');
    expect(() => encodeCusip9('SHORT')).toThrow(/Invalid 9-character CUSIP/);
  });

  it('builds valid Soroban operations for atomic DvP buy and 24/7 collateral swap', () => {
    const client = new ParallaxDvpRouterClient({ contractId: MOCK_CONTRACT });
    const buyer = Keypair.random().publicKey();
    const maker = Keypair.random().publicKey();

    const buyOp = client.buildDvpBuyOp({
      buyer,
      maker,
      assetContractId: MOCK_ASSET_A,
      usdcAmountStroops: 280_0000000n,
      assetAmountUnits: 2_0000000n,
      minSharesWad: 2n * 10n ** 18n,
      maxPriceUsdcPerShareStroops: 150_0000000n,
      deadlineUnixSec: 1_800_000_300n,
    });
    expect(buyOp.toXDR().length).toBeGreaterThan(0);

    const swapOp = client.buildDvpSwapOp({
      partyA: buyer,
      partyB: maker,
      assetAContractId: MOCK_ASSET_A,
      amountA: 600_0000000n,
      assetBContractId: MOCK_ASSET_B,
      amountB: 1_0000000n,
      deadlineUnixSec: 1_800_000_300n,
    });
    expect(swapOp.toXDR().length).toBeGreaterThan(0);

    expect(() =>
      client.buildDvpBuyOp({
        buyer,
        maker,
        assetContractId: MOCK_ASSET_A,
        usdcAmountStroops: 0n,
        assetAmountUnits: 1n,
        minSharesWad: 1n,
        maxPriceUsdcPerShareStroops: 1n,
        deadlineUnixSec: 1_800_000_300n,
      })
    ).toThrow(/must be positive/);

    expect(DVP_ROUTER_ERRORS[6]).toBe('NotEligible');
    expect(DVP_ROUTER_ERRORS[7]).toBe('ShareFloorNotMet');
  });
});
