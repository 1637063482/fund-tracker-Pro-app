// CORS 代理目标域名白名单测试
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  default as corsProxy,
  isAllowedProxyTarget,
  parseLprReport,
  parsePbcMacroReport,
} from '../my-cors-proxy';

describe('CORS proxy target allowlist', () => {
  it('allows the exact domain and its real subdomains', () => {
    expect(isAllowedProxyTarget(new URL('https://api.exa.ai/search'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://qt.gtimg.cn/q=sh000001'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://r.jina.ai/http://example.com'))).toBe(true);
  });

  it('rejects domains that only contain an allowed name', () => {
    expect(isAllowedProxyTarget(new URL('https://api.exa.ai.attacker.test'))).toBe(false);
    expect(isAllowedProxyTarget(new URL('https://evilgtimg.cn'))).toBe(false);
    expect(isAllowedProxyTarget(new URL('https://notpbc.gov.cn'))).toBe(false);
  });

  it('rejects insecure and unsupported protocols', () => {
    expect(isAllowedProxyTarget(new URL('http://push2his.eastmoney.com/api/qt/stock/kline/get'))).toBe(false);
    expect(isAllowedProxyTarget(new URL('ftp://eastmoney.com'))).toBe(false);
    expect(isAllowedProxyTarget(new URL('file:///eastmoney.com'))).toBe(false);
  });

  it('allows the official HTTPS market-data targets used by the application', () => {
    expect(isAllowedProxyTarget(new URL('https://query.sse.com.cn/ggt/getQuatationInfo.do'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://www.szse.cn/api/report/ShowReport/data'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/queryGjqxInfo'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv'))).toBe(true);
  });
});

describe('official PBC macro parsers', () => {
  it('parses the full M2 and social-financing dataset from the official report', () => {
    const report = parsePbcMacroReport(
      '<p>广义货币（M2）余额356.71万亿元，同比增长8%。</p>'
        + '<p>社会融资规模存量为462.06万亿元，同比增长7.4%。</p>'
        + '<p>社会融资规模增量为20.84万亿元。</p>',
      'PBC official report',
      '2026年6月金融统计数据报告',
    );

    expect(report.values).toEqual({
      m2BalanceWanYi: 356.71,
      m2YoY: 8,
      socialFinancingStockWanYi: 462.06,
      socialFinancingStockYoY: 7.4,
      socialFinancingIncrementWanYi: 20.84,
    });
  });

  it('parses both LPR fields from the official announcement', () => {
    const report = parseLprReport(
      '<p>1年期LPR为3.0%，5年期以上LPR为3.5%。</p>',
      'PBC official LPR',
      '2026年7月20日贷款市场报价利率',
    );

    expect(report.values).toEqual({ lpr1Y: 3, lpr5Y: 3.5 });
  });
});

describe('protected direct proxy routes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('fails closed when a QUANT route has no configured environment secret', async () => {
    const compute = vi.spyOn(corsProxy, 'computeCovariance');

    const response = await corsProxy.fetch(
      new Request('https://proxy.example/api/quant/covariance', {
        method: 'POST',
        body: JSON.stringify({ dailyReturns: [] }),
      }),
      {},
    );

    expect(response.status).toBe(503);
    expect(compute).not.toHaveBeenCalled();
    compute.mockRestore();
  });

  it('rejects an incorrect bearer or query key before a QUANT handler runs', async () => {
    const compute = vi.spyOn(corsProxy, 'computeCovariance');

    const bearerResponse = await corsProxy.fetch(
      new Request('https://proxy.example/api/quant/covariance', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong' },
        body: JSON.stringify({ dailyReturns: [] }),
      }),
      { API_KEY: 'right' },
    );
    const queryResponse = await corsProxy.fetch(
      new Request('https://proxy.example/api/quant/covariance?key=wrong', {
        method: 'POST',
        body: JSON.stringify({ dailyReturns: [] }),
      }),
      { API_KEY: 'right' },
    );

    expect(bearerResponse.status).toBe(401);
    expect(queryResponse.status).toBe(401);
    expect(compute).not.toHaveBeenCalled();
    compute.mockRestore();
  });

  it('executes a QUANT handler only with the configured bearer secret', async () => {
    const compute = vi.spyOn(corsProxy, 'computeCovariance');

    const response = await corsProxy.fetch(
      new Request('https://proxy.example/api/quant/covariance', {
        method: 'POST',
        headers: { Authorization: 'Bearer right' },
        body: JSON.stringify({ dailyReturns: [] }),
      }),
      { API_KEY: 'right' },
    );

    expect(response.status).toBe(200);
    expect(compute).toHaveBeenCalledOnce();
    compute.mockRestore();
  });

  it('disables the legacy bond-yields route instead of returning pseudo credit-spread data', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);

    const response = await corsProxy.fetch(
      new Request('https://proxy.example/api/bond-yields', {
        headers: { Authorization: 'Bearer right' },
      }),
      { API_KEY: 'right' },
    );
    const payload = await response.json();

    expect(response.status).toBe(410);
    expect(payload).toMatchObject({ status: 'DISABLED', reason: 'LEGACY_BOND_YIELDS_DISABLED' });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('keeps the generic url proxy contract independent from QUANT route secrets', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response('upstream', { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const target = 'https://qt.gtimg.cn/q=sh000001';

    const response = await corsProxy.fetch(
      new Request(`https://proxy.example/?url=${encodeURIComponent(target)}`),
      {},
    );

    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledWith(expect.any(Request));
    expect(upstream.mock.calls[0][0].url).toBe(target);
  });

  it.each([
    ['SSE northbound POST', 'https://query.sse.com.cn/ggt/getQuatationInfo.do?jsonCallBack=?', 'POST', 'tradeDate=20260821'],
    ['SZSE northbound GET', 'https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON', 'GET', null],
    ['ChinaBond GET', 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/queryGjqxInfo?workTime=2026-08-21', 'GET', null],
    ['CBOE VIX GET', 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv', 'GET', null],
  ])('forwards %s through the deployed proxy contract', async (_name, target, method, body) => {
    const upstream = vi.fn().mockResolvedValue(new Response('upstream', {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    }));
    vi.stubGlobal('fetch', upstream);
    const requestOptions = method === 'POST'
      ? {
        method,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body,
      }
      : { method };

    const response = await corsProxy.fetch(
      new Request(`https://proxy.example/?url=${encodeURIComponent(target)}`, requestOptions),
      {},
    );
    expect(upstream).toHaveBeenCalledOnce();
    const forwarded = upstream.mock.calls[0][0];

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(forwarded.url).toBe(target);
    expect(forwarded.method).toBe(method);
    if (body) expect(await forwarded.text()).toBe(body);
  });

  it.each([
    {
      name: 'Tavily', route: '/api/proxy/tavily', envKey: 'TAVILY_API_KEY', upstreamKey: 'tavily-secret',
      upstreamPayload: { results: [{ title: 'Tavily result', content: 'summary', url: 'https://example.com/tavily' }] },
    },
    {
      name: 'Exa', route: '/api/proxy/exa', envKey: 'EXA_API_KEY', upstreamKey: 'exa-secret',
      upstreamPayload: { results: [{ title: 'Exa result', text: 'summary', url: 'https://example.com/exa' }] },
    },
    {
      name: 'Serper', route: '/api/proxy/serper', envKey: 'SERPER_API_KEY', upstreamKey: 'serper-secret',
      upstreamPayload: { organic: [{ title: 'Serper result', snippet: 'summary', link: 'https://example.com/serper' }] },
    },
  ])('passes the deployed $name secret binding to its upstream API', async ({ route, envKey, upstreamKey, upstreamPayload }) => {
    const upstream = vi.fn().mockResolvedValue(new Response(JSON.stringify(upstreamPayload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', upstream);

    const response = await corsProxy.fetch(
      new Request(`https://proxy.example${route}`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer proxy-secret',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: 'market update' }),
      }),
      { API_KEY: 'proxy-secret', [envKey]: upstreamKey },
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    expect(payload.items).toHaveLength(1);
    const [, forwardedOptions] = upstream.mock.calls[0];
    const forwardedBody = JSON.parse(forwardedOptions.body);
    const forwardedHeaders = new Headers(forwardedOptions.headers);
    const forwardedKey = forwardedHeaders.get('x-api-key') || forwardedBody.api_key;
    expect(forwardedKey).toBe(upstreamKey);
  });
});
