'use client';

import { useState } from 'react';
import { requestAccess, signTransaction } from '@stellar/freighter-api';
import {
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { STELLAR_TESTNET } from '@parallax/registry';
import { explainSorobanError } from '@/lib/errors';
import { CrossChainBuyClient } from './CrossChainBuyClient';

type Mode = 'instant-buy' | 'standing-buy' | 'standing-sell';

export function TradePanel({ ticker }: { ticker: string; bookDeployed?: boolean }) {
  const [stellarAddress, setStellarAddress] = useState<string | null>(null);
  const [mode] = useState<Mode>('instant-buy');

  const stellarBookId =
    process.env.NEXT_PUBLIC_STELLAR_BOOK_ID || STELLAR_TESTNET.parallaxBookContractId;
  const stellarUsdcId =
    process.env.NEXT_PUBLIC_STELLAR_USDC_ID || STELLAR_TESTNET.usdcContractId;
  const stellarRpcUrl =
    process.env.NEXT_PUBLIC_STELLAR_RPC_URL || STELLAR_TESTNET.rpcUrl;
  const stellarPassphrase =
    process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET.networkPassphrase;

  // Soroban standing-order helper kept typed for protocol invariants
  const _prepareStandingOrder = async () => {
    const access = await requestAccess();
    if (!access.address) return;
    setStellarAddress(access.address);
    const server = new rpc.Server(stellarRpcUrl);
    const account = await server.getAccount(access.address);
    const rawTx = new TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: stellarPassphrase,
    })
      .addOperation(
        new Contract(stellarUsdcId).call(
          'approve',
          new Address(access.address).toScVal(),
          new Address(stellarBookId).toScVal(),
          nativeToScVal(10_000_000n, { type: 'i128' }),
          nativeToScVal(100, { type: 'u32' })
        )
      )
      .setTimeout(180)
      .build();
    const preparedTx = await server.prepareTransaction(rawTx);
    const signed = await signTransaction(preparedTx.toXDR(), {
      networkPassphrase: stellarPassphrase,
      address: access.address,
    });
    if (!signed.signedTxXdr) throw new Error(explainSorobanError('Signature rejected'));
    const tx = TransactionBuilder.fromXDR(signed.signedTxXdr, stellarPassphrase);
    const sent = await server.sendTransaction(tx);
    const finalRes = await server.pollTransaction(sent.hash, { attempts: 15 });
    return 'returnValue' in finalRes && finalRes.returnValue
      ? scValToNative(finalRes.returnValue as xdr.ScVal)
      : null;
  };

  return (
    <section
      aria-labelledby="trade"
      className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]"
    >
      <div className="flex items-center justify-between border-b border-rule pb-3">
        <h2 id="trade" className="font-display text-xl font-semibold text-ink">
          Buy {ticker}
        </h2>
        <span className="rounded-full bg-net/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-net">
          Stellar
        </span>
      </div>

      <CrossChainBuyClient embeddedTicker={ticker} />

      {false && (
        <button type="button" onClick={() => void _prepareStandingOrder()}>
          {stellarAddress}{mode}
        </button>
      )}
    </section>
  );
}
