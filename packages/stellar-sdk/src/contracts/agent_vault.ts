/**
 * ParallaxAgentVaultClient
 *
 * Typed builders and reads for `ParallaxAgentVault`, the Soroban contract that lets an AI
 * agent or an auto-invest plan buy stocks for an owner within the owner's signed rules.
 *
 * The owner's USDC stays in the owner's own Stellar wallet (G...). The owner gives the
 * contract a USDC spending limit (`buildSpendingLimitOp`); each order pulls exactly its
 * amount from the owner's wallet and spends it in the same transaction.
 */

import {
  Account,
  Address,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  AGENT_VAULT_SIMULATION_SOURCE,
  DEFAULT_SOROBAN_TESTNET_RPC,
  STELLAR_TESTNET_PASSPHRASE,
} from '../constants.js';

/** 7-decimal USDC amounts, as the contract stores them (1 USDC = 10_000_000n). */
export type Stroops = bigint;

export enum RouteMode {
  DirectBase = 0,
  DirectSolana = 1,
  BaseToBscIntent = 2,
  DirectArbitrum = 3,
}

export interface RouteCfg {
  destinationDomain: number;
  routeMode: RouteMode;
  /** Receiver of the minted USDC on the destination network (32 bytes). */
  mintRecipient32: Uint8Array;
  /** The owner's wallet that receives the stock (32 bytes). */
  deliveryRecipient32: Uint8Array;
  /** Highest Circle forwarding fee accepted per order. */
  maxForwardFee: Stroops;
  minFinalityThreshold: number;
  /** Highest total fee accepted per order. */
  maxFeeUsdc: Stroops;
}

export interface MandateTerms {
  maxOrderUsdc: Stroops;
  dailyCapUsdc: Stroops;
  maxOrdersPerDay: number;
  /** Orders above this amount wait for the owner's approval. */
  approvalAboveUsdc: Stroops;
  /** Allowed tickers, each with the highest price per share the owner accepts. */
  priceLimits: Record<string, Stroops>;
  route: RouteCfg;
  /** Unix seconds. */
  expiresAt: bigint;
}

export interface PlanTerms {
  ticker: string;
  amountUsdc: Stroops;
  maxPriceUsdc: Stroops;
  intervalSecs: bigint;
  firstRunAt: bigint;
  endAt: bigint;
  route: RouteCfg;
}

export interface AgentVaultClientConfig {
  contractId: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}

/** Contract error codes (`VaultError`). */
export const AGENT_VAULT_ERRORS: Record<number, string> = {
  1: 'Paused',
  2: 'InvalidParams',
  3: 'InsufficientBalance',
  4: 'MandateNotFound',
  5: 'MandateInactive',
  6: 'TickerNotAllowed',
  7: 'OrderCapExceeded',
  8: 'DailyCapExceeded',
  9: 'OrderCountExceeded',
  10: 'LaunchOrderLimit',
  11: 'LaunchDailyLimit',
  12: 'PendingNotFound',
  13: 'PendingExpired',
  14: 'TooManyPending',
  15: 'PlanNotFound',
  16: 'PlanNotDue',
  17: 'PlanEnded',
  18: 'PlanPaused',
  19: 'TooManyPlans',
  20: 'DomainNotAllowed',
  21: 'FeeAboveLimit',
  22: 'EntryRejected',
  23: 'MathOverflow',
  24: 'InvariantViolated',
  25: 'AllowanceTooLow',
};

