/**
 * Plan keeper for `ParallaxAgentVault` (Stellar Testnet).
 *
 * Anyone may call `run_plan`; the plan fixes the stock, amount, delivery wallet and price
 * limit, and the caller passes only Circle's current forwarding fee. The keeper finds due
 * plans, checks each with a simulation, and, only when given a signing key, submits it.
 * Without a key it reports what is due and changes nothing.
 */

import { fetchCircleForwardFee } from '@parallaxtoken/stellar-sdk';
import { Keypair, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { planOwners } from './events';
import { AGENT_NETWORK, STELLAR_ACCOUNT, fetchVaultEvents, plain, vaultClient } from './vault';

export interface PlanCheck {
  owner: string;
  planId: string;
  ticker: string;
  amountUsdc: number;
  nextRunAt: number;
  state: 'not_due' | 'paused' | 'ended' | 'due' | 'refused' | 'fee_above_ceiling' | 'submitted' | 'failed';
  detail?: string;
  txHash?: string;
}

interface PlanRead {
  plan_id: bigint;
  paused: boolean;
  next_run_at: bigint;
  terms: {
    ticker: string;
    amount_usdc: bigint;
    end_at: bigint;
    route: { destination_domain: number; max_forward_fee: bigint };
  };
}

export async function runDuePlans(opts: {
  /** Stellar secret key of a funded Testnet account that pays the fee. Omit for a dry run. */
  keeperSecret?: string;
  /** Owners to check besides those found in the vault's recent `plan_created` events. */
  owners?: string[];
  now?: number;
} = {}) {
  const v = vaultClient();
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const events = await fetchVaultEvents(v.server);
  const owners = [...new Set([...planOwners(events), ...(opts.owners ?? [])])].filter((o) => STELLAR_ACCOUNT.test(o));
  const keeper = opts.keeperSecret ? Keypair.fromSecret(opts.keeperSecret) : null;
  const checks: PlanCheck[] = [];

  for (const owner of owners) {
    const ids = await v.plans(owner);
    for (const rawId of ids) {
      const planId = BigInt(rawId);
      const plan = (await v.getPlan(owner, planId)) as PlanRead | null;
      if (!plan) continue;
      const base: PlanCheck = {
        owner,
        planId: planId.toString(),
        ticker: String(plan.terms.ticker),
        amountUsdc: Number(plan.terms.amount_usdc) / 1e7,
        nextRunAt: Number(plan.next_run_at),
        state: 'not_due',
      };
      if (plan.paused) { checks.push({ ...base, state: 'paused' }); continue; }
      if (now > Number(plan.terms.end_at)) { checks.push({ ...base, state: 'ended' }); continue; }
      if (now < Number(plan.next_run_at)) { checks.push(base); continue; }

      const domain = Number(plan.terms.route.destination_domain);
      let fee: bigint;
      try {
        fee = await fetchCircleForwardFee(domain, { sandbox: true });
      } catch (e) {
        checks.push({ ...base, state: 'failed', detail: `Circle fee: ${(e as Error).message}` });
        continue;
      }
      if (fee > BigInt(plan.terms.route.max_forward_fee)) {
        checks.push({ ...base, state: 'fee_above_ceiling', detail: `Circle asks ${Number(fee) / 1e7} USDC; the plan allows ${Number(plan.terms.route.max_forward_fee) / 1e7}` });
        continue;
      }

      const op = v.buildRunPlanOp(owner, planId, fee);
      const sim = await v.simulate(op, keeper?.publicKey());
      if (!sim.ok) { checks.push({ ...base, state: 'refused', detail: sim.error }); continue; }
      if (!keeper) { checks.push({ ...base, state: 'due', detail: 'dry run: no keeper key' }); continue; }

      try {
        const prepared = TransactionBuilder.fromXDR(await v.prepare(keeper.publicKey(), op), AGENT_NETWORK.networkPassphrase);
        prepared.sign(keeper);
        const sent = await v.server.sendTransaction(prepared);
        if (sent.status === 'ERROR') throw new Error(`rejected: ${JSON.stringify(plain(sent.errorResult))}`);
        const done = await v.server.pollTransaction(sent.hash, { attempts: 20 });
        if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`finished with ${done.status}`);
        checks.push({ ...base, state: 'submitted', txHash: sent.hash });
      } catch (e) {
        checks.push({ ...base, state: 'failed', detail: (e as Error).message });
      }
    }
  }

  return {
    ...AGENT_NETWORK,
    mode: keeper ? 'live' : 'dry-run',
    keeper: keeper?.publicKey() ?? null,
    checkedAt: new Date(now * 1000).toISOString(),
    ownersChecked: owners.length,
    plans: checks,
  };
}
