/**
 * Dinari v2 Sandbox Custody Adapter (`https://api-enterprise.sbt.dinari.com`).
 *
 * Dinari dShares are 1:1 DTC-backed tokenized U.S. equities/ETFs built on Alpaca's
 * Instant Tokenization Network (a Day-1 DTCC Tokenization Service participant) and
 * natively settle on Base Mainnet (8453) / Base Sepolia (84532) alongside USD+.
 *
 * Safety & Honesty guarantees:
 * - Zero fake live data: if `DINARI_API_KEY_ID` or `DINARI_API_SECRET_KEY` is unset,
 *   all network calls return `{ ok: false, code: 'NOT_CONFIGURED' }`.
 * - KYC is intentionally deferred (`kycMode: 'DEFERRED'`).
 * - Order submission is locked to `sandbox` mode only until entity KYB + legal review.
 */

import type {
  CustodyAdapterStatus,
  CustodyConversionAdapter,
  CustodyCorporateAction,
  CustodyDividend,
  CustodyMarketHours,
  CustodyResult,
  SandboxOrderReceipt,
  SandboxOrderRequest,
  CustodyStockInfo,
} from './adapter';

export const DINARI_SANDBOX_BASE_URL = 'https://api-enterprise.sbt.dinari.com';

/** Verified Dinari Base Mainnet settlement references (chainId 8453). */
export const DINARI_BASE_REFERENCES = {
  chainId: 8453,
  sandboxChainId: 84532,
  usdPlusBaseMainnet: '0xC9E3df3D230980B45adC623C81C3DF4A73a5350f',
  layerZeroV2BaseEid: 30184,
} as const;

export interface DinariAdapterOptions {
  apiKeyId?: string;
  apiSecretKey?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export class DinariSandboxAdapter implements CustodyConversionAdapter {
  public readonly provider = 'dinari-sandbox' as const;
  public readonly environment = 'sandbox' as const;
  /** Web production target: U.S. eligible self-custody + global Reg S (85+ countries). */
  public readonly targetMarket = 'US_AND_GLOBAL' as const;
  public readonly kycMode = 'DEFERRED' as const;

  private readonly apiKeyId: string;
  private readonly apiSecretKey: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: DinariAdapterOptions = {}) {
    this.apiKeyId = (opts.apiKeyId ?? process.env.DINARI_API_KEY_ID ?? '').trim();
    this.apiSecretKey = (opts.apiSecretKey ?? process.env.DINARI_API_SECRET_KEY ?? '').trim();
    this.baseUrl = (opts.baseUrl ?? process.env.DINARI_BASE_URL ?? DINARI_SANDBOX_BASE_URL)
      .trim()
      .replace(/\/+$/, '');
    this.fetchFn = opts.fetchFn ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 8_000;
  }

  public isConfigured(): boolean {
    return this.apiKeyId.length > 0 && this.apiSecretKey.length > 0;
  }

  public getStatus(): CustodyAdapterStatus {
    const configured = this.isConfigured();
    return {
      provider: this.provider,
      environment: this.environment,
      configured,
      baseUrl: this.baseUrl,
      targetMarket: this.targetMarket,
      kycMode: this.kycMode,
      backingModel: 'DTC_1_TO_1',
      supportedChains: [
        { name: 'Base Sepolia (Sandbox)', chainId: DINARI_BASE_REFERENCES.sandboxChainId, role: 'sandbox' },
        { name: 'Base Mainnet (Target Post-KYB)', chainId: DINARI_BASE_REFERENCES.chainId, role: 'settlement' },
      ],
      note: configured
        ? 'Dinari Sandbox API credentials detected. Read-only market data, corporate actions, and sandbox orders are active; KYC onboarding is deferred.'
        : 'Dinari Sandbox credentials (DINARI_API_KEY_ID / DINARI_API_SECRET_KEY) are not set. Set free Sandbox keys from partners.dinari.com to query live Sandbox data; KYC is deferred.',
    };
  }