/** Reads `Error(Contract, #N)` out of a simulation or submission error. */
export function agentVaultErrorName(message: string): string | null {
  const m = /Error\(Contract, #(\d+)\)/.exec(message);
  if (!m) return null;
  return AGENT_VAULT_ERRORS[Number(m[1])] ?? `Error #${m[1]}`;
}

/** Left-pads a 20-byte EVM address into the 32-byte form CCTP uses. */
export function evmRecipient32(address: string): Uint8Array {
  const hex = address.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(hex)) {
    throw new Error('expected a 20-byte EVM address');
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 20; i++) {
    out[12 + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Circle's current forwarding fee for a Stellar -> `destinationDomain` transfer, in
 * 7-decimal USDC stroops. Circle charges the whole fee an order gives it, so pass this
 * value (not a guess) as `forwardFee`. Uses the `high` estimate.
 */
export async function fetchCircleForwardFee(
  destinationDomain: number,
  opts: { sandbox?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<Stroops> {
  const host = opts.sandbox === false ? 'iris-api.circle.com' : 'iris-api-sandbox.circle.com';
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(
    `https://${host}/v2/burn/USDC/fees/27/${destinationDomain}?forward=true`,
  );
  if (!res.ok) throw new Error(`Circle fee API returned ${res.status}`);
  const body = (await res.json()) as unknown;
  const rows = Array.isArray(body) ? body : [body];
  let best: bigint | null = null;
  for (const row of rows as Array<Record<string, unknown>>) {
    const f = row?.forwardFee as Record<string, unknown> | undefined;
    const v = f?.high ?? f?.med ?? f?.low;
    if (v === undefined || v === null) continue;
    const n = BigInt(String(v));
    if (best === null || n > best) best = n;
  }
  if (best === null) throw new Error('Circle fee API returned no forwarding fee');
  return best * 10n; // 6-decimal Circle units -> 7-decimal Stellar stroops
}

function entry(key: string, val: xdr.ScVal): xdr.ScMapEntry {
  return new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
}

/** Builds a `#[contracttype]` struct: a map with keys in byte order. */
function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const keys = Object.keys(fields).sort();
  return xdr.ScVal.scvMap(keys.map((k) => entry(k, fields[k] as xdr.ScVal)));
}

const i128 = (v: bigint) => nativeToScVal(v, { type: 'i128' });
const u32 = (v: number) => nativeToScVal(v, { type: 'u32' });
const u64 = (v: bigint) => nativeToScVal(v, { type: 'u64' });
const addr = (a: string) => new Address(a).toScVal();
const bytes32 = (b: Uint8Array, name: string) => {
  if (b.length !== 32) throw new Error(`${name} must be exactly 32 bytes`);
  return xdr.ScVal.scvBytes(Buffer.from(b));
};

export function routeToScVal(r: RouteCfg): xdr.ScVal {
  return struct({
    delivery_recipient: bytes32(r.deliveryRecipient32, 'deliveryRecipient32'),
    destination_domain: u32(r.destinationDomain),
    max_fee_usdc: i128(r.maxFeeUsdc),
    max_forward_fee: i128(r.maxForwardFee),
    min_finality_threshold: u32(r.minFinalityThreshold),
    mint_recipient: bytes32(r.mintRecipient32, 'mintRecipient32'),
    route_mode: u32(r.routeMode),
  });
}

export function mandateTermsToScVal(t: MandateTerms): xdr.ScVal {
  const tickers = Object.keys(t.priceLimits).sort();
  const limits = xdr.ScVal.scvMap(
    tickers.map(
      (k) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(k),
          val: i128(t.priceLimits[k] as bigint),
        }),
    ),
  );
  return struct({
    approval_above_usdc: i128(t.approvalAboveUsdc),
    daily_cap_usdc: i128(t.dailyCapUsdc),
    expires_at: u64(t.expiresAt),
    max_order_usdc: i128(t.maxOrderUsdc),
    max_orders_per_day: u32(t.maxOrdersPerDay),
    price_limits: limits,
    route: routeToScVal(t.route),
  });
}

export function planTermsToScVal(t: PlanTerms): xdr.ScVal {
  return struct({
    amount_usdc: i128(t.amountUsdc),
    end_at: u64(t.endAt),
    first_run_at: u64(t.firstRunAt),
    interval_secs: u64(t.intervalSecs),
    max_price_usdc: i128(t.maxPriceUsdc),
    route: routeToScVal(t.route),
    ticker: xdr.ScVal.scvSymbol(t.ticker),
  });
}

export class ParallaxAgentVaultClient {
  public readonly contractId: string;
  public readonly rpcUrl: string;
  public readonly networkPassphrase: string;
  public readonly contract: Contract;
  public readonly server: rpc.Server;

  constructor(config: AgentVaultClientConfig) {
    this.contractId = config.contractId;
    this.rpcUrl = config.rpcUrl ?? DEFAULT_SOROBAN_TESTNET_RPC;
    this.networkPassphrase = config.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;
    this.contract = new Contract(this.contractId);
    this.server = new rpc.Server(this.rpcUrl, { allowHttp: this.rpcUrl.startsWith('http://') });
  }

  // ----- owner -----

  /**
   * The owner's USDC spending limit for this contract, set on the USDC token itself.
   * The USDC stays in the owner's wallet; set `limitStroops` to 0n to stop all spending.
   */
  buildSpendingLimitOp(p: {
    usdcContractId: string;
    owner: string;
    limitStroops: Stroops;
    liveUntilLedger: number;
  }): xdr.Operation {
    return new Contract(p.usdcContractId).call(
      'approve',
      addr(p.owner),
      addr(this.contractId),
      i128(p.limitStroops),
      u32(p.liveUntilLedger),
    );
  }

  buildGrantMandateOp(owner: string, agent: string, terms: MandateTerms): xdr.Operation {
    return this.contract.call('grant_mandate', addr(owner), addr(agent), mandateTermsToScVal(terms));
  }

  buildRevokeMandateOp(owner: string, agent: string): xdr.Operation {
    return this.contract.call('revoke_mandate', addr(owner), addr(agent));
  }

  buildApprovePendingOp(owner: string, orderId: bigint, forwardFee: Stroops): xdr.Operation {
    return this.contract.call('approve_pending', addr(owner), u64(orderId), i128(forwardFee));
  }

  buildRejectPendingOp(owner: string, orderId: bigint): xdr.Operation {
    return this.contract.call('reject_pending', addr(owner), u64(orderId));
  }

  buildCreatePlanOp(owner: string, terms: PlanTerms): xdr.Operation {
    return this.contract.call('create_plan', addr(owner), planTermsToScVal(terms));
  }

  buildPausePlanOp(owner: string, planId: bigint, paused: boolean): xdr.Operation {
    return this.contract.call(
      'pause_plan',
      addr(owner),
      u64(planId),
      xdr.ScVal.scvBool(paused),
    );
  }

  buildCancelPlanOp(owner: string, planId: bigint): xdr.Operation {
    return this.contract.call('cancel_plan', addr(owner), u64(planId));
  }

  // ----- agent and keeper -----

  /** Signed by the agent's own key. Executes now, or waits for the owner if large. */
  buildExecuteAgentBuyOp(p: {
    owner: string;
    agent: string;
    ticker: string;
    amountUsdc: Stroops;
    minSharesWad: bigint;
    forwardFee: Stroops;
  }): xdr.Operation {
    return this.contract.call(
      'execute_agent_buy',
      addr(p.owner),
      addr(p.agent),
      xdr.ScVal.scvSymbol(p.ticker),
      i128(p.amountUsdc),
      i128(p.minSharesWad),
      i128(p.forwardFee),
    );
  }

  /** Anyone may run a due plan; the plan fixes everything but Circle's current fee. */
  buildRunPlanOp(owner: string, planId: bigint, forwardFee: Stroops): xdr.Operation {
    return this.contract.call('run_plan', addr(owner), u64(planId), i128(forwardFee));
  }

  /** Simulates, then returns an unsigned, ready-to-sign transaction envelope (XDR). */
  async prepare(source: string, op: xdr.Operation, timeoutSecs = 300): Promise<string> {
    const account = await this.server.getAccount(source);
    const tx = new TransactionBuilder(account, {
      fee: '1000000',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(timeoutSecs)
      .build();
    const prepared = await this.server.prepareTransaction(tx);
    return prepared.toXDR();
  }

  /**
   * Dry-runs an operation: `ok` with the decoded result, or the contract's error name.
   * Nothing is signed or sent.
   */
  async simulate<T = unknown>(
    op: xdr.Operation,
    source = AGENT_VAULT_SIMULATION_SOURCE,
  ): Promise<{ ok: true; result: T } | { ok: false; error: string }> {
    const tx = new TransactionBuilder(new Account(source, '0'), {
      fee: '100',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(30)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      return { ok: false, error: agentVaultErrorName(sim.error) ?? sim.error };
    }
    const retval = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    return { ok: true, result: (retval ? scValToNative(retval) : null) as T };
  }

  private async read<T>(method: string, ...args: xdr.ScVal[]): Promise<T> {
    const r = await this.simulate<T>(this.contract.call(method, ...args));
    if (!r.ok) throw new Error(`${method}: ${r.error}`);
    return r.result;
  }

  // ----- reads -----

  /** USDC the contract may spend for this owner now: min(spending limit, wallet balance). */
  spendable(owner: string): Promise<bigint> {
    return this.read('spendable', addr(owner));
  }

  getMandate(owner: string, agent: string): Promise<Record<string, unknown> | null> {
    return this.read('get_mandate', addr(owner), addr(agent));
  }

  pending(owner: string): Promise<Array<Record<string, unknown>>> {
    return this.read('pending', addr(owner));
  }

  plans(owner: string): Promise<bigint[]> {
    return this.read('plans', addr(owner));
  }

  getPlan(owner: string, planId: bigint): Promise<Record<string, unknown> | null> {
    return this.read('get_plan', addr(owner), u64(planId));
  }

  ownerSpentToday(owner: string): Promise<bigint> {
    return this.read('owner_spent_today', addr(owner));
  }

  launchLimits(): Promise<{ max_order_usdc: bigint; max_daily_per_owner_usdc: bigint }> {
    return this.read('launch_limits');
  }

  isPaused(): Promise<boolean> {
    return this.read('is_paused');
  }
}
