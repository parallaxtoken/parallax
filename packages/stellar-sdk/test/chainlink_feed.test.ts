import { describe, expect, it } from 'vitest';
import {
  CHAINLINK_STELLAR_MAINNET_FEEDS,
  CHAINLINK_STELLAR_MAINNET_PROXY,
  ChainlinkStellarFeedClient,
  formatChainlinkPrice,
  isChainlinkRoundFresh,
  parseChainlinkDataId,
} from '../src/contracts/chainlink_feed.js';

describe('ChainlinkStellarFeedClient (Stellar Mainnet Data Feeds Proxy)', () => {
  it('parses valid 32-byte data_id hex strings and rejects malformed inputs', () => {
    const btc = parseChainlinkDataId(CHAINLINK_STELLAR_MAINNET_FEEDS.BTC_USD);
    expect(btc).toBeInstanceOf(Uint8Array);
    expect(btc.length).toBe(32);
    expect(btc[0]).toBe(0x01);
    expect(btc[1]).toBe(0xa0);

    expect(() => parseChainlinkDataId('0x1234')).toThrow(/Invalid Chainlink data_id/);
    expect(() => parseChainlinkDataId('not-hex')).toThrow(/Invalid Chainlink data_id/);
  });

  it('enforces fail-closed freshness and positive price guards', () => {
    const now = 1_800_000_000;
    expect(isChainlinkRoundFresh({ answer: 95_000_00000000n, timestamp: BigInt(now - 60) }, 300, now)).toBe(true);
    expect(isChainlinkRoundFresh({ answer: 95_000_00000000n, timestamp: BigInt(now - 301) }, 300, now)).toBe(false);
    expect(isChainlinkRoundFresh({ answer: 0n, timestamp: BigInt(now) }, 300, now)).toBe(false);
    expect(isChainlinkRoundFresh({ answer: -10n, timestamp: BigInt(now) }, 300, now)).toBe(false);
    expect(isChainlinkRoundFresh({ answer: 100n, timestamp: BigInt(now) }, 0, now)).toBe(false);
  });

  it('formats scaled integer Chainlink answers cleanly without float loss', () => {
    expect(formatChainlinkPrice(13_542_000_000n, 8)).toBe('135.42000000');
    expect(formatChainlinkPrice(500_000n, 8)).toBe('0.00500000');
    expect(formatChainlinkPrice(42n, 0)).toBe('42');
    expect(() => formatChainlinkPrice(1n, 19)).toThrow(/Unsupported Chainlink decimals/);
  });

  it('defaults to the verified live Stellar Mainnet proxy contract', () => {
    const client = new ChainlinkStellarFeedClient();
    expect(client.proxyContractId).toBe(CHAINLINK_STELLAR_MAINNET_PROXY);
  });
});