  private notConfigured<T>(): CustodyResult<T> {
    return {
      ok: false,
      provider: this.provider,
      environment: this.environment,
      code: 'NOT_CONFIGURED',
      message:
        'Dinari Sandbox API keys are not configured. Set DINARI_API_KEY_ID and DINARI_API_SECRET_KEY in .env.local.',
    };
  }

  private async request<T>(
    path: string,
    init: { method?: 'GET' | 'POST'; body?: unknown } = {}
  ): Promise<CustodyResult<T>> {
    if (!this.isConfigured()) {
      return this.notConfigured<T>();
    }
    const method = init.method ?? 'GET';
    const url = `${this.baseUrl}${path}`;
    try {
      const res = await this.fetchFn(url, {
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-API-Key-Id': this.apiKeyId,
          'X-API-Secret-Key': this.apiSecretKey,
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: 'no-store',
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          provider: this.provider,
          environment: this.environment,
          code: 'UPSTREAM_ERROR',
          httpStatus: res.status,
          message: `Dinari Sandbox ${method} ${path} returned HTTP ${res.status}${text ? `: ${text.slice(0, 180)}` : ''}`,
        };
      }

      const data = (await res.json()) as T;
      return {
        ok: true,
        provider: this.provider,
        environment: this.environment,
        fetchedAt: new Date().toISOString(),
        data,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.provider,
        environment: this.environment,
        code: 'UPSTREAM_ERROR',
        message: err instanceof Error ? err.message : 'Dinari Sandbox request failed',
      };
    }
  }

  public async listStocks(tickers?: string[]): Promise<CustodyResult<CustodyStockInfo[]>> {
    const query =
      tickers && tickers.length > 0
        ? `?symbols=${encodeURIComponent(tickers.map((t) => t.toUpperCase()).join(','))}`
        : '';
    const res = await this.request<Array<Record<string, unknown>>>(
      `/api/v2/market_data/stocks${query}`
    );
    if (!res.ok) return res;

    const normalized: CustodyStockInfo[] = (Array.isArray(res.data) ? res.data : []).map((row) => {
      const rawTokens = Array.isArray(row.tokens)
        ? (row.tokens as Array<Record<string, unknown>>)
        : [];
      return {
        id: String(row.id ?? ''),
        ticker: String(row.symbol ?? row.ticker ?? '').toUpperCase(),
        name: String(row.name ?? row.symbol ?? ''),
        cusip: typeof row.cusip === 'string' && row.cusip.length > 0 ? row.cusip : null,
        isFractionable: Boolean(row.is_fractionable ?? true),
        isActive: row.is_tradable !== false,
        tokens: rawTokens
          .map((t) => {
            // Dinari returns CAIP-2 style chain_id such as "eip155:8453" or numeric chain_id.
            const rawChain = String(t.chain_id ?? '');
            const chainNum = rawChain.includes(':')
              ? Number(rawChain.split(':')[1])
              : Number(rawChain);
            return {
              chainId: Number.isFinite(chainNum) ? chainNum : 0,
              symbol: String(t.symbol ?? ''),
              address: String(t.address ?? ''),
            };
          })
          .filter((t) => t.address.length > 0),
      };
    });

    return {
      ...res,
      data: normalized,
    };
  }

  public async listSplits(ticker?: string): Promise<CustodyResult<CustodyCorporateAction[]>> {
    const query = ticker ? `?symbol=${encodeURIComponent(ticker.toUpperCase())}` : '';
    const res = await this.request<Array<Record<string, unknown>>>(
      `/api/v2/market_data/stocks/splits${query}`
    );
    if (!res.ok) return res;

    const normalized: CustodyCorporateAction[] = (Array.isArray(res.data) ? res.data : []).map(
      (row) => ({
        id: String(row.id ?? ''),
        stockId: String(row.stock_id ?? ''),
        ticker: String(row.symbol ?? ticker ?? '').toUpperCase(),
        kind:
          Number(row.split_to ?? 1) < Number(row.split_from ?? 1) ? 'REVERSE_SPLIT' : 'SPLIT',
        ratioFrom: row.split_from !== undefined ? String(row.split_from) : undefined,
        ratioTo: row.split_to !== undefined ? String(row.split_to) : undefined,
        effectiveDate: String(row.ex_date ?? row.payable_date ?? ''),
        status: String(row.status ?? 'ANNOUNCED'),
      })
    );

    return {
      ...res,
      data: normalized,
    };
  }

