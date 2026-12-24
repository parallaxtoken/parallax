import { StablecoinSwapClient } from '@/components/StablecoinSwapClient';

export const metadata = {
  title: 'Swap — Parallax',
  description:
    'Non-custodial cross-chain USDC & XLM swap across Stellar, Base, Binance (BSC), and Solana over Circle CCTP V2.',
};

export default function SwapPage() {
  return <StablecoinSwapClient />;
}
