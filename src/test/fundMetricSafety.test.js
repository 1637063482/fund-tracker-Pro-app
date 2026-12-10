// 基金风险与比较工具的不可靠派生指标安全边界测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { defineTools } from '../utils/ai/tools-definitions';
import { ToolResultChannel } from '../utils/ai/tools/channel';
import { ToolRegistry } from '../utils/ai/tools/registry';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const fundProfile = (code, name) => ({
  data: {
    fd_name: name,
    type_desc: '混合型',
    manager_name: '基金经理',
    fund_derived: { unit_nav: '1.2345', end_date: '2026-08-12', nav_grl1m: '1.1', nav_grl3m: '2.2', nav_grl6m: '3.3', nav_grl1y: '4.4', nav_grl3y: '5.5' },
    fund_rates: { subscribe_rate: '1.5', subscribe_discount: '0.1' },
    totshare: '10亿',
    fd_code: code,
  },
});

const navHistory = Array.from({ length: 30 }, (_, index) => ({ FSRQ: `2026-07-${String(index + 1).padStart(2, '0')}`, DWJZ: String(1 + index / 100) }));

describe('fund metric safety boundaries', () => {
  it('does not let unrequested disabled risk derivatives downgrade ready comparison evidence', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-02T08:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('danjuanfunds.com')
        ? (url.includes('000001') ? fundProfile('000001', 'Fund A') : fundProfile('000002', 'Fund B'))
        : { Data: { LSJZList: navHistory } }),
    })));

    try {
      const settings = { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' };
      const registry = new ToolRegistry(settings, { provider: 'openai', useWebSearch: false });
      const channel = new ToolResultChannel();
      await registry.executeOne('get_fund_comparison', { fundCodes: ['000001', '000002'] }, 'comparison-ready', { settings }, channel);

      const record = channel.getRecord('comparison-ready');
      expect(record.status).toBe('READY');
      expect(record.output).toContain('DISABLED');
      expect(record.evidence.map(item => item.status)).toEqual(['READY', 'READY', 'READY']);
      expect(record.evidence).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ reason: 'UNVERIFIED_BENCHMARK_AND_RISK_ALGORITHMS' }),
      ]));
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('keeps base fund fields while replacing invalid correlation with date-aligned return correlation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('danjuanfunds.com')
        ? (url.includes('000001') ? fundProfile('000001', '基金甲') : fundProfile('000002', '基金乙'))
        : { Data: { LSJZList: navHistory } }),
    })));

    try {
      const result = await HANDLER_MAP.get('get_fund_comparison')({
        args: { fundCodes: ['000001', '000002'] },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      });

      expect(result.output).toContain('基金甲');
      expect(result.output).toContain('最新净值');
      expect(result.output).toContain('申购费率');
      expect(result.output).toContain('日期对齐收益率相关性矩阵');
      expect(result.output).not.toContain('NAV 水平或数组位置对齐');
      expect(result.output).not.toMatch(/Sharpe|最大回撤|波动率/);
      expect(result.evidence.map(item => item.status)).toEqual(['READY', 'READY', 'STALE']);
      expect(result.evidence.slice(0, 2)).toEqual(expect.arrayContaining([
        expect.objectContaining({
          evidenceType: 'MARKET_OBSERVATION',
          observedAt: '2026-08-12T07:00:00.000Z',
          effectiveAvailableAt: expect.any(String),
          staleAfter: '2026-08-16T07:00:00.000Z',
        }),
      ]));
      expect(result.evidence[2]).toMatchObject({
        contractState: 'STRUCTURED', rawOrDerived: 'DERIVED', methodVersion: 'pearson-aligned-returns.v1',
        observedAt: '2026-07-30T07:00:00.000Z',
        effectiveAvailableAt: expect.any(String),
        staleAfter: '2026-08-03T07:00:00.000Z',
      });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('marks a confirmed NAV stale at the exact staleAfter boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-16T07:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => fundProfile('000001', '鍩洪噾鐢?') }));

    try {
      const result = await HANDLER_MAP.get('get_realtime_fund_data')({
        args: { fundCode: '000001' },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      });

      expect(result.evidence[0]).toMatchObject({ status: 'STALE', reason: 'CONFIRMED_NAV_STALE' });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('fails closed before fetching when the explicit benchmark price type has no implemented source', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: {
        fundCode: '000001',
        benchmark: { code: 'sh000300', market: 'CN', currency: 'CNY', priceType: 'TOTAL_RETURN_INDEX' },
      },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      portfolioStats: {
        computedFundsWithMetrics: [{
          fundCode: '000001',
          riskBenchmarkMetadata: { type: '股票型', market: 'CN', currency: 'CNY' },
        }],
      },
    });

    expect(result.output).toContain('MISSING_BENCHMARK_SOURCE');
    expect(result.output).toContain('不会把价格指数冒充全收益指数');
    expect(result.output).not.toMatch(/Beta:|Alpha\(年化\)|Sharpe\(|最大回撤:|跟踪误差\(年化\)/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('preserves missing fund values as null and degrades the profile evidence instead of inventing zero', async () => {
    const incompleteProfile = code => ({
      data: {
        fd_name: `基金${code}`, fd_code: code, type_desc: '混合型', fund_derived: {}, fund_rates: {},
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('danjuanfunds.com')
        ? (url.includes('000001') ? incompleteProfile('000001') : incompleteProfile('000002'))
        : { Data: { LSJZList: navHistory } }),
    })));

    const result = await HANDLER_MAP.get('get_fund_comparison')({
      args: { fundCodes: ['000001', '000002'] },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('最新净值 | -- | --');
    expect(result.output).toContain('近1月 | -- | --');
    expect(result.evidence.slice(0, 2).every(item => item.status === 'DEGRADED')).toBe(true);
    expect(result.evidence.slice(0, 2).every(item => item.reason === 'PARTIAL_FUND_PROFILE_FIELDS')).toBe(true);
    expect(result.evidence.slice(0, 2).every(item => item.data.nav === null && item.data.returns.m1 === null)).toBe(true);
  });

  it('rejects fund numeric fields with trailing text instead of partially parsing them', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({
        ...fundProfile('000001', '基金甲'),
        data: { ...fundProfile('000001', '基金甲').data, fund_derived: { ...fundProfile('000001', '基金甲').data.fund_derived, unit_nav: '1.2345x' } },
      }),
    }));

    const result = await HANDLER_MAP.get('get_realtime_fund_data')({
      args: { fundCode: '000001' }, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'DEGRADED', data: { unitNav: null } });
    expect(result.output).toContain('【最新确认净值】MISSING');
    expect(result.output).not.toContain('1.2345x');
  });

  it('does not partially parse a malformed historical NAV cell', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ Data: { LSJZList: navHistory.map((item, index) => index === 0 ? { ...item, DWJZ: '1.01x' } : item) } }),
    }));

    const result = await HANDLER_MAP.get('get_fund_history_data')({
      args: { fundCode: '000001' }, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'DEGRADED', data: { navs: expect.arrayContaining([null]) } });
  });

  it('keeps the latest valid history observation when the newest source row is malformed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-30T08:00:00.000Z'));
    const malformedLatestHistory = [...navHistory].reverse().map((item, index) => (
      index === 0 ? { ...item, FSRQ: '2026-02-30', DWJZ: '1.01x' } : item
    ));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ Data: { LSJZList: malformedLatestHistory } }),
    }));

    try {
      const result = await HANDLER_MAP.get('get_fund_history_data')({
        args: { fundCode: '000001' }, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      });

      expect(result.evidence[0]).toMatchObject({
        status: 'DEGRADED', reason: 'INVALID_NAV_HISTORY_FIELDS',
        evidenceType: 'MARKET_OBSERVATION', observedAt: '2026-07-29T07:00:00.000Z',
      });
      expect(result.evidence[0].data.navs.filter(Number.isFinite)).toHaveLength(29);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('does not partially parse malformed subscription fee fields', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({
        ...fundProfile('000001', '基金甲'),
        data: {
          ...fundProfile('000001', '基金甲').data,
          fund_rates: { subscribe_rate: '1.5x', subscribe_discount: '0.5x' },
        },
      }),
    }));

    const result = await HANDLER_MAP.get('get_realtime_fund_data')({
      args: { fundCode: '000001' },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(result.output).not.toContain('申购费:0.75%');
    expect(result.evidence[0]).toMatchObject({ status: 'DEGRADED', reason: 'INVALID_FUND_RATE_FIELDS' });
    expect(result.evidence[0].data.subscribeFee).toBeNull();
  });

  it('keeps malformed comparison fee fields as N/A and degrades profile evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('danjuanfunds.com')
        ? {
          ...fundProfile(url.includes('000001') ? '000001' : '000002', '基金甲'),
          data: {
            ...fundProfile(url.includes('000001') ? '000001' : '000002', '基金甲').data,
            fund_rates: { subscribe_rate: '1.5x', subscribe_discount: '0.5x' },
          },
        }
        : { Data: { LSJZList: navHistory } }),
    })));

    const result = await HANDLER_MAP.get('get_fund_comparison')({
      args: { fundCodes: ['000001', '000002'] },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('申购费率 | N/A | N/A');
    expect(result.evidence.slice(0, 2).every(item => item.status === 'DEGRADED')).toBe(true);
    expect(result.evidence.slice(0, 2).every(item => item.reason === 'INVALID_FUND_RATE_FIELDS')).toBe(true);
  });

  it('does not correlate a comparison history containing malformed NAV or dates', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-02T08:00:00.000Z'));
    const malformedHistory = navHistory.map((item, index) => index === 0
      ? { ...item, DWJZ: '1.01x' }
      : (index === 1 ? { ...item, FSRQ: '2026-02-30' } : item));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('danjuanfunds.com')
        ? (url.includes('000001') ? fundProfile('000001', 'Fund A') : fundProfile('000002', 'Fund B'))
        : { Data: { LSJZList: malformedHistory } }),
    })));

    try {
      const result = await HANDLER_MAP.get('get_fund_comparison')({
        args: { fundCodes: ['000001', '000002'] },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      });

      expect(result.evidence[2]).toMatchObject({ status: 'DEGRADED', reason: 'INVALID_NAV_HISTORY_FIELDS' });
      expect(result.evidence[2].data).toEqual(expect.arrayContaining([
        expect.objectContaining({
          reason: 'INVALID_NAV_HISTORY_FIELDS', value: expect.any(Number), sampleSize: 27,
        }),
      ]));
      expect(result.evidence[2].qualityFlags).toContain('INVALID_NAV_HISTORY_FIELDS');
      expect(result.output).not.toContain('MISSING(INVALID_NAV_HISTORY_FIELDS');
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('keeps tool definitions and handlers in parity', () => {
    const definedNames = defineTools({ serperApiKey: 'test', tavilyApiKey: 'test', exaApiKey: 'test' })
      .map(tool => tool.function.name)
      .sort();
    const handlerNames = [...HANDLER_MAP.keys()].sort();

    expect(definedNames).toEqual(handlerNames);
  });

  it('marks comparison and risk boundaries accurately in the tool and runtime prompt contracts', () => {
    const tools = defineTools({});
    const comparison = tools.find(tool => tool.function.name === 'get_fund_comparison');
    const risk = tools.find(tool => tool.function.name === 'get_fund_risk_metrics');
    const prompt = buildFullSystemPrompt();

    expect(comparison.function.description).toContain('至少20个同日区间收益率样本');
    expect(comparison.function.description).toContain('独立的显式基准工具');
    expect(risk.function.description).toContain('显式兼容基准');
    expect(risk.function.description).toContain('缺合同、样本不足或来源不支持时返回 MISSING');
    expect(prompt).toContain('get_fund_risk_metrics(仅在显式兼容');
    expect(prompt).not.toContain('get_fund_comparison(2-5只横向对比:收益/排名/回撤/波动率/费率/规模/经理/相关性矩阵)');
  });
});
