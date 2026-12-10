// 财经新闻与跨资产工具的来源、时间和检索证据边界测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { buildNewsEvidencePacket } from '../utils/ai/news-evidence';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import {
  buildMissingOvernightEvidence,
  buildOvernightMarketEvidence,
  fetchOvernightMarketEvidence,
} from '../utils/ai/orchestrator';

describe('evidence provenance', () => {
  it('labels semantic/keyword search output as a search summary rather than an original announcement', () => {
    const packet = buildNewsEvidencePacket([{
      title: 'search result', content: 'summary', url: 'https://www.pbc.gov.cn/example.html',
      time: '2026-08-13T07:00:00.000Z', source: 'Exa', retrieval: 'semantic_news', eventCluster: 'event',
    }], 'macro', '2026-08-13T07:01:00.000Z');

    expect(packet.items[0]).toMatchObject({
      evidenceForm: 'SEARCH_SUMMARY', evidenceEligible: false,
      qualityFlags: ['SEARCH_SUMMARY_NOT_ORIGINAL_DOCUMENT'],
    });
  });

  it('keeps cross-asset evidence degraded until per-asset calendars and observation times exist', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({ contents: 'unparseable-but-nonempty-source-payload' }),
    }));
    try {
      const result = await HANDLER_MAP.get('get_cross_asset_data')({ args: {}, settings: {} });
      expect(result.evidence[0]).toMatchObject({
        contractState: 'STRUCTURED', status: 'MISSING',
        reason: 'MISSING_CROSS_ASSET_QUOTES',
      });
      expect(result.evidence[0]).toMatchObject({
        unit: 'declared_per_asset', grain: 'cross_asset_quote', requiredFor: ['OPTIONAL_CONTEXT'],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not claim VIX is injected when the cross-asset sources do not provide it', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ contents: 'v_fxUSDCNY="51~美元人民币~fxUSDCNY~7.2000~7.1000";' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ contents: 'unparseable-futures-payload' }),
      }));
    try {
      const result = await HANDLER_MAP.get('get_cross_asset_data')({ args: {}, settings: {} });

      expect(result.output).not.toContain('美股/VIX');
      expect(result.output).toContain('本工具不提供 VIX');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('wraps overnight US index quotes with source, timestamp, currency and calendar metadata', () => {
    const fields = Array(33).fill('');
    fields[1] = '纳斯达克';
    fields[2] = 'IXIC';
    fields[3] = '22000.5';
    fields[30] = '20260812160000';
    fields[32] = '1.25';
    const result = buildOvernightMarketEvidence(
      `v_usIXIC="${fields.join('~')}";`,
      '2026-08-13T07:00:00.000Z',
      'https://qt.gtimg.cn/q=us.IXIC',
    );

    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', evidenceType: 'NUMERIC', observedAt: null,
      reason: 'MISSING_VERIFIED_TIMESTAMP_SEMANTICS',
      data: {
        currency: 'USD', instrumentTimeZone: 'America/New_York', tradingCalendar: 'US_EQUITY',
        sourceTimestampRaw: '20260812160000', sourceTimestampSemantics: 'UNVERIFIED',
      },
    });
  });

  it('emits an explicit missing overnight envelope when the source cannot be fetched', () => {
    expect(buildMissingOvernightEvidence(
      '2026-08-13T07:00:00.000Z', 'https://qt.gtimg.cn/q=us.IXIC',
    )).toMatchObject({ status: 'MISSING', reason: 'SOURCE_FETCH_ERROR' });
    expect(buildOvernightMarketEvidence(
      '', '2026-08-13T07:00:00.000Z', 'https://qt.gtimg.cn/q=us.IXIC',
    ).evidence[0]).toMatchObject({ status: 'MISSING', reason: 'MISSING_SOURCE_PAYLOAD' });
  });

  it('does not accept numeric-prefix pollution in overnight index quotes', () => {
    const fields = Array(33).fill('');
    fields[1] = 'NASDAQ';
    fields[2] = 'IXIC';
    fields[3] = '22000.5x';
    fields[32] = '1.25x';

    const result = buildOvernightMarketEvidence(
      `v_usIXIC="${fields.join('~')}";`,
      '2026-08-13T07:00:00.000Z',
      'https://qt.gtimg.cn/q=us.IXIC',
    );

    expect(result.lines).toEqual([]);
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'MISSING_SOURCE_PAYLOAD' });
  });

  it('fetches overnight quotes through rotating CORS proxies instead of the source URL', async () => {
    const fields = Array(33).fill('');
    fields[1] = '纳斯达克';
    fields[2] = 'IXIC';
    fields[3] = '22000.5';
    const fetchImpl = vi.fn(async url => {
      const decodedUrl = decodeURIComponent(url);
      if (decodedUrl.includes('qt.gtimg.cn')) {
        return url.includes('allorigins.win')
          ? { ok: true, text: async () => JSON.stringify({ contents: `v_usIXIC="${fields.join('~')}";` }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('cdn.cboe.com')) {
        return url.includes('allorigins.win')
          ? { ok: true, text: async () => JSON.stringify({ contents: 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-08-12,16,17,15,16.8' }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('query.sse.com.cn')) {
        return url.includes('allorigins.win')
          ? { ok: true, text: async () => JSON.stringify({ contents: '?({"result":[{"TOTAL_VOLUME":"689.38","TOTAL_AMOUNT":"1,551.63","TRADE_DATE":"2026-08-20"}]})' }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('www.szse.cn/api/report/ShowReport/data')) {
        return url.includes('allorigins.win')
          ? { ok: true, json: async () => ({ contents: JSON.stringify([{
            metadata: { catalogid: 'SGT_SGTJYRB', subname: '2026-08-20', tabkey: 'tab1' },
            data: [
              { label: '当日交易总额（亿元人民币）', total: '1,733.02' },
              { label: '当日交易总笔数（万笔）', total: '785.61' },
            ],
          }]) }) }
          : { ok: false, status: 502 };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchOvernightMarketEvidence({
      proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}',
    }, undefined, fetchImpl);

    expect(result.evidence.some(item => item.data?.code === 'IXIC')).toBe(true);
    expect(result.lines.some(line => line.includes('VIX_DAILY_CLOSE'))).toBe(true);
    expect(result.evidence.some(item => item.data?.metric === 'NORTHBOUND_DAILY_TURNOVER')).toBe(false);
    expect(result.evidence.some(item => item.data?.dataset === 'northbound')).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(fetchImpl.mock.calls.every(([url]) => !url.startsWith('https://qt.gtimg.cn/'))).toBe(true);
    expect(fetchImpl.mock.calls.every(([url]) => !decodeURIComponent(String(url)).includes('query.sse.com.cn'))).toBe(true);
    expect(fetchImpl.mock.calls.every(([url]) => !decodeURIComponent(String(url)).includes('www.szse.cn'))).toBe(true);
  });
});
