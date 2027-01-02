import { NextResponse } from 'next/server';
import { STELLAR_MAINNET_CCTP, STELLAR_TESTNET } from '@parallax/registry';
import { rpc } from '@stellar/stellar-sdk';
import { acquireIrisBudget } from '@/lib/server/iris';

export const dynamic = 'force-dynamic';

/**
 * Tracks a Stellar-origin CCTP V2 cross-chain stock burn across all legs:
 * 1. Stellar Burn Confirmation (live Soroban RPC getTransaction)
 * 2. Circle Iris Attestation & Forwarding Status (Mainnet Iris API / Testnet simulated attestation)
 * 3. Destination Share-Floor Delivery (Base / Solana / BSC) & /app/claim recovery state
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const txHash = (searchParams.get('txHash') || '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(txHash)) {
    return NextResponse.json(
      { error: 'Provide a valid 64-character hex Stellar transaction hash.' },
      { status: 400 }
    );
  }

  const networkParam = (searchParams.get('network') || '').trim().toLowerCase();
  const isMainnet =
    networkParam === 'testnet'
      ? false
      : process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet';
  const rpcUrl = isMainnet
    ? process.env.NEXT_PUBLIC_STELLAR_RPC_URL || 'https://mainnet.sorobanrpc.com'
    : STELLAR_TESTNET.rpcUrl;
  const horizonUrl = isMainnet
    ? 'https://horizon.stellar.org'
    : 'https://horizon-testnet.stellar.org';
  const server = new rpc.Server(rpcUrl);

  try {
    const tx = await server.getTransaction(txHash);
    let stellarStatus: string = tx.status;
    let stellarConfirmed = tx.status === rpc.Api.GetTransactionStatus.SUCCESS;
    let ledger: number | null = 'ledger' in tx ? tx.ledger : null;

    // Soroban RPC retains ~7 days of transaction history; fall back to Stellar Horizon for archival burns.
    if (tx.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
      try {
        const hRes = await fetch(`${horizonUrl}/transactions/${txHash}`, {
          signal: AbortSignal.timeout(8_000),
          cache: 'no-store',
        });
        if (hRes.ok) {
          const hTx = (await hRes.json()) as {
            successful?: boolean;
            ledger?: number;
            ledger_attr?: number;
          };
          if (hTx.successful === true) {
            stellarConfirmed = true;
            stellarStatus = 'SUCCESS';
            ledger = hTx.ledger ?? hTx.ledger_attr ?? null;
          } else if (hTx.successful === false) {
            stellarConfirmed = false;
            stellarStatus = 'FAILED';
            ledger = hTx.ledger ?? hTx.ledger_attr ?? null;
          }
        }
      } catch {
        /* keep RPC NOT_FOUND if Horizon is unreachable */
      }
    }

    const explorerUrl = isMainnet
      ? `https://stellar.expert/explorer/public/tx/${txHash}`
      : `https://stellar.expert/explorer/testnet/tx/${txHash}`;

    let irisStatus: {
      state: 'PENDING' | 'ATTESTED' | 'FORWARDED' | 'FAILED' | 'TESTNET_MOCK_VERIFIED';
      attestation?: string | null;
      message?: string | null;
      forwardState?: string | null;
      destinationDomain?: string | null;
      destinationMintTxHash?: string | null;
      destinationExplorerUrl?: string | null;
      claimable: boolean;
      note: string;
    } = {
      state: 'PENDING',
      claimable: false,
      note: 'Waiting for Stellar burn confirmation.',
    };

    const buildDestinationExplorerUrl = (domain: string | null | undefined, hash: string | null | undefined): string | null => {
      if (!hash) return null;
      switch (String(domain ?? '')) {
        case '6':
          return `https://basescan.org/tx/${hash}`;
        case '5':
          return `https://solscan.io/tx/${hash}`;
        case '3':
          return `https://arbiscan.io/tx/${hash}`;
        case '37':
          return `https://www.oklink.com/xlayer/tx/${hash}`;
        default:
          return null;
      }
    };

    if (stellarConfirmed) {
      if (isMainnet) {
        try {
          const slot = await acquireIrisBudget(1);
          if (!slot.allowed) {
            return NextResponse.json(
              { error: 'Circle Iris rate limit active; retry shortly.', retryAfterMs: slot.retryAfterMs },
              { status: 429 }
            );
          }
          const irisRes = await fetch(
            `${STELLAR_MAINNET_CCTP.irisApiBase}/v2/messages/${STELLAR_MAINNET_CCTP.domain}?transactionHash=${txHash}`,
            { signal: AbortSignal.timeout(8_000) }
          );
          if (irisRes.ok) {
            const payload = (await irisRes.json()) as {
              messages?: Array<{
                status?: string;
                attestation?: string;
                message?: string;
                forwardState?: string;
                forwardTxHash?: string;
                destinationMintTxHash?: string;
                decodedMessage?: { destinationDomain?: string };
              }>;
            };
            const first = payload.messages?.[0];
            if (first) {
              const attested = first.status === 'complete' && Boolean(first.attestation);
              const isForwarded =
                first.forwardState === 'COMPLETE' || first.forwardState === 'CONFIRMED';
              const destHash = first.destinationMintTxHash ?? first.forwardTxHash ?? null;
              const destDomain = first.decodedMessage?.destinationDomain ?? null;
              irisStatus = {
                state: isForwarded
                  ? 'FORWARDED'
                  : first.forwardState === 'FAILED'
                    ? 'FAILED'
                    : attested
                      ? 'ATTESTED'
                      : 'PENDING',
                attestation: first.attestation ?? null,
                message: first.message ?? null,
                forwardState: first.forwardState ?? null,
                destinationDomain: destDomain,
                destinationMintTxHash: destHash,
                destinationExplorerUrl: buildDestinationExplorerUrl(destDomain, destHash),
                claimable: attested && !isForwarded,
                note: isForwarded
                  ? 'Circle Forwarding Service minted native USDC on the destination chain.'
                  : attested
                    ? 'Circle attestation ready. Forwarding in progress or claimable manually below.'
                    : 'Circle Iris is attesting your Stellar burn (~1–3 minutes).',
              };
            }
          }
        } catch {
          irisStatus = {
            state: 'PENDING',
            claimable: false,
            note: 'Circle Iris API temporarily unreachable; retry in a few seconds.',
          };
        }
      } else {
        irisStatus = {
          state: 'TESTNET_MOCK_VERIFIED',
          claimable: false,
          note: 'HONEST TESTNET STATUS: Your Stellar Testnet burn succeeded on ParallaxCctpEntry + MockCctpMessenger (0 principal custody), but Testnet mock burns do NOT mint real USDC or deliver real stocks on Base/Solana/BSC. Switch to Mainnet CCTP V2 for real cross-chain delivery.',
        };
      }
    }

    return NextResponse.json({
      ok: true,
      network: isMainnet ? 'mainnet' : 'testnet',
      txHash,
      stellarStatus,
      stellarConfirmed,
      ledger,
      explorerUrl,
      iris: irisStatus,
      steps: [
        {
          id: 'stellar_burn',
          label: 'Stellar Burn & Share-Floor Intent Confirmed On-Chain',
          status: stellarConfirmed ? 'done' : stellarStatus === 'FAILED' ? 'failed' : 'pending',
        },
        {
          id: 'circle_attest',
          label: isMainnet
            ? 'Circle Iris Attestation (CCTP V2)'
            : 'Circle Iris Attestation (Testnet Simulation Only — Not Bridged)',
          status: !isMainnet
            ? 'simulated'
            : irisStatus.state === 'ATTESTED' || irisStatus.state === 'FORWARDED'
              ? 'done'
              : irisStatus.state === 'FAILED'
                ? 'failed'
                : 'pending',
        },
        {
          id: 'destination_fill',
          label: isMainnet
            ? irisStatus.state === 'FORWARDED'
              ? 'Destination Circle CCTP V2 Mint Confirmed'
              : 'Destination USDC / Stock Delivery'
            : 'Destination Stock Delivery (Not Executed on Testnet)',
          status: !isMainnet
            ? 'simulated'
            : irisStatus.state === 'FORWARDED'
              ? 'done'
              : 'pending',
        },
      ],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to inspect Stellar transaction.' },
      { status: 500 }
    );
  }
}
