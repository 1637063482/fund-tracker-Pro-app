// 行情请求取消信号测试
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAdvancedMarketSnapshot,
  fetchIntradayTrend,
  fetchMultiPeriodKLines,
  parseLlmLimitEventCounts,
  parseTencentQuoteTimestamp,
  fetchTencentQuoteText,
} from '../utils/ai/market-data';

describe('结构化行情历史抓取', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('parses Tencent formatted local timestamps as well as compact timestamps', () => {
    expect(parseTencentQuoteTimestamp('2026-08-22 01:08:43')).toMatchObject({
      observedAt: '2026-08-21T17:08:43.000Z',
      tradingDate: '2026-08-22',
    });
  });

  it('行情报价首个代理失败后会轮换到后续代理，不直连腾讯源', async () => {
    const rawQuote = 'v_000001="~上证指数~000001~100~99~99~";';
    const fetchSpy = vi.fn().mockImplementation(async url => {
      if (url.includes('allorigins.win/get')) return { ok: false, status: 503, text: async () => '' };
      if (url.includes('corsproxy.io')) return { ok: true, text: async () => rawQuote };
      throw new Error(`unexpected direct request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchTencentQuoteText({}, 'https://qt.gtimg.cn/q=sh000001', null);

    expect(result).toMatchObject({ text: rawQuote, source: 'corsproxy-raw' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls.every(([url]) => !url.startsWith('https://qt.gtimg.cn/'))).toBe(true);
  });

  it('LLM分时仅保留15分钟采样点，不暴露每分钟原始点', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { data: { data: [
        '0930 3809.66',
        '0931 3810.12',
        '0945 3811.22',
        '0946 3811.50',
        '1000 3815.99',
      ] } } } }),
    }));

    const result = await fetchIntradayTrend('sh000001', { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url=' }, {
      includeStructured: true,
      observedAt: '2026-08-13T06:59:00.000Z',
    });

    expect(result.data).toMatchObject({ code: 'sh000001', granularity: 'minute', sample: 'M15', observedAt: '2026-08-13T06:59:00.000Z' });
    expect(result.data.points).toEqual([
      { time: '09:30', price: 3809.66 },
      { time: '09:45', price: 3811.22 },
      { time: '10:00', price: 3815.99 },
    ]);
  });

  it('保留日周月K线的完整开高低收和成交量', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: [['2026-08-01', '3800', '3810', '3820', '3790', '123']] } } }),
    }));

    const result = await fetchMultiPeriodKLines('sh000001', 'day', 60, { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url=' }, null, { includeStructured: true });

    expect(result.data).toMatchObject({ code: 'sh000001', period: 'day', count: 60, observedAt: '2026-08-01T07:00:00.000Z' });
    expect(result.data.rows).toEqual([{ date: '2026-08-01', open: 3800, close: 3810, high: 3820, low: 3790, volume: 123 }]);
  });

  it('does not promote a K-line row with numeric-prefix pollution', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: [['2026-08-01', '3800x', '3810', '3820', '3790', '123']] } } }),
    }));

    const result = await fetchMultiPeriodKLines('sh000001', 'day', 60, {}, null, { includeStructured: true });

    expect(result).toMatchObject({ reason: 'INVALID_KLINE_FIELDS' });
    expect(result.data).toMatchObject({ rows: [], invalidRowCount: 1, observedAt: null });
  });

  it('ETF优先使用前复权K线，并把调整口径写入结构化结果', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh511260: {
        day: [['2026-08-01', '90', '91', '92', '89', '123']],
        qfqday: [['2026-08-01', '100', '101', '102', '99', '123']],
      } } }),
    }));

    const result = await fetchMultiPeriodKLines('sh511260', 'day', 60, {}, null, { includeStructured: true });

    expect(result.data).toMatchObject({ adjustment: 'QFQ' });
    expect(result.data.rows[0]).toMatchObject({ open: 100, close: 101, high: 102, low: 99 });
  });

  it('解析LLM独立获取的涨跌停家数', () => {
    expect(parseLlmLimitEventCounts({
      data: { ydlist: [{ t: 4, ct: 97 }, { t: 8, ct: 1 }] },
    })).toEqual({ limitUpCount: 97, limitDownCount: 1 });
  });

  it('stops an intraday request when the analysis signal is cancelled', async () => {
    const controller = new AbortController();
    const fetchSpy = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
    vi.stubGlobal('fetch', fetchSpy);

    await expect(fetchIntradayTrend('sh000001', {}, {
      includeStructured: true,
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('routes the core Tencent quote through a CORS proxy and preserves cancellation', async () => {
    const controller = new AbortController();
    let coreRequestSignal;
    const fetchSpy = vi.fn().mockImplementation(async (url, options = {}) => {
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('https://qt.gtimg.cn/q=')) {
        coreRequestSignal = options.signal;
        controller.abort();
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      if (url.includes('allorigins.win/get')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ contents: JSON.stringify({ data: { diff: [{ f104: 100, f105: 50 }] } }) }),
        };
      }
      if (url.includes('getStockCountChanges')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ data: { ydlist: [{ t: 4, ct: 1 }, { t: 8, ct: 2 }] } }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });

    await expect(fetchAdvancedMarketSnapshot({}, 'summary', { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(coreRequestSignal?.aborted).toBe(true);
    expect(fetchSpy.mock.calls.some(([url]) => url.startsWith('https://qt.gtimg.cn/q='))).toBe(false);
  });

  it('marks a full market snapshot degraded when required intraday or K-line data is missing', async () => {
    const fieldsFor = (name, code) => {
      const fields = Array(40).fill('');
      fields[1] = name;
      fields[2] = code;
      fields[3] = '100';
      fields[4] = '99';
      fields[5] = '99';
      fields[32] = '1';
      fields[33] = '101';
      fields[34] = '98';
      fields[37] = '10000';
      return `v_${code}="${fields.join('~')}";`;
    };
    const rawTencent = [
      fieldsFor('上证指数', '000001'),
      fieldsFor('深证成指', '399001'),
      fieldsFor('创业板指', '399006'),
      fieldsFor('国债ETF', '511260'),
      fieldsFor('国债ETF', '511090'),
    ].join('');
    const fetchSpy = vi.fn().mockImplementation(async url => {
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('https://qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => JSON.stringify({ contents: rawTencent }) };
      }
      if (url.includes('allorigins.win/get')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ contents: JSON.stringify({ data: { diff: [{ f104: 100, f105: 50 }] } }) }),
        };
      }
      if (url.includes('getStockCountChanges')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ data: { ydlist: [{ t: 4, ct: 1 }, { t: 8, ct: 2 }] } }),
        };
      }
      if (url.includes('ifzq.gtimg.cn')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              sh000001: { data: { data: ['malformed'] }, day: [['malformed']], week: [['malformed']], month: [['malformed']] },
              sz399001: { data: { data: ['malformed'] }, day: [['malformed']], week: [['malformed']], month: [['malformed']] },
              sz399006: { data: { data: ['malformed'] }, day: [['malformed']], week: [['malformed']], month: [['malformed']] },
              sh511260: { data: { data: ['malformed'] }, day: [['malformed']], week: [['malformed']], month: [['malformed']] },
              sh511090: { data: { data: ['malformed'] }, day: [['malformed']], week: [['malformed']], month: [['malformed']] },
            },
          }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });

    const result = await fetchAdvancedMarketSnapshot({}, 'full');

    expect(result.snapshot.status).toBe('DEGRADED');
    expect(result.snapshot.reason).toMatch(/分时|K/);
    expect(result.snapshot.intraday.some(item => item.status === 'MISSING')).toBe(true);
    expect(result.snapshot.klines.day.some(item => item.status === 'MISSING')).toBe(true);
  });

  it('derives the observation time and trading date from every Tencent quote before reporting READY', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T07:00:00.000Z'));
    const fieldsFor = (name, code) => {
      const fields = Array(40).fill('');
      fields[1] = name;
      fields[2] = code;
      fields[3] = '100';
      fields[4] = '99';
      fields[5] = '99';
      fields[30] = '20260813145958';
      fields[32] = '1';
      fields[33] = '101';
      fields[34] = '98';
      fields[37] = '10000';
      return `v_${code}="${fields.join('~')}";`;
    };
    const rawTencent = [
      fieldsFor('SSE Composite', '000001'),
      fieldsFor('SZSE Component', '399001'),
      fieldsFor('ChiNext', '399006'),
      fieldsFor('Treasury ETF 511260', '511260'),
      fieldsFor('Treasury ETF 511090', '511090'),
    ].join('');
    const fetchSpy = vi.fn().mockImplementation(async url => {
      if (url.includes('getStockCountChanges')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ data: { ydlist: [{ t: 4, ct: 1 }, { t: 8, ct: 2 }] } }),
        };
      }
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('https://qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => JSON.stringify({ contents: rawTencent }) };
      }
      if (url.includes('allorigins.win/get')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ contents: JSON.stringify({ data: { diff: [{ f104: 100, f105: 50, f124: 1786604398 }] } }) }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });

    const result = await fetchAdvancedMarketSnapshot({}, 'summary');

    expect(result.snapshot).toMatchObject({
      status: 'DEGRADED',
      tradingDate: '2026-08-13',
      observedAt: '2026-08-13T06:59:58.000Z',
      asOf: '2026-08-13T06:59:58.000Z',
      breadthObservedAt: '2026-08-13T06:59:58.000Z',
    });
    expect(result.snapshot.assets.every(asset => asset.observedAt === result.snapshot.observedAt)).toBe(true);
    expect(result.snapshot.reason).not.toContain('MISSING_BREADTH_OBSERVED_AT');
    expect(result.snapshot.reason).toContain('MISSING_LIMIT_COUNTS_OBSERVED_AT');
    expect(fetchSpy.mock.calls.some(([url]) => (
      decodeURIComponent(url).includes('ulist.np/get')
      && decodeURIComponent(url).includes('fields=f104,f105,f106,f124')
    ))).toBe(true);
    expect(result.snapshot.staleAfter).toBe('2026-08-13T07:14:58.000Z');
  });

  it('does not accept numeric-prefix pollution in Tencent quote fields', async () => {
    const fieldsFor = (name, code, current = '100') => {
      const fields = Array(40).fill('');
      fields[1] = name;
      fields[2] = code;
      fields[3] = current;
      fields[4] = '99';
      fields[5] = '99';
      fields[30] = '20260813145958';
      fields[32] = '1';
      fields[33] = '101';
      fields[34] = '98';
      fields[37] = '10000';
      return `v_${code}="${fields.join('~')}";`;
    };
    const rawTencent = [
      fieldsFor('SSE Composite', '000001', '100x'),
      fieldsFor('SZSE Component', '399001'),
      fieldsFor('ChiNext', '399006'),
      fieldsFor('Treasury ETF 511260', '511260'),
      fieldsFor('Treasury ETF 511090', '511090'),
    ].join('');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      if (url.includes('getStockCountChanges')) {
        return { ok: true, text: async () => JSON.stringify({ data: { ydlist: [{ t: 4, ct: 1 }, { t: 8, ct: 2 }] } }) };
      }
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('https://qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => JSON.stringify({ contents: rawTencent }) };
      }
      if (url.includes('allorigins.win/get')) {
        return { ok: true, text: async () => JSON.stringify({ contents: JSON.stringify({ data: { diff: [{ f104: 100, f105: 50 }] } }) }) };
      }
      throw new Error(`unexpected request: ${url}`);
    }));
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });

    const result = await fetchAdvancedMarketSnapshot({}, 'summary');

    expect(result.snapshot.assets.find(asset => asset.code === '000001')).toMatchObject({ status: 'MISSING', cur: null });
    expect(result.snapshot.reason).toContain('INVALID_ASSET_FIELDS');
  });

  it('does not coerce polluted breadth counts into numeric market evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      if (url.includes('getStockCountChanges')) {
        return { ok: true, text: async () => JSON.stringify({ data: { ydlist: [{ t: 4, ct: 1 }, { t: 8, ct: 2 }] } }) };
      }
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('ulist.np/get')) {
        return { ok: true, text: async () => JSON.stringify({ contents: JSON.stringify({ data: { diff: [{ f104: '100x', f105: '50x' }] } }) }) };
      }
      if (url.includes('allorigins.win/get')) {
        return { ok: true, text: async () => JSON.stringify({ contents: '' }) };
      }
      throw new Error(`unexpected request: ${url}`);
    }));
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });

    const result = await fetchAdvancedMarketSnapshot({}, 'summary');

    expect(result.snapshot.upCount).toBeNull();
    expect(result.snapshot.downCount).toBeNull();
    expect(result.snapshot.reason).toContain('INVALID_BREADTH_FIELDS');
    expect(result.text).not.toContain('100x');
  });

  it('does not report a summary READY when quote time or required numeric fields are missing', async () => {
    const fieldsFor = (name, code, { missingHigh = false } = {}) => {
      const fields = Array(40).fill('');
      fields[1] = name;
      fields[2] = code;
      fields[3] = '100';
      fields[4] = '99';
      fields[5] = '99';
      fields[32] = '1';
      fields[33] = missingHigh ? '' : '101';
      fields[34] = '98';
      fields[37] = '10000';
      return `v_${code}="${fields.join('~')}";`;
    };
    const rawTencent = [
      fieldsFor('SSE Composite', '000001'),
      fieldsFor('SZSE Component', '399001', { missingHigh: true }),
      fieldsFor('ChiNext', '399006'),
      fieldsFor('Treasury ETF 511260', '511260'),
      fieldsFor('Treasury ETF 511090', '511090'),
    ].join('');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      if (url.includes('getStockCountChanges')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ data: { ydlist: [{ t: 4, ct: 1 }, { t: 8, ct: 2 }] } }),
        };
      }
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('https://qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => JSON.stringify({ contents: rawTencent }) };
      }
      if (url.includes('allorigins.win/get')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ contents: JSON.stringify({ data: { diff: [{ f104: 100, f105: 50 }] } }) }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    }));
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });

    const result = await fetchAdvancedMarketSnapshot({}, 'summary');

    expect(result.snapshot.status).toBe('DEGRADED');
    expect(result.snapshot.tradingDate).toBeNull();
    expect(result.snapshot.observedAt).toBeNull();
    expect(result.snapshot.breadthObservedAt).toBeNull();
    expect(result.snapshot.reason).toContain('INVALID_ASSET_FIELDS');
    expect(result.snapshot.reason).toContain('MISSING_BREADTH_OBSERVED_AT');
    expect(result.snapshot.reason).toContain('MISSING_QUOTE_OBSERVED_AT');
  });

  it('keeps a completely unavailable core quote marked as missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network unavailable')));
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });

    const result = await fetchAdvancedMarketSnapshot({}, 'full');

    expect(result.snapshot.status).toBe('MISSING');
  });
});
