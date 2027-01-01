"""Rebuilds packages/registry/src/listings.generated.json: which stock token each venue can deliver.

Base: Coinbase `…c` tokens (plus the wrapped tokens the app already used), kept only when a live
KyberSwap price is within 5% of the same stock elsewhere. Robinhood: its official asset list.
Binance: the registry's bStocks, left out when there is no route or the price is more than 5% off.
Run from the repository root: python scripts/gen-listings.py
"""
import json, statistics, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
BSC_USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'
KNOWN_BASE = {'SPY': 'wtSPYM', 'QQQ': 'wtQQQM'}  # different funds, already offered by the app
OUT = 'packages/registry/src/listings.generated.json'


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'listing-check/1.0', 'Accept': 'application/json'})
    return json.load(urllib.request.urlopen(req, timeout=30))


def implied_price(chain, usdc, usdc_decimals, token, decimals):
    """USD per token when spending $100 through KyberSwap. None if there is no route, raises if it cannot be checked."""
    url = (f'https://aggregator-api.kyberswap.com/{chain}/api/v1/routes?tokenIn={usdc}&tokenOut={token}'
           f'&amountIn={100 * 10 ** usdc_decimals}')
    for attempt in range(4):
        try:
            out = int(get(url)['data']['routeSummary']['amountOut'])
            return 100 / (out / 10 ** decimals) if out else None
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(2 * (attempt + 1))
                continue
            if 400 <= e.code < 500:
                return None
            time.sleep(1)
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            time.sleep(1)
    raise RuntimeError('KyberSwap could not be reached for ' + token)


def main():
    tokens = get('https://li.quest/v1/tokens?chains=8453,4663,56')['tokens']
    price = {(c, t['address'].lower()): float(t.get('priceUSD') or 0) for c, l in tokens.items() for t in l}
    assets = get('https://api.robinhood.com/rhj/assets')['assets']
    wrappers = json.load(open('packages/registry/src/wrappers.generated.json', encoding='utf-8'))['wrappers']

    rh = {}
    for a in assets:
        d = [x for x in a.get('deployments', []) if x.get('chainId') == 4663]
        if a.get('status') == 'ASSET_STATUS_ACTIVE' and d:
            name = a.get('tokenName', a['tokenSymbol']).split('•')[0].strip()
            rh[a['tokenSymbol'].upper()] = {'symbol': a['tokenSymbol'], 'name': name,
                                            'address': d[0]['contractAddress'], 'decimals': int(a.get('tokenDecimals') or 18)}

    quotes = get('https://api.robinhood.com/rhj/prices').get('quotes', [])
    rh_price = {q['tokenSymbol'].upper(): float(q.get('tokenAsk') or q.get('ask') or 0) for q in quotes}

    def reference(t, skip=None):
        refs = [price.get(('56', w['token'].lower()), 0) for w in wrappers if w['ticker'] == t and w['token'] != skip]
        if t in rh:
            refs.append(price.get(('4663', rh[t]['address'].lower()), 0) or rh_price.get(t, 0))
        refs = [x for x in refs if x > 0]
        return statistics.median(refs) if refs else 0

    base_tokens = {}
    for x in tokens.get('8453', []):
        if x['address'].lower().startswith('0xb200000000000000') and x['symbol'].endswith('c') and not x['symbol'].startswith('cb'):
            base_tokens[x['symbol'][:-1].upper()] = x
    for t, sym in KNOWN_BASE.items():
        base_tokens[t] = next(x for x in tokens['8453'] if x['symbol'] == sym)

    bstocks = [w for w in wrappers if w['issuer'] == 'BSTOCKS']
    base_list = sorted(base_tokens.items())
    with ThreadPoolExecutor(4) as pool:
        base_prices = list(pool.map(lambda i: implied_price('base', USDC, 6, i[1]['address'], i[1]['decimals']), base_list))
        bsc_prices = list(pool.map(lambda w: implied_price('bsc', BSC_USDC, 18, w['token'], w['decimals']), bstocks))

    listings, dropped = {}, []
    for (t, x), implied in zip(base_list, base_prices):
        ref = reference(t)
        if implied is None:
            dropped.append(('base', t, 'no route'))
        elif t in KNOWN_BASE or (ref and abs(implied / ref - 1) <= 0.05):
            listings.setdefault(t, {})['base'] = {'symbol': x['symbol'], 'name': x['name'], 'address': x['address'], 'decimals': x['decimals']}
        else:
            dropped.append(('base', t, f'price {implied:.2f} vs {ref:.2f} elsewhere'))

    # Robinhood: everything on its official list. Whether a route exists is decided by the live quote at order time.
    for t, spec in sorted(rh.items()):
        listings.setdefault(t, {})['robinhood'] = spec

    no_bsc = []
    for w, implied in zip(bstocks, bsc_prices):
        ref = reference(w['ticker'], skip=w['token'])
        if implied is None or (ref and abs(implied / ref - 1) > 0.05):
            no_bsc.append(w['ticker'])
            dropped.append(('binance', w['ticker'], 'no route' if implied is None else f'price {implied:.2f} vs {ref:.2f} elsewhere'))

    json.dump({'listings': listings, 'bscNoRoute': sorted(no_bsc)}, open(OUT, 'w', encoding='utf-8'), indent=1)
    for d in dropped:
        print(*d)
    print('base', sum('base' in v for v in listings.values()), 'robinhood', sum('robinhood' in v for v in listings.values()),
          'binance', len(bstocks) - len(no_bsc))


if __name__ == '__main__':
    main()
