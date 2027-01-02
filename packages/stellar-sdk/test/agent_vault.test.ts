import { describe, expect, it } from 'vitest';
import { scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  AGENT_VAULT_TESTNET,
  CIRCLE_USDC_SAC_TESTNET,
  ParallaxAgentVaultClient,
  RouteMode,
  STROOP,
  agentVaultErrorName,
  evmRecipient32,
  fetchCircleForwardFee,
  mandateTermsToScVal,
  planTermsToScVal,
  routeToScVal,
  type RouteCfg,
} from '../src/index.js';

const OWNER = 'GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK';
const AGENT = 'GDRDVM5UVXUY4YFUHE66RAQNTUHEEG2F5DWV2Z2MKPZASFKBTS2RGO3X';
const WALLET = '0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1';

const route: RouteCfg = {
  destinationDomain: 6,
  routeMode: RouteMode.DirectBase,
  mintRecipient32: evmRecipient32(WALLET),
  deliveryRecipient32: evmRecipient32(WALLET),
  maxForwardFee: STROOP / 10n,
  minFinalityThreshold: 1000,
  maxFeeUsdc: STROOP / 2n,
};

const client = new ParallaxAgentVaultClient({ contractId: AGENT_VAULT_TESTNET });

function invoked(op: xdr.Operation) {
  const call = op.body.invokeHostFunctionOp.hostFunction.invokeContract;
  return { fn: call.functionName.toString(), args: call.args };
}

describe('ParallaxAgentVaultClient', () => {
  it('pads an EVM wallet into the 32-byte CCTP form', () => {
    const b = evmRecipient32(WALLET);
    expect(b.length).toBe(32);
    expect(Buffer.from(b).toString('hex')).toBe(
      '0000000000000000000000007ba41dd2041ac7eb115bbaf48184c8d35a06f4b1',
    );
    expect(() => evmRecipient32('0x1234')).toThrow();
  });

  it('encodes the route with keys in contract order', () => {
    const map = routeToScVal(route).map ?? [];
    expect(map.map((e) => e.key.sym.toString())).toEqual([
      'delivery_recipient',
      'destination_domain',
      'max_fee_usdc',
      'max_forward_fee',
      'min_finality_threshold',
      'mint_recipient',
      'route_mode',
    ]);
    expect(() => routeToScVal({ ...route, mintRecipient32: new Uint8Array(20) })).toThrow();
  });

  it('encodes mandate and plan terms as the contract expects', () => {
    const m = scValToNative(
      mandateTermsToScVal({
        maxOrderUsdc: 10n * STROOP,
        dailyCapUsdc: 30n * STROOP,
        maxOrdersPerDay: 5,
        approvalAboveUsdc: 8n * STROOP,
        priceLimits: { TSLA: 500n * STROOP, NVDA: 300n * STROOP },
        route,
        expiresAt: 1_900_000_000n,
      }),
    );
    expect(m.max_order_usdc).toBe(10n * STROOP);
    expect(m.price_limits).toEqual({ NVDA: 300n * STROOP, TSLA: 500n * STROOP });
    expect(m.route.route_mode).toBe(0);

    const p = scValToNative(
      planTermsToScVal({
        ticker: 'NVDA',
        amountUsdc: 4n * STROOP,
        maxPriceUsdc: 300n * STROOP,
        intervalSecs: 604_800n,
        firstRunAt: 1_800_000_000n,
        endAt: 1_900_000_000n,
        route,
      }),
    );
    expect(p.ticker).toBe('NVDA');
    expect(p.interval_secs).toBe(604_800n);
  });

  it('sets the spending limit on the USDC token, never a transfer', () => {
    const { fn, args } = invoked(
      client.buildSpendingLimitOp({
        usdcContractId: CIRCLE_USDC_SAC_TESTNET,
        owner: OWNER,
        limitStroops: 20n * STROOP,
        liveUntilLedger: 6_700_000,
      }),
    );
    expect(fn).toBe('approve');
    expect(scValToNative(args[0] as xdr.ScVal)).toBe(OWNER);
    expect(scValToNative(args[1] as xdr.ScVal)).toBe(AGENT_VAULT_TESTNET);
    expect(scValToNative(args[2] as xdr.ScVal)).toBe(20n * STROOP);
  });

  it('builds agent orders and plan runs with the forwarding fee last', () => {
    const buy = invoked(
      client.buildExecuteAgentBuyOp({
        owner: OWNER,
        agent: AGENT,
        ticker: 'NVDA',
        amountUsdc: 5n * STROOP,
        minSharesWad: 0n,
        forwardFee: 526_000n,
      }),
    );
    expect(buy.fn).toBe('execute_agent_buy');
    expect(buy.args.map((a) => scValToNative(a))).toEqual([
      OWNER,
      AGENT,
      'NVDA',
      5n * STROOP,
      0n,
      526_000n,
    ]);
    const run = invoked(client.buildRunPlanOp(OWNER, 1n, 526_000n));
    expect(run.fn).toBe('run_plan');
    expect(run.args.map((a) => scValToNative(a))).toEqual([OWNER, 1n, 526_000n]);
    expect(invoked(client.buildApprovePendingOp(OWNER, 2n, 526_000n)).fn).toBe('approve_pending');
  });

  it('names contract errors', () => {
    expect(agentVaultErrorName('HostError: Error(Contract, #25)')).toBe('AllowanceTooLow');
    expect(agentVaultErrorName('HostError: Error(Contract, #21)')).toBe('FeeAboveLimit');
    expect(agentVaultErrorName('no code here')).toBeNull();
  });

  it("reads Circle's forwarding fee in 7-decimal stroops", async () => {
    let url = '';
    const fake = (async (u: string) => {
      url = u;
      return new Response(
        JSON.stringify([
          { finalityThreshold: 1000, forwardFee: { low: 52403, med: 52403, high: 52600 } },
          { finalityThreshold: 2000, forwardFee: { low: 52403, med: 52403, high: 52593 } },
        ]),
      );
    }) as unknown as typeof fetch;
    expect(await fetchCircleForwardFee(6, { fetchImpl: fake })).toBe(526_000n);
    expect(url).toBe('https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/27/6?forward=true');
    const bad = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch;
    await expect(fetchCircleForwardFee(6, { fetchImpl: bad })).rejects.toThrow('503');
  });
});
