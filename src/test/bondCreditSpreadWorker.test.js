// 中债信用利差 Worker 路由的鉴权、来源与失败合同测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import worker from '../worker';

const curvePage = `
<table>
  <tr><th>2026-08-13(%)</th><th>3月</th><th>6月</th><th>1年</th><th>3年</th><th>5年</th><th>7年</th><th>10年</th><th>30年</th></tr>
  <tr><td>中债国债收益率曲线</td><td>1.19</td><td>1.20</td><td>1.21</td><td>1.26</td><td>1.40</td><td>1.53</td><td>1.70</td><td>2.16</td></tr>
  <tr><td>中债商业银行普通债收益率曲线(AAA)</td><td>1.39</td><td>1.44</td><td>1.49</td><td>1.55</td><td>1.61</td><td>1.79</td><td>1.96</td><td>2.33</td></tr>
  <tr><td>中债中短期票据收益率曲线(AAA)</td><td>1.47</td><td>1.49</td><td>1.53</td><td>1.66</td><td>1.76</td><td>1.91</td><td>2.07</td><td></td></tr>
</table>`;

const previousCurvePage = curvePage
  .replace('2026-08-13(%)', '2026-08-12(%)')
  .replace('中债中短期票据收益率曲线(AAA)</td><td>1.47</td><td>1.49</td><td>1.53</td>', '中债中短期票据收益率曲线(AAA)</td><td>1.47</td><td>1.49</td><td>1.54</td>');

const makeRequest = headers => new Request('https://worker.example/api/bond-credit-spreads', { headers });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Cloudflare Worker bond credit spread route', () => {
  it('requires the dedicated bearer secret before contacting ChinaBond', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(makeRequest(), { BOND_CREDIT_SPREAD_SECRET: 'secret' }, {});

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts the existing SYNC_SECRET setting as a compatibility fallback', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => curvePage });
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(makeRequest({ Authorization: 'Bearer legacy-secret' }), { SYNC_SECRET: 'legacy-secret' }, {});

    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe('https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN');
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
  });

  it('returns a fixed schema parsed only from the official ChinaBond page', async () => {
    const fetchMock = vi.fn().mockImplementation(url => ({
      ok: true,
      status: 200,
      text: async () => String(url).includes('/queryGjqxInfo?') ? previousCurvePage : curvePage,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(makeRequest({ Authorization: 'Bearer secret' }), { BOND_CREDIT_SPREAD_SECRET: 'secret' }, {});
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      schemaVersion: 'bond-credit-spread.v1',
      status: 'READY',
      sourceUrl: 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN',
      asOf: '2026-08-13',
      observedAt: '2026-08-13T09:30:00.000Z',
      publishedAt: null,
      scheduledPublicationAt: '2026-08-13T09:30:00.000Z',
      effectiveAvailableAt: expect.any(String),
      staleAfter: expect.any(String),
      previousAsOf: '2026-08-12',
      directionAvailable: true,
    });
    expect(payload.spreads).toEqual(expect.arrayContaining([
      expect.objectContaining({ spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', maturityYears: 1, spreadBps: 32, previousSpreadBps: 33, deltaBps: -1, direction: 'TIGHTENING' }),
    ]));
    expect(fetchMock).toHaveBeenCalledWith(
      'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('returns an explicit error envelope when the official source fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => '' }));

    const response = await worker.fetch(makeRequest({ Authorization: 'Bearer secret' }), { BOND_CREDIT_SPREAD_SECRET: 'secret' }, {});
    const payload = await response.json();

    expect(response.status).toBe(502);
    expect(payload).toMatchObject({ schemaVersion: 'bond-credit-spread.v1', status: 'ERROR', reason: 'CHINABOND_UPSTREAM_HTTP_503' });
    expect(payload.spreads).toEqual([]);
  });

  it.runIf(process.env.RUN_LIVE_CCDC === '1')('accepts the current official ChinaBond page and preserves source freshness', async () => {
    const response = await worker.fetch(
      makeRequest({ Authorization: 'Bearer live-audit-secret' }),
      { BOND_CREDIT_SPREAD_SECRET: 'live-audit-secret' },
      {},
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      schemaVersion: 'bond-credit-spread.v1',
      status: 'READY',
      sourceUrl: 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN',
      asOf: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      observedAt: expect.stringMatching(/T09:30:00\.000Z$/),
      effectiveAvailableAt: expect.any(String),
      staleAfter: expect.any(String),
    });
    expect(payload.spreads).toHaveLength(8);
    expect(JSON.stringify(payload)).not.toContain('live-audit-secret');
  });
});
