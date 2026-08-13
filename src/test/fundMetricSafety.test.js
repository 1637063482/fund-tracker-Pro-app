// 基金风险与比较工具的不可靠派生指标安全边界测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const fundProfile = (code, name) => ({
  data: {
    fd_name: name,
    type_desc: '混合型',
    manager_name: '基金经理',
    fund_derived: { unit_nav: '1.2345', nav_grl1m: '1.1', nav_grl3m: '2.2', nav_grl6m: '3.3', nav_grl1y: '4.4', nav_grl3y: '5.5' },
    fund_rates: { subscribe_rate: '1.5', subscribe_discount: '0.1' },
    totshare: '10亿',
    fd_code: code,
  },
});

const navHistory = Array.from({ length: 30 }, (_, index) => ({ FSRQ: `2026-07-${String(index + 1).padStart(2, '0')}`, DWJZ: String(1 + index / 100) }));

describe('fund metric safety boundaries', () => {
  it('keeps base fund fields while replacing invalid correlation with date-aligned return correlation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('danjuanfunds.com')
        ? (url.includes('000001') ? fundProfile('000001', '基金甲') : fundProfile('000002', '基金乙'))
        : { Data: { LSJZList: navHistory } }),
    })));

    const result = await HANDLER_MAP.get('get_fund_comparison')({
      args: { fundCodes: ['000001', '000002'] },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('基金甲');
    expect(result.output).toContain('最新净值');
    expect(result.output).toContain('申购费率');
    expect(result.output).toContain('DISABLED');
    expect(result.output).toContain('日期对齐收益率相关性矩阵');
    expect(result.output).not.toContain('NAV 水平或数组位置对齐');
    expect(result.output).not.toMatch(/Sharpe|最大回撤|波动率/);
  });

  it('fails closed for fund risk metrics until the return and drawdown algorithms are repaired', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: {
        fundCode: '000001',
        fundMetadata: { type: '股票型', market: 'CN', currency: 'CNY' },
        benchmark: { code: 'sh000300', market: 'CN', currency: 'CNY', priceType: 'TOTAL_RETURN_INDEX' },
      },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('DISABLED');
    expect(result.output).toContain('当前算法不可靠');
    expect(result.output).toContain('原始净值序列');
    expect(result.output).toContain('日期对齐收益率、兼容基准和经测试的回撤逻辑');
    expect(result.output).not.toMatch(/Beta|Alpha|Sharpe|最大回撤|恢复天数|跟踪误差|\bIR\b|击球区|仓位|选基/);
    expect(fetchSpy).not.toHaveBeenCalled();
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
    expect(comparison.function.description).toContain('其他风险派生判断保持 DISABLED');
    expect(risk.function.description).toContain('DISABLED');
    expect(risk.function.description).toContain('日期对齐收益率、兼容基准和经测试的回撤逻辑');
    expect(prompt).toContain('get_fund_risk_metrics(已禁用');
    expect(prompt).not.toContain('get_fund_comparison(2-5只横向对比:收益/排名/回撤/波动率/费率/规模/经理/相关性矩阵)');
  });
});
