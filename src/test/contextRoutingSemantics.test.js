// 轻量路由、历史推断和动态上下文证据分层测试
import { describe, expect, it } from 'vitest';

// ---
import { downsampleHistory } from '../utils/ai/context/history';
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { buildLatestStateWrapper } from '../utils/ai/prompts/wrapper';

const stats = {
  monthsLeft: 12,
  requiredMonthly: 1000,
  alpha: 0.01,
  deviationAmount: 0,
  totalCurrentValue: 100000,
  totalProfit: 1000,
  overallXirr: 0.08,
  overallSimpleReturn: 0.01,
};

describe('context routing semantics', () => {
  it('labels old assistant content as historical model inference instead of current fact', () => {
    const history = downsampleHistory([
      { role: 'user', content: '昨天怎么看市场？', timestamp: '2026-08-11T01:00:00.000Z' },
      { role: 'assistant', content: '核心结论：应该加仓。', timestamp: '2026-08-11T01:01:00.000Z' },
    ], { maxHistoryMessages: 6 });

    expect(history[0].content).toContain('HISTORICAL_MODEL_INFERENCE');
    expect(history[0].content).toContain('NOT_CURRENT_FACT');
    expect(history[0].content).not.toContain('AI摘要:');
    expect(buildFullSystemPrompt()).not.toContain('[跨日]标记/AI摘要');
  });

  it('distinguishes ledger, market observations, user input and model history in the wrapper', () => {
    const wrapper = buildLatestStateWrapper(
      'market snapshot', 'memo', stats, { idleFunds: 5, targetAmount: 999999, targetAnnualRate: 5 },
      'fund table', 'todos', 'alerts', 'user instruction',
    );

    expect(wrapper).toContain('MARKET_OBSERVATION');
    expect(wrapper).toContain('PORTFOLIO_LEDGER');
    expect(wrapper).toContain('USER_INPUT');
    expect(wrapper).toContain('MODEL_HISTORY_NOT_CURRENT_FACT');
  });
});
