import { ExternalLink } from 'lucide-react';
import { ChainLogo, type NetworkLogoId } from './NetworkSelect';

export interface IssuerToken {
  symbol: string;
  token: string;
}

/**
 * For stocks the site cannot order yet: shows only the networks this stock's own
 * issuers put it on. It never offers a different stock in its place.
 */
export function IssuerNetworks({
  ticker,
  bnbTokens,
  robinhoodAddress,
}: {
  ticker: string;
  bnbTokens: IssuerToken[];
  robinhoodAddress: string | null;
}) {
  const networks: Array<{ id: NetworkLogoId; name: string; tokens: Array<{ label: string; href: string }> }> = [];
  if (bnbTokens.length > 0) {
    networks.push({
      id: 'bsc',
      name: 'BNB Chain',
      tokens: bnbTokens.map((t) => ({ label: t.symbol, href: `https://bscscan.com/token/${t.token}` })),
    });
  }
  if (robinhoodAddress) {
    networks.push({
      id: 'robinhood',
      name: 'Robinhood',
      tokens: [{ label: `${ticker} (RH)`, href: `https://robinhoodchain.blockscout.com/token/${robinhoodAddress}` }],
    });
  }

  return (
    <div className="mt-4 space-y-3">
      <p className="text-sm text-graphite">Ordering {ticker} isn&apos;t available here yet.</p>
      <ul aria-label={`Networks for ${ticker}`} className="space-y-2">
        {networks.map((network) => (
          <li key={network.id} className="flex items-center justify-between gap-2.5 rounded-xl border border-rule bg-paper px-3 py-2.5">
            <span className="flex items-center gap-2.5 text-sm font-semibold text-ink">
              <ChainLogo id={network.id} className="size-6 shrink-0" />
              {network.name}
            </span>
            <span className="flex flex-wrap justify-end gap-x-3 gap-y-1">
              {network.tokens.map((t) => (
                <a
                  key={t.href}
                  href={t.href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-net hover:underline"
                >
                  {t.label}
                  <ExternalLink className="size-3" />
                </a>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
