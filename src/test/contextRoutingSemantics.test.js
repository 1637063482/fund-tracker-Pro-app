// 轻量路由、历史推断和动态上下文证据分层测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { orchestratorChat } from '../utils/ai/orchestrator';
import { downsampleHistory } from '../utils/ai/context/history';
import {
  isMarketDecisionAnalysis,
  resolveContextMode,
  shouldSuppressMarketPersistence,
  shouldSuppressProposalCards,
} from '../utils/ai/context-router';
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
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('injects the full review context for greetings', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '你好，需要我做什么？' } }] }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    await orchestratorChat({
      settings: {
        aiProvider: 'openai',
        openaiApiKey: 'test-key',
        openaiModel: 'gpt-test',
        idleFunds: 5555555,
      },
      portfolioStats: {
        ...stats,
        totalCurrentValue: 987654321,
        computedFundsWithMetrics: [{
          fundCode: '000001',
          name: 'SENSITIVE_FUND_TABLE_MARKER',
          currentValue: 987654321,
        }],
      },
      chatHistory: [],
      newMessage: '你好',
      marketData: 'SENSITIVE_MARKET_MARKER',
      todos: [{ type: 'ai_plan', condition: 'SENSITIVE_TODO_MARKER' }],
      memos: [{ target: 'GLOBAL_CONSTITUTION', coreLogic: 'SENSITIVE_MEMO_MARKER' }],
      useWebSearch: false,
    });

    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    const promptMessages = requestBody.messages.map(message => message.content).join('\n');

    expect(promptMessages).toContain('防幻觉');
    expect(promptMessages).toContain('来源');
    expect(promptMessages).toContain('时效');
    expect(promptMessages).toContain('你好');
    expect(promptMessages).toContain('PRECOMPUTED QUANTITATIVE DATA CONTRACT');
    expect(promptMessages).toContain('全盘市值');
    expect(promptMessages).toContain('持仓明细');
    expect(promptMessages).toContain('987,654,321');
    expect(promptMessages).toContain('5,555,555');
    expect(promptMessages).toContain('SENSITIVE_MARKET_MARKER');
    expect(promptMessages).toContain('SENSITIVE_TODO_MARKER');
    expect(promptMessages).toContain('SENSITIVE_MEMO_MARKER');
  });

  it('carries historical portfolio context into a greeting request', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '明白了。' } }] }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    await orchestratorChat({
      settings: {
        aiProvider: 'openai',
        openaiApiKey: 'test-key',
        openaiModel: 'gpt-test',
      },
      portfolioStats: { ...stats, computedFundsWithMetrics: [] },
      chatHistory: [
        {
          role: 'user',
          content: '请分析我的组合',
          timestamp: '2026-08-12T01:00:00.000Z',
        },
        {
          role: 'assistant',
          content: '[本轮摘要] SENSITIVE_HISTORICAL_PORTFOLIO_MARKER',
          timestamp: '2026-08-12T01:01:00.000Z',
        },
      ],
      newMessage: '好的',
      todos: [],
      memos: [],
      useWebSearch: false,
    });

    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(JSON.stringify(requestBody.messages)).toContain('SENSITIVE_HISTORICAL_PORTFOLIO_MARKER');
  });

  it('labels old assistant content as historical strategy context that requires current-data revalidation', () => {
    const history = downsampleHistory([
      { role: 'user', content: '昨天怎么看市场？', timestamp: '2026-08-11T01:00:00.000Z' },
      { role: 'assistant', content: '核心结论：应该加仓。', timestamp: '2026-08-11T01:01:00.000Z' },
    ], { maxHistoryMessages: 6 });

    expect(history[0].content).toContain('HISTORICAL_STRATEGY_CONTEXT');
    expect(history[0].content).toContain('REVALIDATE_CURRENT_DATA');
    expect(history[0].content).not.toContain('HISTORICAL_MODEL_INFERENCE');
    expect(history[0].content).not.toContain('NOT_CURRENT_FACT');
    expect(history[0].content).not.toContain('AI摘要:');
    expect(buildFullSystemPrompt()).not.toContain('[跨日]标记/AI摘要');
  });

  it('labels same-day assistant analysis as neutral model history that requires current-data revalidation', () => {
    const now = new Date().toISOString();
    const history = downsampleHistory([
      { role: 'user', content: '刚才怎么看？', timestamp: now },
      { role: 'assistant', content: '当前许可 OPPORTUNISTIC，净值 1.234，已买入。', timestamp: now },
    ], { maxHistoryMessages: 6 });

    expect(history[1].role).toBe('assistant');
    expect(history[1].content).toContain('MODEL_HISTORY_CONTEXT');
    expect(history[1].content).toContain('REVALIDATE_CURRENT_DATA');
    expect(history[1].content).not.toContain('MODEL_HISTORY_NOT_CURRENT_FACT');
    expect(history[1].content).toContain('可继承策略框架、用户偏好、条件与未完成决策');
    expect(history[1].content).toContain('当前行情、许可、净值、金额与执行状态必须重新核验');
  });

  it('distinguishes ledger, market observations, user input and model history in the wrapper', () => {
    const wrapper = buildLatestStateWrapper(
      'market snapshot', 'memo', stats, { idleFunds: 5, targetAmount: 999999, targetAnnualRate: 5 },
      'fund table', 'todos', 'alerts', 'user instruction',
    );

    expect(wrapper).toContain('MARKET_OBSERVATION');
    expect(wrapper).toContain('PORTFOLIO_LEDGER');
    expect(wrapper).toContain('USER_INPUT');
    expect(wrapper).toContain('MODEL_HISTORY_CONTEXT');
    expect(wrapper).not.toContain('MODEL_HISTORY_NOT_CURRENT_FACT');
  });

  it('uses the normalized target rate that the portfolio derivation used', () => {
    const wrapper = buildLatestStateWrapper(
      '', '', { ...stats, alpha: 0.03, targetAnnualRate: 5 },
      { idleFunds: 0, targetAnnualRate: '0' }, '', '', '', '检查组合',
    );

    expect(wrapper).toContain('基准年化: 5%');
  });

  it('keeps pure mode free of prefetch data while requiring tools for an explicit market question', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '需要先核验行情。' } }] }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    await orchestratorChat({
      settings: { aiProvider: 'openai', openaiApiKey: 'test-key', openaiModel: 'gpt-test' },
      portfolioStats: { ...stats, computedFundsWithMetrics: [] },
      chatHistory: [],
      newMessage: '分析今天大盘行情',
      marketData: '【MARKET_DATA_ON_DEMAND】',
      todos: [],
      memos: [],
      useWebSearch: false,
    });

    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    const promptText = JSON.stringify(requestBody.messages);
    expect(promptText).toContain('MARKET_DATA_ON_DEMAND');
    expect(promptText).toContain('get_market_historical_intraday');
    expect(promptText).not.toContain('严禁读取、臆测或分析任何 A股');
  });
  it.each([
    ['greeting', '浣犲ソ'],
    ['market outlook', '杩戞湡甯傚満琛屾儏鎬庝箞鐪?'],
    ['personalized holdings', '褰撳墠甯傚満瀵规垜鐨勭粍鍚堝奖鍝嶅浣?'],
  ])('does not read Archive V2 automatically for %s without an explicit tool call', async (_label, newMessage) => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'conditional answer' } }] }),
    });
    const archiveStore = { list: vi.fn(), get: vi.fn() };
    vi.stubGlobal('fetch', fetchSpy);

    await orchestratorChat({
      settings: { aiProvider: 'openai', openaiApiKey: 'test-key', openaiModel: 'gpt-test' },
      portfolioStats: { ...stats, computedFundsWithMetrics: [] },
      chatHistory: [],
      newMessage,
      marketData: 'NO_ARCHIVE_PREFETCH',
      todos: [],
      memos: [],
      useWebSearch: false,
      firestoreContext: { appId: 'fund-tracker', userId: 'owner-user', archiveStore },
    });

    expect(archiveStore.list).not.toHaveBeenCalled();
    expect(archiveStore.get).not.toHaveBeenCalled();
  });

  it('routes an ordinary market outlook through full review', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'conditional market outlook' } }] }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await orchestratorChat({
      settings: { aiProvider: 'openai', openaiApiKey: 'test-key', openaiModel: 'gpt-test' },
      portfolioStats: { ...stats, computedFundsWithMetrics: [{ fundCode: '000001', name: 'SENSITIVE_FUND_TABLE_MARKER' }] },
      chatHistory: [],
      newMessage: '近期市场行情怎么看',
      marketData: 'MARKET_DATA_ON_DEMAND',
      todos: [{ text: 'SENSITIVE_TODO_MARKER' }],
      memos: [{ target: 'GLOBAL_MARKET', coreLogic: 'SENSITIVE_MEMO_MARKER' }],
      useWebSearch: false,
    });

    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    const promptText = JSON.stringify(requestBody.messages);
    const providerToolNames = requestBody.tools.map(tool => tool.function.name);
    expect(providerToolNames).toContain('get_market_historical_intraday');
    expect(providerToolNames).toContain('get_cross_asset_data');
    expect(providerToolNames).toContain('get_batch_fund_data');
    expect(providerToolNames).toContain('store_scoring_snapshot');
    expect(providerToolNames).toContain('manage_plan_todo');
    expect(providerToolNames).toContain('update_decision_memo');
    expect(providerToolNames).toContain('upsert_market_opportunities');
    expect(promptText).not.toContain('LIGHT_MARKET_OUTLOOK');
    expect(promptText).not.toContain('MARKET_DECISION_ANALYSIS');
    expect(promptText).toContain('SENSITIVE_TODO_MARKER');
    expect(promptText).toContain('SENSITIVE_MEMO_MARKER');
    expect(result?.terminationReason).not.toBe('EVIDENCE_INCOMPLETE');
  });

  it('routes ordinary weekly market analysis with radar and search through FULL_REVIEW', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'ordinary market review' } }] }),
    });
    const runtimeDeps = {
      fetchQuantitativeSnapshot: vi.fn().mockResolvedValue({
        text: 'ORDINARY_MARKET_SNAPSHOT',
        marketText: 'ORDINARY_MARKET_SNAPSHOT',
        datasets: { market: { status: 'READY' } },
        evidence: [{ status: 'READY', data: { dataset: 'marketAvailability' } }],
      }),
      persistQuantitativeSnapshot: vi.fn().mockResolvedValue(undefined),
      fetchOvernightMarketEvidence: vi.fn().mockResolvedValue({ lines: [], evidence: [] }),
    };
    vi.stubGlobal('fetch', fetchSpy);

    const message = '评价分析一下这周的大盘行情，后续怎么看';
    expect(resolveContextMode(message)).toBe('FULL_REVIEW');

    await orchestratorChat({
      settings: { aiProvider: 'openai', openaiApiKey: 'test-key', openaiModel: 'gpt-test' },
      portfolioStats: { ...stats, computedFundsWithMetrics: [] },
      chatHistory: [],
      newMessage: message,
      marketData: 'FETCH_NOW',
      todos: [],
      memos: [],
      useWebSearch: true,
      testRuntimeDeps: runtimeDeps,
    });

    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    const providerToolNames = requestBody.tools.map(tool => tool.function.name);
    const promptText = JSON.stringify(requestBody.messages);

    expect(providerToolNames).toEqual(expect.arrayContaining([
      'store_scoring_snapshot',
      'manage_plan_todo',
      'update_decision_memo',
      'upsert_market_opportunities',
    ]));
    expect(promptText).not.toContain('MARKET_DECISION_ANALYSIS');
  });

  it('strips reasoning and internal audit metadata from provider history', () => {
    const history = downsampleHistory([
      { role: 'user', content: 'What happened?', timestamp: new Date().toISOString() },
      {
        role: 'assistant',
        content: 'Public answer text',
        reasoning: 'REASONING_MUST_NOT_REACH_PROVIDER',
        answerContract: { claims: [{ id: 'claim-1' }] },
        pendingActions: [{ toolType: 'todo' }],
        evidenceRefs: ['audit-ref'],
        auditMetadata: 'AUDIT_METADATA_MUST_NOT_REACH_PROVIDER',
        timestamp: new Date().toISOString(),
      },
    ], { maxHistoryMessages: 6 });

    expect(history).toEqual([
      { role: 'user', content: 'What happened?' },
      { role: 'assistant', content: expect.stringContaining('Public answer text') },
    ]);
    const providerHistory = JSON.stringify(history);
    expect(providerHistory).not.toContain('REASONING_MUST_NOT_REACH_PROVIDER');
    expect(providerHistory).not.toContain('AUDIT_METADATA_MUST_NOT_REACH_PROVIDER');
    expect(providerHistory).not.toContain('claim-1');
    expect(providerHistory).not.toContain('audit-ref');
  });

  it.each([
    '当前市场对我的组合影响如何',
    '近期行情下我的基金怎么办',
    '现在市场和我的持仓怎么操作',
  ])('routes personalized market questions through FULL_REVIEW: %s', (message) => {
    expect(resolveContextMode(message)).toBe('FULL_REVIEW');
  });

  it.each([
    '只读评价分析一下最近的行情，后续如何操作',
    '请分析近期市场走势，接下来怎么应对，不保存',
    '研判当前大盘，给出后续策略，不要生成待办、备忘录或卡片',
  ])('keeps full Provider capability even when the wording requests no persistence: %s', (message) => {
    expect(isMarketDecisionAnalysis(message)).toBe(false);
    expect(resolveContextMode(message)).toBe('FULL_REVIEW');
  });

  it('routes a generic recent-market question through FULL_REVIEW', () => {
    expect(resolveContextMode('近期行情怎么看')).toBe('FULL_REVIEW');
    expect(isMarketDecisionAnalysis('近期行情怎么看')).toBe(false);
  });

  it.each([
    ['问候', '你好'],
    ['普通近期行情问题', '近期行情怎么看'],
    ['后续操作问题', '后续如何操作'],
  ])('routes %s through FULL_REVIEW unless read-only intent is explicit', (_label, message) => {
    expect(resolveContextMode(message)).toBe('FULL_REVIEW');
  });

  it('never selects a reduced-capability route and keeps output policies separate', () => {
    expect(resolveContextMode('分析近期市场行情，后续如何操作')).toBe('FULL_REVIEW');
    expect(resolveContextMode('只读分析近期市场行情，后续如何操作，不保存，不生成待办、备忘录或卡片')).toBe('FULL_REVIEW');
    expect(resolveContextMode('分析近期市场行情，不生成待办或卡片')).toBe('FULL_REVIEW');
    expect(shouldSuppressMarketPersistence('只读分析近期市场行情，不保存')).toBe(true);
    expect(shouldSuppressProposalCards('分析近期市场行情，不生成待办或卡片')).toBe(true);
  });

  it('routes an ordinary market analysis question to FULL_REVIEW', () => {
    const message = '评价分析一下这周的大盘行情，后续怎么看';

    expect(isMarketDecisionAnalysis(message)).toBe(false);
    expect(resolveContextMode(message)).toBe('FULL_REVIEW');
  });

  it.each([
    '正式复核最近的行情',
    '收盘复核并保存快照',
    '根据行情生成待办并更新备忘录',
    '备忘录',
    '请把这笔交易记账',
  ])('keeps explicit formal review or write requests in FULL_REVIEW: %s', (message) => {
    expect(resolveContextMode(message)).toBe('FULL_REVIEW');
  });

  it('does not treat a negated trade phrase in a generic question as a write request', () => {
    expect(resolveContextMode('近期行情怎么看？不建议买入，应该如何应对')).toBe('FULL_REVIEW');
  });

  it('injects full personal context for decision analysis without formal snapshot persistence', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: {
        content: [
          '## 结论与当前姿态',
          '## 核心证据看板',
          '## 未来 7 / 20 个交易日情景',
          '## 对当前组合的含义与条件式行动',
          '## 反证、盲区与下一次复核触发',
        ].join('\\n\\n'),
      } }] }),
    });
    const runtimeDeps = {
      fetchQuantitativeSnapshot: vi.fn().mockResolvedValue({
        text: 'DECISION_MARKET_SNAPSHOT',
        marketText: 'DECISION_MARKET_SNAPSHOT',
        datasets: { market: { status: 'READY' } },
        evidence: [{ status: 'READY', data: { dataset: 'marketAvailability' } }],
      }),
      persistQuantitativeSnapshot: vi.fn().mockResolvedValue(undefined),
      fetchOvernightMarketEvidence: vi.fn().mockResolvedValue({ lines: [], evidence: [] }),
    };
    vi.stubGlobal('fetch', fetchSpy);

    await orchestratorChat({
      settings: { aiProvider: 'openai', openaiApiKey: 'test-key', openaiModel: 'gpt-test' },
      portfolioStats: {
        ...stats,
        computedFundsWithMetrics: [{ fundCode: '000001', name: 'DECISION_FUND_MARKER', currentValue: 10 }],
      },
      chatHistory: [],
      newMessage: '只读评价分析一下最近的行情，后续如何操作，不保存，不生成待办、备忘录或卡片',
      marketData: 'FETCH_NOW',
      todos: [{ type: 'ai_plan', condition: 'DECISION_TODO_MARKER', fundName: 'Decision fund', fundCode: '000001' }],
      memos: [{ target: 'GLOBAL_MARKET', coreLogic: 'DECISION_MEMO_MARKER' }],
      useWebSearch: true,
      testRuntimeDeps: runtimeDeps,
    });

    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    const providerToolNames = requestBody.tools.map(tool => tool.function.name);
    const promptText = JSON.stringify(requestBody.messages);

    expect(providerToolNames).toContain('get_market_historical_intraday');
    expect(providerToolNames).toContain('get_index_valuation');
    expect(providerToolNames).toContain('get_recent_scores');
    expect(providerToolNames).toContain('get_archive_market_history');
    expect(providerToolNames).toContain('get_cross_asset_data');
    expect(providerToolNames).toContain('get_bond_market_data');
    expect(providerToolNames).toContain('get_financial_news');
    expect(providerToolNames).toContain('get_batch_fund_data');
    expect(providerToolNames).toContain('update_ledger');
    expect(providerToolNames).toContain('manage_plan_todo');
    expect(providerToolNames).toContain('update_decision_memo');
    expect(providerToolNames).toContain('store_scoring_snapshot');
    expect(providerToolNames).toContain('upsert_market_opportunities');
    expect(promptText).not.toContain('MARKET_DECISION_ANALYSIS');
    expect(promptText).toContain('DECISION_F│000001');
    expect(promptText).toContain('DECISION_TODO_MARKER');
    expect(promptText).toContain('DECISION_MEMO_MARKER');
    expect(runtimeDeps.persistQuantitativeSnapshot).not.toHaveBeenCalled();
  });

  it('keeps reviewable TODO and memo proposals available when only persistence is declined', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '只读分析完成。' } }] }),
    });
    const runtimeDeps = {
      fetchQuantitativeSnapshot: vi.fn().mockResolvedValue({
        text: 'READ_ONLY_MARKET_SNAPSHOT',
        marketText: 'READ_ONLY_MARKET_SNAPSHOT',
        datasets: { market: { status: 'READY' } },
        evidence: [{ status: 'READY', data: { dataset: 'marketAvailability' } }],
      }),
      persistQuantitativeSnapshot: vi.fn().mockResolvedValue(undefined),
      fetchOvernightMarketEvidence: vi.fn().mockResolvedValue({ lines: [], evidence: [] }),
    };
    vi.stubGlobal('fetch', fetchSpy);

    await orchestratorChat({
      settings: { aiProvider: 'openai', openaiApiKey: 'test-key', openaiModel: 'gpt-test' },
      portfolioStats: { ...stats, computedFundsWithMetrics: [] },
      chatHistory: [],
      newMessage: '只读分析这周的大盘行情，不保存复核历史',
      marketData: 'FETCH_NOW',
      todos: [],
      memos: [],
      useWebSearch: true,
      testRuntimeDeps: runtimeDeps,
    });

    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    const providerToolNames = requestBody.tools.map(tool => tool.function.name);

    expect(providerToolNames).toContain('manage_plan_todo');
    expect(providerToolNames).toContain('update_decision_memo');
    expect(providerToolNames).toContain('update_ledger');
    expect(providerToolNames).toContain('store_scoring_snapshot');
    expect(providerToolNames).toContain('upsert_market_opportunities');
    expect(runtimeDeps.persistQuantitativeSnapshot).not.toHaveBeenCalled();
  });
});
