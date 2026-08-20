// Cboe VIX 日收盘背景证据与隔夜雷达注入合同测试
import { describe, expect, it, vi } from 'vitest';

// ---
import * as orchestrator from '../utils/ai/orchestrator';

const CBOE_VIX_HISTORY_URL = 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv';
const VALID_CSV = [
  'DATE,OPEN,HIGH,LOW,CLOSE',
  '2026-08-11,16.10,16.50,15.80,16.20',
  '2026-08-12,16.20,17.00,16.00,16.80',
].join('\n');

const tencentQuote = () => {
  const fields = Array(33).fill('');
  fields[1] = 'NASDAQ';
  fields[2] = 'IXIC';
  fields[3] = '22000.5';
  fields[32] = '1.25';
  return `v_usIXIC="${fields.join('~')}";`;
};

describe('Cboe VIX daily-close overnight evidence', () => {
  it('parses the latest valid Cboe close as degraded background, never realtime VIX', () => {
    const result = orchestrator.buildVixDailyCloseEvidence(
      VALID_CSV,
      '2026-08-13T07:00:00.000Z',
      CBOE_VIX_HISTORY_URL,
      '2026-08-13T08:00:00.000Z',
    );

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toContain('VIX_DAILY_CLOSE');
    expect(result.lines[0]).toContain('observationDate=2026-08-12');
    expect(result.lines[0]).toContain('close=16.8');
    expect(result.lines[0]).toContain('非实时');
    expect(result.lines[0]).toContain('licenseReview=PENDING');
    expect(result.lines[0]).not.toContain('实时 VIX');
    expect(result.lines[0]).toContain('不触发交易许可');
    expect(result.lines[0]).toContain(CBOE_VIX_HISTORY_URL);
    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', evidenceType: 'NUMERIC', observedAt: null,
      fetchedAt: '2026-08-13T07:00:00.000Z', reason: 'MISSING_OBSERVATION_TIME',
      sourceUrl: CBOE_VIX_HISTORY_URL,
      data: {
        metric: 'VIX_DAILY_CLOSE', observationDate: '2026-08-12', asOfDate: '2026-08-12', close: 16.8,
      },
      qualityFlags: expect.arrayContaining(['MISSING_OBSERVATION_TIME', 'LICENSE_REVIEW_PENDING']),
    });
    expect(result.evidence[0].status).not.toBe('READY');
  });

  it('accepts the official Cboe MM/DD/YYYY date format only after strict round-trip normalization', () => {
    const result = orchestrator.buildVixDailyCloseEvidence([
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '08/11/2026,16.10,16.50,15.80,16.20',
      '08/12/2026,16.20,17.00,16.00,16.80',
    ].join('\n'), '2026-08-13T07:00:00.000Z', CBOE_VIX_HISTORY_URL, '2026-08-13T08:00:00.000Z');

    expect(result.evidence[0].data).toMatchObject({
      observationDate: '2026-08-12', asOfDate: '2026-08-12', close: 16.8,
    });
    expect(result.evidence[0].status).toBe('DEGRADED');
  });

  it.each([
    ['empty source', '', 'CBOE_VIX_EMPTY_SOURCE'],
    ['wrong header', 'DATE,OPEN,HIGH,LOW,VALUE\n2026-08-12,16,17,15,16.8', 'CBOE_VIX_HEADER_INVALID'],
    ['invalid date', 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-02-30,16,17,15,16.8', 'CBOE_VIX_DATE_INVALID'],
    ['invalid numeric', 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-08-12,16,17,15,16.8x', 'CBOE_VIX_NUMERIC_INVALID'],
    ['non-finite numeric', 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-08-12,16,17,15,Infinity', 'CBOE_VIX_NUMERIC_INVALID'],
    ['negative value', 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-08-12,-0.1,17,15,16.8', 'CBOE_VIX_NEGATIVE_VALUE'],
    ['high below low', 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-08-12,16,14,15,14.5', 'CBOE_VIX_OHLC_INVALID'],
    ['close outside OHLC range', 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-08-12,16,17,15,18', 'CBOE_VIX_OHLC_INVALID'],
  ])('fails closed for %s', (_name, csv, reason) => {
    const result = orchestrator.buildVixDailyCloseEvidence(
      csv,
      '2026-08-13T07:00:00.000Z',
      CBOE_VIX_HISTORY_URL,
      '2026-08-13T08:00:00.000Z',
    );

    expect(result.lines).toEqual([]);
    expect(result.evidence[0]).toMatchObject({
      status: 'MISSING', reason, sourceUrl: CBOE_VIX_HISTORY_URL,
      observedAt: null, data: { close: null },
      qualityFlags: expect.arrayContaining([reason]),
    });
    expect(result.evidence[0].status).not.toBe('READY');
  });

  it('keeps a valid older row while excluding a newer polluted OHLC row', () => {
    const result = orchestrator.buildVixDailyCloseEvidence([
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '2026-08-11,16.10,16.50,15.80,16.20',
      '2026-08-12,16.20,17.00,16.00,18.00',
    ].join('\n'), '2026-08-13T07:00:00.000Z', CBOE_VIX_HISTORY_URL, '2026-08-13T08:00:00.000Z');

    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', reason: 'CBOE_VIX_OHLC_INVALID', observedAt: null,
      data: { observationDate: '2026-08-11', close: 16.2 },
      qualityFlags: expect.arrayContaining(['OHLC_INVALID']),
    });
    expect(result.lines[0]).toContain('observationDate=2026-08-11');
    expect(result.lines[0]).not.toContain('close=18');
    expect(result.evidence[0].status).not.toBe('READY');
  });

  it('rejects duplicate dates and future dates without selecting them as a READY close', () => {
    const duplicate = orchestrator.buildVixDailyCloseEvidence([
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '2026-08-12,16,17,15,16.8',
      '2026-08-12,16,17,15,16.9',
    ].join('\n'), '2026-08-13T07:00:00.000Z', CBOE_VIX_HISTORY_URL, '2026-08-13T08:00:00.000Z');
    expect(duplicate.lines).toEqual([]);
    expect(duplicate.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'CBOE_VIX_DUPLICATE_DATE' });

    const future = orchestrator.buildVixDailyCloseEvidence([
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '2026-08-12,16,17,15,16.8',
      '2026-08-14,17,18,16,17.4',
    ].join('\n'), '2026-08-13T07:00:00.000Z', CBOE_VIX_HISTORY_URL, '2026-08-13T08:00:00.000Z');
    expect(future.lines[0]).toContain('observationDate=2026-08-12');
    expect(future.evidence[0]).toMatchObject({ status: 'DEGRADED', reason: 'CBOE_VIX_FUTURE_DATE_REJECTED' });
    expect(future.evidence[0].qualityFlags).toContain('FUTURE_DATE_REJECTED');
    expect(future.evidence[0].status).not.toBe('READY');
  });

  it('keeps existing US index evidence and rotates the Cboe request through the next proxy', async () => {
    const northboundSse = 'jsonpNorthbound({"result":[{"totalVolume":"689.38","totalAmount":"1,551.63","tradeDate":"20260813"}]})';
    const northboundSzse = [{
      metadata: { catalogid: 'SGT_SGTJYRB', subname: '2026-08-13', tabkey: 'tab1' },
      data: [
        { label: '当日交易总额（亿元人民币）', total: '1,733.02' },
        { label: '当日交易总笔数（万笔）', total: '785.61' },
      ],
    }];
    const fetchImpl = vi.fn(async url => {
      const rawUrl = String(url);
      const decodedUrl = decodeURIComponent(rawUrl);
      const throughFallback = rawUrl.includes('allorigins.win');
      if (decodedUrl.includes('qt.gtimg.cn')) return { ok: true, text: async () => tencentQuote() };
      if (decodedUrl.includes('cdn.cboe.com')) {
        return throughFallback
          ? { ok: true, text: async () => JSON.stringify({ contents: VALID_CSV }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('query.sse.com.cn')) {
        return throughFallback
          ? { ok: true, text: async () => JSON.stringify({ contents: northboundSse }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('www.szse.cn/api/report/ShowReport/data')) {
        return throughFallback
          ? { ok: true, json: async () => ({ contents: JSON.stringify(northboundSzse) }) }
          : { ok: false, status: 502 };
      }
      return { ok: false, status: 404 };
    });

    const result = await orchestrator.fetchOvernightMarketEvidence(
      { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      undefined,
      fetchImpl,
      '2026-08-13T08:00:00.000Z',
    );

    expect(result.lines.some(line => line.includes('NASDAQ'))).toBe(true);
    expect(result.lines.some(line => line.includes('VIX_DAILY_CLOSE'))).toBe(true);
    expect(result.evidence.some(item => item.data?.metric === 'VIX_DAILY_CLOSE')).toBe(true);
    expect(result.evidence.some(item => item.data?.metric === 'NORTHBOUND_DAILY_TURNOVER')).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(7);
    expect(fetchImpl.mock.calls.every(([url]) => !url.startsWith(CBOE_VIX_HISTORY_URL))).toBe(true);
    expect(fetchImpl.mock.calls.some(([url]) => url.includes('allorigins.win'))).toBe(true);
  });
});
