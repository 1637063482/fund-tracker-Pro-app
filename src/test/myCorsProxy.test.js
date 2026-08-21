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

  it('rejects insecure targets', () => {
    expect(isAllowedProxyTarget(new URL('http://eastmoney.com'))).toBe(false);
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
});