  public async listDividends(stockId: string): Promise<CustodyResult<CustodyDividend[]>> {
    const cleanId = stockId.trim();
    if (!cleanId) {
      return {
        ok: false,
        provider: this.provider,
        environment: this.environment,
        code: 'INVALID_PARAMS',
        message: 'stockId is required to query dividends.',
      };
    }
    const res = await this.request<Array<Record<string, unknown>>>(
      `/api/v2/market_data/stocks/${encodeURIComponent(cleanId)}/dividends`
    );
    if (!res.ok) return res;

    const normalized: CustodyDividend[] = (Array.isArray(res.data) ? res.data : []).map((row) => ({
      stockId: cleanId,
      exDate: String(row.ex_date ?? ''),
      payDate: String(row.pay_date ?? ''),
      rateUsd: String(row.rate ?? '0'),
      currency: String(row.currency ?? 'USD'),
    }));

    return {
      ...res,
      data: normalized,
    };
  }

  public async getMarketHours(): Promise<CustodyResult<CustodyMarketHours>> {
    const res = await this.request<Record<string, unknown>>('/api/v2/market_data/market_hours/');
    if (!res.ok) return res;
    const d = res.data ?? {};
    return {
      ...res,
      data: {
        isMarketOpen: Boolean(d.is_market_open),
        nextSessionOpen: typeof d.next_session_open_dt === 'string' ? d.next_session_open_dt : null,
        nextSessionClose:
          typeof d.next_session_close_dt === 'string' ? d.next_session_close_dt : null,
        currentSession: String(d.current_session ?? (d.is_market_open ? 'REGULAR' : 'CLOSED')),
      },
    };
  }

  public async submitSandboxOrder(
    req: SandboxOrderRequest
  ): Promise<CustodyResult<SandboxOrderReceipt>> {
    if (!this.baseUrl.includes('.sbt.dinari.com') && !this.baseUrl.includes('localhost')) {
      return {
        ok: false,
        provider: this.provider,
        environment: this.environment,
        code: 'SANDBOX_ONLY',
        message:
          'Production order submission is locked off until entity KYB and legal review are completed.',
      };
    }
    if (!req.accountId.trim() || !req.stockId.trim() || Number(req.paymentAmountUsd) <= 0) {
      return {
        ok: false,
        provider: this.provider,
        environment: this.environment,
        code: 'INVALID_PARAMS',
        message: 'Valid accountId, stockId, and positive paymentAmountUsd are required.',
      };
    }

    const res = await this.request<Record<string, unknown>>(
      `/api/v2/accounts/${encodeURIComponent(req.accountId)}/order_requests/eip155`,
      {
        method: 'POST',
        body: {
          chain_id: `eip155:${req.chainId}`,
          stock_id: req.stockId,
          order_side: req.side,
          order_type: req.orderType,
          payment_token: req.paymentTokenAddress,
          payment_token_quantity: req.paymentAmountUsd,
          ...(req.limitPriceUsd ? { limit_price: req.limitPriceUsd } : {}),
        },
      }
    );
    if (!res.ok) return res;

    return {
      ...res,
      data: {
        orderId: String(res.data?.id ?? ''),
        status: String(res.data?.status ?? 'SUBMITTED'),
        ticker: req.ticker.toUpperCase(),
        side: req.side,
        chainId: req.chainId,
        createdAt: String(res.data?.created_dt ?? res.fetchedAt),
        raw: res.data,
      },
    };
  }
}
