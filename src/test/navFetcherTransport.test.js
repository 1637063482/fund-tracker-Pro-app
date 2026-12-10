// 基金净值服务代理轮换与编码处理测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { fetchFundNavService } from '../services/navFetcher';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('fund NAV transport', () => {
  it('rotates CORS proxies for Sina GBK responses', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) })
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => new TextEncoder().encode('hq_str_f_000001="基金甲,1.2345,x,x,2026-08-13";').buffer,
      });
    vi.stubGlobal('fetch', fetchSpy);

    let savedNavs;
    const result = await fetchFundNavService({
      codeToFetch: '000001',
      funds: [{ fundCode: '000001', name: '基金甲', mode: 'auto', isArchived: false }],
      fundNavs: {},
      settings: { navDataSource: 'sina', proxyMode: 'allorigins' },
      setFundNavs: value => { savedNavs = value; },
      setFetchingNavCodes: vi.fn(),
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0][0]).toContain('api.allorigins.win');
    expect(fetchSpy.mock.calls[1][0]).toContain('corsproxy.io');
    expect(result).toMatchObject({
      nav: 1.2345,
      observedAt: '2026-08-13T07:00:00.000Z',
      sourceDate: '2026-08-13',
      navKind: 'LATEST_CONFIRMED_NAV',
    });
    expect(savedNavs['000001']).toMatchObject({ nav: 1.2345, source: '新浪财经' });
  });

  it('unwraps JSON proxy payloads for confirmed NAV history', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502, text: async () => '' })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ contents: JSON.stringify({ Data: { LSJZList: [{ DWJZ: '1.2345', FSRQ: '2026-08-13' }] } }) }),
      });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchFundNavService({
      codeToFetch: '000001',
      funds: [{ fundCode: '000001', name: '基金甲', mode: 'auto', isArchived: false }],
      fundNavs: {},
      settings: { navDataSource: 'tiantian_lsjz', proxyMode: 'allorigins' },
      setFundNavs: vi.fn(),
      setFetchingNavCodes: vi.fn(),
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      nav: 1.2345,
      sourceDate: '2026-08-13',
      observedAt: '2026-08-13T07:00:00.000Z',
      navKind: 'LATEST_CONFIRMED_NAV',
    });
  });

  it('uses the confirmed NAV date instead of the intraday quote timestamp in the JSONP path', async () => {
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      window.jsonpgz({
        fundcode: '000001',
        name: '基金甲',
        dwjz: '1.2345',
        jzrq: '2026-08-13',
        gztime: '2026-08-14 10:00',
      });
      script.onload?.();
      return script;
    });

    const result = await fetchFundNavService({
      codeToFetch: '000001',
      funds: [{ fundCode: '000001', name: '基金甲', mode: 'auto', isArchived: false }],
      fundNavs: {},
      settings: { navDataSource: 'tiantian' },
      setFundNavs: vi.fn(),
      setFetchingNavCodes: vi.fn(),
    });

    expect(result).toMatchObject({
      nav: 1.2345,
      source: '天天(最新确认净值)',
      navKind: 'LATEST_CONFIRMED_NAV',
      sourceDate: '2026-08-13',
      observedAt: '2026-08-13T07:00:00.000Z',
    });
    expect(result.observedAt).not.toContain('2026-08-14');
  });

  it('does not partially parse a malformed NAV value from a proxy response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new TextEncoder().encode('hq_str_f_000001="基金甲,1.2345x,x,x,2026-08-13";').buffer,
    }));
    const setFundNavs = vi.fn();

    const result = await fetchFundNavService({
      codeToFetch: '000001',
      funds: [{ fundCode: '000001', name: '基金甲', mode: 'auto', isArchived: false }],
      fundNavs: {},
      settings: { navDataSource: 'sina', proxyMode: 'allorigins' },
      setFundNavs,
      setFetchingNavCodes: vi.fn(),
    });

    expect(result).toBe(false);
    expect(setFundNavs).not.toHaveBeenCalled();
  });

  it('falls back from a failed JSONP source to confirmed NAV history through proxy rotation', async () => {
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.(new Error('jsonp unavailable'));
      return script;
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ contents: JSON.stringify({
        Data: { LSJZList: [{ DWJZ: '1.2345', FSRQ: '2026-08-13' }] },
      }) }),
    }));

    const result = await fetchFundNavService({
      codeToFetch: '000001',
      funds: [{ fundCode: '000001', name: '基金甲', mode: 'auto', isArchived: false }],
      fundNavs: {},
      settings: { navDataSource: 'tiantian', proxyMode: 'allorigins' },
      setFundNavs: vi.fn(),
      setFetchingNavCodes: vi.fn(),
    });

    expect(result).toMatchObject({ nav: 1.2345, source: '天天(Web历史)', navKind: 'LATEST_CONFIRMED_NAV' });
    expect(result.sourceDate).toBe('2026-08-13');
    expect(fetch).toHaveBeenCalled();
  });
});
