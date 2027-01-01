"""Rebuilds packages/registry/src/listings.generated.json: which stock token each venue can deliver.

Base: Coinbase `…c` tokens (plus the wrapped tokens the app already used), kept only when a live
KyberSwap price is within 5% of the same stock elsewhere. Robinhood: its official asset list.
BNB Chain wrappers are marked only when LI.FI says there is no route from Base USDC.
Run from the repository root: python scripts/gen-listings.py
"""
import json, statistics, time, urllib.error, urllib.request

USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
PREVIEW = '0x000000000000000000000000000000000000dEaD'
KNOWN_BASE = {'SPY': 'wtSPYM', 'QQQ': 'wtQQQM'}  # different funds, already offered by the app
OUT = 'packages/registry/src/listings.generated.json'


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'listing-check/1.0', 'Accept': 'application/json'})
    return json.load(urllib.request.urlopen(req, timeout=30))


def lifi_route(chain, token):
    """True if routable, False if LI.FI has no route, None if it could not be checked."""
    url = (f'https://li.quest/v1/quote?fromChain=8453&toChain={chain}&fromToken={USDC}&toToken={token}'
           f'&fromAmount=20000000&fromAddress={PREVIEW}&slippage=0.03')
    try:
        get(url)
        return True
    except urllib.error.HTTPError as e:
        return False if e.code == 404 else None
    except Exception:
        return None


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

    def reference(t):
        refs = [price.get(('56', w['token'].lower()), 0) for w in wrappers if w['ticker'] == t]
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

    listings, dropped = {}, []
    for t, x in sorted(base_tokens.items()):
        ref = reference(t)
        try:
            r = get(f"https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn={USDC}&tokenOut={x['address']}&amountIn=100000000")
            implied = 100 / (int(r['data']['routeSummary']['amountOut']) / 10 ** x['decimals'])
        except Exception:
            dropped.append(('base', t, 'no route'))
            continue
        if t in KNOWN_BASE or (ref and abs(implied / ref - 1) <= 0.05):
            listings.setdefault(t, {})['base'] = {'symbol': x['symbol'], 'name': x['name'], 'address': x['address'], 'decimals': x['decimals']}
        else:
            dropped.append(('base', t, f'price {implied:.2f} vs {ref:.2f} elsewhere'))
        time.sleep(0.4)

    # Robinhood: everything on its official list. Whether a route exists is decided by the live quote at order time.
    for t, spec in sorted(rh.items()):
        listings.setdefault(t, {})['robinhood'] = spec

    unchecked = 0
    no_bsc = []
    for w in wrappers:
        ok = lifi_route(56, w['token'])
        unchecked += ok is None
        if ok is False:
            no_bsc.append(f"{w['ticker']}:{w['issuer']}")
            dropped.append((w['issuer'], w['ticker'], 'no route'))
        time.sleep(0.5)

    json.dump({'listings': listings, 'bscNoRoute': sorted(no_bsc)}, open(OUT, 'w', encoding='utf-8'), indent=1)
    for d in dropped:
        print(*d)
    print('base', sum('base' in v for v in listings.values()), 'robinhood', sum('robinhood' in v for v in listings.values()),
          'bsc dropped', len(no_bsc), 'could not check', unchecked)


if __name__ == '__main__':
    main()
