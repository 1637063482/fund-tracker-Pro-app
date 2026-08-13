// 债券指数表现工具的信用利差安全边界测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

describe('get_bond_market_data', () => {
  it('returns DISABLED rather than treating index returns as a credit spread', async () => {
    const payload = 'v_sh000012="1~国债指数~000012~100.05~100.00";v_sh000013="1~企业债指数~000013~100.20~100.00";';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ contents: payload }),
      text: async () => JSON.stringify({ contents: payload }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {},
      settings: { proxyMode: 'allorigins' },
    });

    expect(result.output).toContain('DISABLED');
    expect(result.output).toContain('指数涨跌不等于信用利差');
    expect(result.output).toContain('期限、评级、收益率单位和观测时点');
    expect(result.output).toContain('国债指数(000012): +0.05%');
    expect(result.output).toContain('企债指数(000013): +0.20%');
    expect(result.output).toContain('不代表收益率利差或信用风险溢价');
    expect(result.output).not.toContain('15bp');
    expect(result.output).not.toContain('已在大盘雷达中注入');
    expect(result.output).toContain('仅以本轮上下文实际附带的 EvidenceEnvelope 为准');
    expect(result.output).not.toMatch(/信用利差.*(?:收窄|走阔)|(?:收窄|走阔).*信用利差/);
  });

  it('does not advertise index returns as a usable credit-spread signal', () => {
    const tool = defineTools({}).find(item => item.function.name === 'get_bond_market_data');
    const prompt = buildFullSystemPrompt();

    expect(tool.function.description).toContain('DISABLED');
    expect(tool.function.description).toContain('指数涨跌不等于信用利差');
    expect(tool.function.description).toContain('期限、评级、收益率单位和观测时点');
    expect(prompt).not.toContain('get_bond_market_data(信用利差)');
    expect(prompt).not.toContain('利差收窄');
    expect(prompt).not.toContain('利差走阔');
  });
});
