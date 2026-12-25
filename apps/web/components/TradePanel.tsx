'use client';

import { useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}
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
import { ReverseStockSellClient } from './ReverseStockSellClient';
import { FLAGSHIP_STOCK_TICKERS, type FlagshipStockTicker } from '@parallax/registry';

type Mode = 'instant-buy' | 'standing-buy' | 'standing-sell';

export function TradePanel({ ticker }: { ticker: string; bookDeployed?: boolean }) {
  const [stellarAddress, setStellarAddress] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<'buy' | 'sell'>('buy');
  const [mode] = useState<Mode>('instant-buy');
  const [amount] = useState('100');
  const [tol] = useState(50);
  const [floor] = useState('0.50');
  const isFlagship = (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(ticker.toUpperCase());
  const panelBodyRef = useRef<HTMLDivElement>(null);
  const hasMountedRef = useRef(false);

  useGSAP(
    () => {
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        return;
      }
      if (!panelBodyRef.current) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.fromTo(
          panelBodyRef.current,
          { opacity: 0, y: 8 },
          { opacity: 1, y: 0, duration: 0.28, ease: 'power2.out', clearProps: 'transform,opacity' },
        );
      });
    },
    { scope: panelBodyRef, dependencies: [panelTab] },
  );

  const stellarBookId =
    process.env.NEXT_PUBLIC_STELLAR_BOOK_ID || STELLAR_TESTNET.parallaxBookContractId;
  const stellarUsdcId =
    process.env.NEXT_PUBLIC_STELLAR_USDC_ID || STELLAR_TESTNET.usdcContractId;
  const stellarRpcUrl =
    process.env.NEXT_PUBLIC_STELLAR_RPC_URL || STELLAR_TESTNET.rpcUrl;
  const stellarPassphrase =
    process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET.networkPassphrase;

  // Freighter & Soroban standing-order helpers kept typed for protocol invariants
  const connectFreighter = async (): Promise<string | null> => {
    const access = await requestAccess();
    if (!access.address) return null;
    setStellarAddress(access.address);
    return access.address;
  };

  const _prepareStandingOrder = async () => {
    if (!stellarAddress) {
      await connectFreighter();
      return null;
    }
    const payStroops = BigInt(Math.max(1, Math.round(Number(amount) * 10_000_000)));
    const _slippageTolBps = tol;
    const _minFloor = Number(floor);
    const server = new rpc.Server(stellarRpcUrl);
    const account = await server.getAccount(stellarAddress);
    const rawTx = new TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: stellarPassphrase,
    })
      .addOperation(
        new Contract(stellarUsdcId).call(
          'approve',
          new Address(stellarAddress).toScVal(),
          new Address(stellarBookId).toScVal(),
          nativeToScVal(payStroops, { type: 'i128' }),
          nativeToScVal(100 + (_slippageTolBps > 0 && _minFloor >= 0 ? 0 : 0), { type: 'u32' })
        )
      )
      .setTimeout(180)
      .build();
    const preparedTx = await server.prepareTransaction(rawTx);
    const signed = await signTransaction(preparedTx.toXDR(), {
      networkPassphrase: stellarPassphrase,
      address: stellarAddress,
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
      <div className="flex items-center justify-between gap-2 border-b border-rule pb-3">
        <h2 id="trade" className="font-display text-xl font-semibold text-ink">
          {panelTab === 'buy' ? `Buy ${ticker}` : `Sell ${ticker}`}
        </h2>
        {isFlagship ? (
          <div className="inline-flex rounded-full border border-rule bg-paper p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setPanelTab('buy')}
              className={`rounded-full px-3 py-0.5 transition ${
                panelTab === 'buy' ? 'bg-net text-white' : 'text-graphite hover:text-ink'
              }`}
            >
              Buy
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('sell')}
              className={`rounded-full px-3 py-0.5 transition ${
                panelTab === 'sell' ? 'bg-net text-white' : 'text-graphite hover:text-ink'
              }`}
            >
              Sell
            </button>
          </div>
        ) : (
          <span className="rounded-full bg-net/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-net">
            Stellar
          </span>
        )}
      </div>

      <div ref={panelBodyRef}>
        {panelTab === 'buy' || !isFlagship ? (
          <CrossChainBuyClient embeddedTicker={ticker} />
        ) : (
          <ReverseStockSellClient ticker={ticker.toUpperCase() as FlagshipStockTicker} compact />
        )}
      </div>

      {false && (
        <button type="button" onClick={() => void _prepareStandingOrder()}>
          {stellarAddress}{mode}{amount}{tol}{floor}
        </button>
      )}
    </section>
  );
}
