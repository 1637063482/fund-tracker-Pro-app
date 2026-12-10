// 实际行情快照降级到单次分析阻断链测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const orchestratorSpies = vi.hoisted(() => ({
  orchestrator: vi.fn(),
}));

vi.mock('../utils/ai/orchestrator', () => ({
  orchestratorChat: orchestratorSpies.orchestrator,
}));

vi.mock('../config/firebase', () => ({
  auth: { currentUser: null },
  appId: 'test-app',
  db: {},
}));

vi.mock('../config/featureFlags', () => ({
  ENABLE_AI_ANALYSIS_REGENERATION: true,
  assertAiAnalysisEnabled: vi.fn(),
}));

import { analyzeFundWithAI } from '../utils/ai/core';

const fund = {
  name: '测试基金',
  fundCode: '000001',
  currentValue: 100,
  totalInvested: 100,
  profit: 0,
  transactions: [],
};

const profile = {
  fd_name: '测试基金',
  type_desc: '混合型',
  sec_header_base_data: [],
  fund_derived: {},
};

const tencentLine = (name, code) => {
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

const tencentSnapshot = [
  tencentLine('上证指数', '000001'),
  tencentLine('深证成指', '399001'),
  tencentLine('创业板指', '399006'),
  tencentLine('国债ETF', '511260'),
  tencentLine('国债ETF', '511090'),
].join('');

describe('actual degraded market analysis guard', () => {
  beforeEach(() => {
    orchestratorSpies.orchestrator.mockReset().mockResolvedValue('unexpected report');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('https://qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => JSON.stringify({ contents: tencentSnapshot }) };
      }
      if (url.includes('allorigins.win/get') && decodeURIComponent(url).includes('ulist.np')) {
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
        return { ok: true, json: async () => ({ data: {} }) };
      }
      throw new Error(`network disabled in test: ${url}`);
    }));
    vi.spyOn(document.head, 'appendChild').mockImplementation(script => {
      script.onerror?.();
      return script;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('blocks the provider after the real quantitative snapshot reports missing required market subdomains', async () => {
    const error = await analyzeFundWithAI({}, fund, profile).catch(value => value);

    expect(error).toMatchObject({
      code: 'AI_MARKET_DATA_UNAVAILABLE',
      status: 'DEGRADED',
    });
    expect(error.message).toContain('必需行情子域缺失');
    expect(orchestratorSpies.orchestrator).not.toHaveBeenCalled();
  });
});
