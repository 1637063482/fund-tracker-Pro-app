// 聊天工具轮次和终止原因合同测试
import { describe, expect, it, vi } from 'vitest';

vi.mock('../utils/debugLog', () => ({ debugLog: vi.fn() }));

// ---
import { runChatPipeline } from '../utils/ai/pipelines/chat-pipeline';
import { getEffectiveToolLoopLimit } from '../utils/ai/tool-budget';
import { createStructuredEvidence } from '../utils/ai/evidence/tool-result';
import { debugLog } from '../utils/debugLog';
import { buildQuantitativeEvidenceEnvelopes } from '../utils/ai/market-snapshot';
import { createMainFundFlowDataset } from '../utils/ai/main-fund-flow';

const toolResponse = id => ({ kind: 'tool', id });
const finalResponse = text => ({ kind: 'final', text });

const completeMarketDecision = `## 结论与当前姿态
当前姿态：等待触发，暂不扩大风险。

## 核心证据看板
| 维度 | 数据 | 解读 | 证据状态 |
| --- | --- | --- | --- |
| 趋势 | 震荡 | 暂不追高 | READY |

## 未来 7 / 20 个交易日情景
| 情景 | 触发条件 | 应对 | 失效条件 | 置信度 |
| --- | --- | --- | --- | --- |
| 基准 | 区间延续 | 继续观察 | 趋势突破 | 中 |

## 对当前组合的含义与条件式行动
若回撤后重新确认，再考虑分批；否则维持当前组合。

## 反证、盲区与下一次复核触发
反证是放量破位；盲区是宏观数据缺口；下次复核在下一交易日收盘。`;

const createAdapter = responses => ({
  provider: 'test',
  buildRequest: () => ({ body: { messages: [] } }),
  executeOnce: vi.fn(async () => responses.shift()),
  hasToolCalls: data => data?.kind === 'tool',
  extractToolCalls: data => data?.kind === 'tool'
    ? [{ id: data.id, name: 'get_macro_data', args: {} }]
    : [],
  parseText: data => data?.text || '',
  parseReasoning: data => data?.reasoning || '',
  applyToolResults: (body, channel, data) => {
    body.messages.push({ role: 'tool', content: channel.get(data.id) });
  },
});

const createCtx = maxToolLoops => ({
  settings: { maxToolLoops },
  portfolioStats: {},
  systemPrompt: '',
  stateWrapper: '',
  history: [],
  toolRegistry: {
    getDefinitions: () => [],
    executeAll: async (calls, _ctx, channel) => {
      calls.forEach(call => channel.record(call.id, `result:${call.id}`, [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY', source: 'test source', provenance: 'TEST',
          fetchedAt: '2026-08-13T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
          data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
        })],
      }));
    },
  },
});

const runTodoDependencyScenario = async action => {
  const adapter = createAdapter([
    toolResponse('missing-evidence'),
    toolResponse('write-todo'),
    finalResponse('已保留安全的条件式分析。'),
  ]);
  adapter.extractToolCalls = data => data?.kind === 'tool'
    ? [{
      id: data.id,
      name: data.id === 'write-todo' ? 'manage_plan_todo' : 'get_financial_news',
      args: {},
    }]
    : [];
  const ctx = createCtx(3);
  ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
    const call = calls[0];
    const isWrite = call.id === 'write-todo';
    channel.record(call.id, isWrite ? 'todo accepted' : 'evidence unavailable', isWrite ? [action] : [], call.function.name, {
      evidence: [createStructuredEvidence({
        status: isWrite ? 'READY' : 'MISSING',
        source: isWrite ? 'action acknowledgement' : 'fixture source',
        provenance: 'TEST', fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW',
        reason: isWrite ? null : 'SOURCE_UNAVAILABLE',
        data: isWrite ? { accepted: true } : null, evidenceType: 'TEXT',
        qualityFlags: isWrite ? ['PENDING_USER_CONFIRMATION'] : ['SOURCE_UNAVAILABLE'],
      })],
    });
  };
  return runChatPipeline(adapter, ctx);
};

describe('chat pipeline termination', () => {
  it.each([[2, 2], [4, 4], [6, 6], [12, 6]])(
    'maps configured %s to an effective %s-round limit',
    (configured, expected) => expect(getEffectiveToolLoopLimit(configured)).toBe(expected),
  );

  it('returns NORMAL_COMPLETION after a final text response', async () => {
    const adapter = createAdapter([toolResponse('call-1'), finalResponse('done')]);
    const statuses = [];

    const result = await runChatPipeline(adapter, createCtx(2), status => statuses.push(status));

    expect(result).toMatchObject({ terminationReason: 'NORMAL_COMPLETION', text: 'done', roundNum: 1 });
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'NORMAL_COMPLETION' });
  });

  it('does not turn a confirmed-flat main-flow observation into a pipeline evidence gap', async () => {
    const adapter = createAdapter([toolResponse('flat-call'), finalResponse('done')]);
    const ctx = createCtx(2);
    const dataset = createMainFundFlowDataset({ data: {
      f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0, f86: 1787900400,
    } }, 'proxy-a', '2026-08-28T07:00:01.000Z');
    const [evidence] = buildQuantitativeEvidenceEnvelopes({
      requestCompletedAt: '2026-08-28T07:00:01.000Z',
      datasets: {
        mainFundFlow: { ...dataset, staleAfter: '2026-08-28T07:15:00.000Z' },
      },
    });
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'flat observation', [], calls[0].function.name, {
        completedAt: '2026-08-28T07:00:01.000Z', evidence: [evidence],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result).toMatchObject({ terminationReason: 'NORMAL_COMPLETION', text: 'done' });
    expect(result.evidenceIssues).toEqual([]);
  });

  it('requests one score snapshot completion for substantive full review text', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      finalResponse('market conclusion'),
      toolResponse('snapshot-call'),
      finalResponse('snapshot saved'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'snapshot-call' ? 'store_scoring_snapshot' : 'get_market_historical_intraday',
        args: data.id === 'snapshot-call' ? { evidenceRefs: ['market-call'] } : {},
      }]
      : [];
    adapter.appendCompletionRequest = vi.fn((body, previousData, instruction) => {
      body.messages.push({ role: 'assistant', content: previousData.text });
      body.messages.push({ role: 'user', content: instruction });
    });
    const ctx = {
      ...createCtx(4),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isSnapshot = call.function.name === 'store_scoring_snapshot';
      channel.record(
        call.id,
        isSnapshot ? 'snapshot acknowledged' : 'market evidence',
        isSnapshot ? [{
          toolType: 'score_record',
          reviewType: 'CLOSE_OFFICIAL',
          evidenceRefs: ['market-call'],
        }] : [],
        call.function.name,
        {
          evidence: [createStructuredEvidence({
            status: 'READY',
            source: isSnapshot ? 'snapshot acknowledgement' : 'fixture market',
            provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z',
            rawOrDerived: 'RAW',
            reason: null,
            data: { value: 1 },
            evidenceType: 'TEXT',
            qualityFlags: [],
          })],
        },
      );
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.appendCompletionRequest).toHaveBeenCalledOnce();
    expect(adapter.appendCompletionRequest.mock.calls[0][2]).toContain('store_scoring_snapshot');
    expect(adapter.executeOnce).toHaveBeenCalledTimes(4);
    expect(result.text).toContain('market conclusion');
    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'score_record',
        evidenceStatus: 'READY',
        evidenceRefs: ['market-call'],
      }),
    ]);
  });

  it('runs only the snapshot tool when snapshot completion requests a todo within remaining budget', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      finalResponse('market conclusion'),
      toolResponse('snapshot-call'),
      finalResponse('snapshot saved'),
    ]);
    adapter.extractToolCalls = data => {
      if (data?.id === 'market-call') {
        return [{ id: 'market-call', name: 'get_market_historical_intraday', args: {} }];
      }
      if (data?.id === 'snapshot-call') {
        return [
          { id: 'snapshot-call', name: 'store_scoring_snapshot', args: { evidenceRefs: ['market-call'] } },
          { id: 'todo-call', name: 'manage_plan_todo', args: { title: 'must not execute' } },
        ];
      }
      return [];
    };
    adapter.appendCompletionRequest = vi.fn((body, previousData, instruction) => {
      body.messages.push({ role: 'assistant', content: previousData.text });
      body.messages.push({ role: 'user', content: instruction });
    });
    const executedToolNames = [];
    const blockedRecords = [];
    const originalApplyToolResults = adapter.applyToolResults;
    adapter.applyToolResults = (body, channel, data) => {
      const blockedRecord = channel.getRecord('todo-call');
      if (blockedRecord) blockedRecords.push(blockedRecord);
      originalApplyToolResults(body, channel, data);
    };
    const ctx = {
      ...createCtx(4),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = vi.fn(async (calls, _ctx, channel) => {
      executedToolNames.push(...calls.map(call => call.function.name));
      calls.forEach(call => {
        const isSnapshot = call.function.name === 'store_scoring_snapshot';
        const isTodo = call.function.name === 'manage_plan_todo';
        channel.record(
          call.id,
          isSnapshot ? 'snapshot acknowledged' : (isTodo ? 'todo accepted' : 'market evidence'),
          isSnapshot
            ? [{ toolType: 'score_record', evidenceRefs: ['market-call'] }]
            : isTodo
              ? [{ toolType: 'todo', evidenceMode: 'READY_BACKED', evidenceRefs: ['market-call'] }]
              : [],
          call.function.name,
          {
            evidence: [createStructuredEvidence({
              status: 'READY',
              source: isSnapshot
                ? 'snapshot acknowledgement'
                : (isTodo ? 'todo acknowledgement' : 'fixture market'),
              provenance: 'TEST',
              fetchedAt: '2026-08-29T07:00:00.000Z',
              rawOrDerived: 'RAW',
              reason: null,
              data: { value: 1 },
              evidenceType: 'TEXT',
              qualityFlags: [],
            })],
          },
        );
      });
    });

    const result = await runChatPipeline(adapter, ctx);

    expect(executedToolNames).toEqual([
      'get_market_historical_intraday',
      'store_scoring_snapshot',
    ]);
    expect(blockedRecords).toEqual([
      expect.objectContaining({
        status: 'DISABLED',
        safeError: 'MARKET_REVIEW_SNAPSHOT_ONLY',
      }),
    ]);
    expect(result.pendingActions).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ toolType: 'todo' }),
    ]));
  });

  it('retains original analysis reasoning when snapshot completion has separate reasoning', async () => {
    const adapter = createAdapter([
      { kind: 'tool', id: 'market-call', text: 'market working text', reasoning: 'original tool reasoning' },
      { kind: 'final', text: 'original market analysis', reasoning: 'original final reasoning' },
      { kind: 'tool', id: 'snapshot-call', reasoning: 'snapshot tool reasoning' },
      { kind: 'final', text: 'snapshot acknowledged', reasoning: 'snapshot final reasoning' },
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'snapshot-call' ? 'store_scoring_snapshot' : 'get_market_historical_intraday',
        args: data.id === 'snapshot-call' ? { evidenceRefs: ['market-call'] } : {},
      }]
      : [];
    adapter.appendCompletionRequest = vi.fn((body, previousData, instruction) => {
      body.messages.push({ role: 'assistant', content: previousData.text });
      body.messages.push({ role: 'user', content: instruction });
    });
    const ctx = {
      ...createCtx(4),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isSnapshot = call.function.name === 'store_scoring_snapshot';
      channel.record(
        call.id,
        isSnapshot ? 'snapshot acknowledged' : 'market evidence',
        isSnapshot ? [{ toolType: 'score_record', evidenceRefs: ['market-call'] }] : [],
        call.function.name,
        {
          evidence: [createStructuredEvidence({
            status: 'READY', source: 'fixture', provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
            data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
          })],
        },
      );
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.text).toContain('original market analysis');
    expect(result.reasoning).toContain('original tool reasoning');
    expect(result.reasoning).toContain('original final reasoning');
    expect(result.reasoning).toContain('snapshot final reasoning');
  });

  it('allows controlled snapshot completion when an existing score action references unknown evidence', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      toolResponse('invalid-snapshot'),
      finalResponse('market conclusion'),
      finalResponse('completion acknowledged'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'invalid-snapshot' ? 'store_scoring_snapshot' : 'get_market_historical_intraday',
        args: data.id === 'invalid-snapshot' ? { evidenceRefs: ['unknown-call'] } : {},
      }]
      : [];
    adapter.appendCompletionRequest = vi.fn((body, previousData, instruction) => {
      body.messages.push({ role: 'assistant', content: previousData.text });
      body.messages.push({ role: 'user', content: instruction });
    });
    const ctx = {
      ...createCtx(4),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isSnapshot = call.function.name === 'store_scoring_snapshot';
      channel.record(
        call.id,
        isSnapshot ? 'invalid snapshot dropped' : 'market evidence',
        isSnapshot ? [{ toolType: 'score_record', evidenceRefs: ['unknown-call'] }] : [],
        call.function.name,
        {
          evidence: [createStructuredEvidence({
            status: 'READY', source: 'fixture', provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
            data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
          })],
        },
      );
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.appendCompletionRequest).toHaveBeenCalledOnce();
    expect(adapter.appendCompletionRequest.mock.calls[0][2]).toContain('store_scoring_snapshot');
    expect(result.pendingActions).toEqual([]);
  });

  it('uses one extra dedicated snapshot tool round after normal rounds reach maxLoops', async () => {
    const originalFinal = finalResponse('original market analysis');
    const adapter = createAdapter([
      { kind: 'tool', id: 'market-call', text: 'market analysis', reasoning: 'market reasoning' },
      originalFinal,
      toolResponse('snapshot-call'),
      finalResponse('snapshot acknowledged'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'snapshot-call' ? 'store_scoring_snapshot' : 'get_market_historical_intraday',
        args: data.id === 'snapshot-call' ? { evidenceRefs: ['market-call'] } : {},
      }]
      : [];
    adapter.appendCompletionRequest = vi.fn((body, previousData, instruction) => {
      body.messages.push({ role: 'assistant', content: previousData.text });
      body.messages.push({ role: 'user', content: instruction });
    });
    const executedTools = [];
    const ctx = {
      ...createCtx(1),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      executedTools.push(call.function.name);
      const isSnapshot = call.function.name === 'store_scoring_snapshot';
      channel.record(
        call.id,
        isSnapshot ? 'snapshot acknowledged' : 'market evidence',
        isSnapshot ? [{ toolType: 'score_record', evidenceRefs: ['market-call'] }] : [],
        call.function.name,
        {
          evidence: [createStructuredEvidence({
            status: 'READY', source: 'fixture', provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
            data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
          })],
        },
      );
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.appendCompletionRequest).toHaveBeenCalledOnce();
    expect(adapter.appendCompletionRequest.mock.calls[0][1]).toBe(originalFinal);
    expect(executedTools).toEqual(['get_market_historical_intraday', 'store_scoring_snapshot']);
    expect(adapter.executeOnce).toHaveBeenCalledTimes(4);
    expect(result.pendingActions).toEqual([
      expect.objectContaining({ toolType: 'score_record', evidenceStatus: 'READY' }),
    ]);
  });

  it('does not repeat snapshot completion when a usable score record already exists', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      finalResponse('original market analysis'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    adapter.appendCompletionRequest = vi.fn();
    const ctx = {
      ...createCtx(1),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'market evidence', [{
        toolType: 'score_record',
        reviewType: 'CLOSE_OFFICIAL',
        evidenceRefs: ['market-call'],
      }], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY', source: 'fixture market', provenance: 'TEST',
          fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
          data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledTimes(2);
    expect(adapter.appendCompletionRequest).not.toHaveBeenCalled();
    expect(result.text).toContain('original market analysis');
    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'score_record',
        evidenceStatus: 'READY',
        evidenceRefs: ['market-call'],
      }),
    ]);
  });

  it.each([
    ['non-market full review', { requestMode: 'FULL_REVIEW', requiresMarketReviewSnapshot: false }, 'market conclusion'],
    ['market decision analysis', { requestMode: 'MARKET_DECISION_ANALYSIS', requiresMarketReviewSnapshot: true }, completeMarketDecision],
  ])('does not request snapshot completion for %s', async (_label, mode, finalText) => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      finalResponse(finalText),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    adapter.appendCompletionRequest = vi.fn();
    const ctx = { ...createCtx(2), ...mode };

    await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledTimes(2);
    expect(adapter.appendCompletionRequest).not.toHaveBeenCalled();
  });

  it('requests one controlled completion when a market decision final is structurally shallow', async () => {
    const shallow = '近期市场维持震荡，建议继续观察。';
    const adapter = createAdapter([
      toolResponse('market-call'),
      finalResponse(shallow),
      finalResponse(completeMarketDecision),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    adapter.appendCompletionRequest = vi.fn((body, previousData, instruction) => {
      body.messages.push({ role: 'assistant', content: previousData.text });
      body.messages.push({ role: 'user', content: instruction });
    });
    const ctx = { ...createCtx(2), requestMode: 'MARKET_DECISION_ANALYSIS' };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledTimes(3);
    expect(adapter.appendCompletionRequest).toHaveBeenCalledOnce();
    expect(adapter.appendCompletionRequest.mock.calls[0][2]).toContain('核心证据看板');
    expect(result.text).toBe(completeMarketDecision);
    expect(result.text).not.toContain(shallow);
    expect(result.roundNum).toBe(1);
    expect(result.pendingActions).toEqual([]);
  });

  it('does not request completion for a complete market decision final', async () => {
    const adapter = createAdapter([finalResponse(completeMarketDecision)]);
    adapter.appendCompletionRequest = vi.fn();
    const ctx = { ...createCtx(2), requestMode: 'MARKET_DECISION_ANALYSIS' };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledOnce();
    expect(adapter.appendCompletionRequest).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      terminationReason: 'NORMAL_COMPLETION',
      text: completeMarketDecision,
      roundNum: 0,
      pendingActions: [],
    });
  });

  it('marks a market decision incomplete after one unsuccessful completion without retrying', async () => {
    const adapter = createAdapter([
      finalResponse('只有结论。'),
      finalResponse('仍然只有结论。'),
    ]);
    const ctx = { ...createCtx(2), requestMode: 'MARKET_DECISION_ANALYSIS' };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledTimes(2);
    expect(result.terminationReason).toBe('MARKET_DECISION_INCOMPLETE');
    expect(result.text).toContain('仍然只有结论。');
    expect(result.text).toContain('MARKET_DECISION_INCOMPLETE');
    expect(result.text).not.toContain('claims');
    expect(result.pendingActions).toEqual([]);
  });

  it('continues the existing read-only tool loop when the controlled completion calls a tool', async () => {
    const adapter = createAdapter([
      finalResponse('只有结论。'),
      toolResponse('completion-market-call'),
      finalResponse(completeMarketDecision),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    adapter.appendCompletionRequest = vi.fn((body, previousData, instruction) => {
      body.messages.push({ role: 'assistant', content: previousData.text });
      body.messages.push({ role: 'user', content: instruction });
    });
    const ctx = { ...createCtx(2), requestMode: 'MARKET_DECISION_ANALYSIS' };

    const result = await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledTimes(3);
    expect(adapter.appendCompletionRequest).toHaveBeenCalledOnce();
    expect(result.roundNum).toBe(1);
    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toBe(completeMarketDecision);
  });

  it('aggregates equivalent non-ready evidence and retains distinct reasons', async () => {
    const adapter = createAdapter([toolResponse('valuation-call'), finalResponse('正文继续显示')]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_index_valuation', args: {} }]
      : [];
    const entityRefs = ['000001', '399001', '399006', '000300'];
    const entityNames = ['上证指数', '深证成指', '创业板指', '沪深300'];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'valuation unavailable', [], calls[0].function.name, {
        evidence: [
          ...entityRefs.map((fundCode, index) => createStructuredEvidence({
            status: 'DEGRADED',
            source: 'valuation source',
            provenance: 'TEST',
            observedAt: '2026-08-25T07:00:00.000Z',
            fetchedAt: '2026-08-25T07:00:00.000Z',
            rawOrDerived: 'RAW',
            reason: 'MISSING_VALUATION_OBSERVED_AT',
            data: { fundCode, name: entityNames[index] },
            evidenceType: 'TEXT',
            qualityFlags: ['MISSING_VALUATION_OBSERVED_AT'],
          })),
          createStructuredEvidence({
            status: 'DEGRADED',
            source: 'valuation source',
            provenance: 'TEST',
            observedAt: '2026-08-25T07:00:00.000Z',
            fetchedAt: '2026-08-25T07:00:00.000Z',
            rawOrDerived: 'RAW',
            reason: 'PARTIAL_INDICATOR_WINDOWS',
            data: { fundCode: '000001' },
            evidenceType: 'TEXT',
            qualityFlags: ['PARTIAL_INDICATOR_WINDOWS'],
          }),
        ],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.text).toContain('正文继续显示');
    expect(result.evidenceIssues).toHaveLength(2);
    expect(result.evidenceIssues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        callId: 'valuation-call',
        reason: 'MISSING_VALUATION_OBSERVED_AT',
        entityRefs: expect.arrayContaining(entityRefs),
      }),
      expect.objectContaining({ reason: 'PARTIAL_INDICATOR_WINDOWS' }),
    ]));
    expect(result.text).toContain('影响 4 个实体');
    expect(result.text).toContain(entityNames.map((name, index) => `${name} (${entityRefs[index]})`).join('、'));
    expect(result.text).toContain('估值缺少观测时间');
    expect(result.text).not.toContain('MISSING_VALUATION_OBSERVED_AT');
  });

  it('merges equivalent evidence gaps across tool calls while retaining audit traces', async () => {
    const adapter = createAdapter([
      toolResponse('ohlcv-call-1'),
      toolResponse('ohlcv-call-2'),
      finalResponse('正文继续显示'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: 'get_market_historical_intraday',
        args: { code: data.id === 'ohlcv-call-1' ? '000001' : '399001' },
      }]
      : [];
    const fixtures = [
      {
        entity: { code: '000001', name: '上证指数' },
        observedAt: '2026-08-25T07:00:00.000Z',
        fetchedAt: '2026-08-25T07:00:01.000Z',
      },
      {
        entity: { code: '399001', name: '深证成指' },
        observedAt: '2026-08-25T07:00:02.000Z',
        fetchedAt: '2026-08-25T07:00:03.000Z',
      },
    ];
    const ctx = createCtx(3);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const fixture = fixtures.shift();
      channel.record(calls[0].id, '日线价量分布不可用', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'DISABLED',
          source: 'POC/VA unavailable',
          provenance: 'TEST',
          observedAt: fixture.observedAt,
          fetchedAt: fixture.fetchedAt,
          rawOrDerived: 'RAW',
          reason: 'DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE',
          data: fixture.entity,
          evidenceType: 'TEXT',
          qualityFlags: ['DISABLED'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.evidenceIssues).toHaveLength(1);
    expect(result.evidenceIssues[0]).toMatchObject({
      toolName: 'get_market_historical_intraday',
      status: 'DISABLED',
      reason: 'DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE',
      source: 'POC/VA unavailable',
      entityRefs: expect.arrayContaining(['000001', '399001']),
      callIds: expect.arrayContaining(['ohlcv-call-1', 'ohlcv-call-2']),
      observedAts: expect.arrayContaining([
        '2026-08-25T07:00:00.000Z',
        '2026-08-25T07:00:02.000Z',
      ]),
      fetchedAts: expect.arrayContaining([
        '2026-08-25T07:00:01.000Z',
        '2026-08-25T07:00:03.000Z',
      ]),
      timestamps: expect.arrayContaining([
        '2026-08-25T07:00:00.000Z',
        '2026-08-25T07:00:01.000Z',
        '2026-08-25T07:00:02.000Z',
        '2026-08-25T07:00:03.000Z',
      ]),
    });
    expect(result.text).not.toContain('日线 OHLCV 无法还原价量分布');
    expect(result.text).not.toContain('数据边界');
    expect(result.text).not.toContain('DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE');
    expect(result.text).not.toContain('call=ohlcv-call-1');
    expect(result.text).not.toContain('2026-08-25T07:00:00.000Z');
  });

  it('keeps expected evidence boundaries out of the user gap summary while retaining every audit reason', async () => {
    const adapter = createAdapter([
      toolResponse('evidence-boundaries'),
      finalResponse('正文保留，证据状态单独审计'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    const reasons = [
      ['DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE', 'POC/VA unavailable', '000001', 'DISABLED'],
      ['NEWS_CONTEXT_ONLY', 'news source 1', 'news-1', 'DEGRADED'],
      ['NEWS_CONTEXT_ONLY', 'news source 2', 'news-2', 'DEGRADED'],
      ['NEWS_CONTEXT_ONLY', 'news source 3', 'news-3', 'DEGRADED'],
      ['PARTIAL_INDICATOR_WINDOWS', 'indicator source', '000001', 'DEGRADED'],
      ['MISSING_VALUATION_OBSERVED_AT', 'valuation source', '000001', 'DEGRADED'],
      ['MISSING_PREVIOUS_CLOSE', 'cross-asset source', 'USD/CNY', 'DEGRADED'],
      ['QUOTE_STALE', 'cross-asset source', 'WTI', 'STALE'],
      ['MISSING_SOURCE_OBSERVED_AT', 'macro source', 'CPI', 'DEGRADED'],
    ];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'partial evidence', [], calls[0].function.name, {
        evidence: reasons.map(([reason, source, code, status]) => createStructuredEvidence({
          status,
          source,
          provenance: 'TEST',
          fetchedAt: '2026-08-26T07:00:00.000Z',
          observedAt: '2026-08-26T06:59:00.000Z',
          rawOrDerived: 'RAW',
          reason,
          data: { code },
          evidenceType: 'TEXT',
          qualityFlags: [reason],
        })),
      });
    };

    vi.clearAllMocks();
    const result = await runChatPipeline(adapter, ctx);
    const evidenceLog = debugLog.mock.calls
      .map(([message]) => String(message))
      .find(message => message.includes('[Evidence][R1]'));
    const evidenceSummary = JSON.parse(evidenceLog.slice(evidenceLog.indexOf('{')));

    expect(result.evidenceIssues).toHaveLength(reasons.length);
    expect(result.evidenceIssues.map(issue => issue.reason)).toEqual(expect.arrayContaining(
      reasons.map(([reason]) => reason),
    ));
    expect(result.text).toContain('正文保留，证据状态单独审计');
    expect(result.text).toContain('数据边界');
    expect(result.text).toContain('指标计算窗口不完整');
    expect(result.text).toContain('估值缺少观测时间');
    expect(result.text).toContain('缺少前收盘价');
    expect(result.text).toContain('行情已过期');
    expect(result.text).toContain('数据源缺少观测时间');
    expect(result.text).not.toContain('日线 OHLCV 无法还原价量分布');
    expect(result.text).not.toContain('新闻仅作背景参考');
    expect(result.text).not.toContain('DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE');
    expect(result.text).not.toContain('NEWS_CONTEXT_ONLY');
    expect(evidenceSummary).toMatchObject({
      semanticIssueCount: reasons.length,
      expectedBoundaryCount: 4,
      actionableIssueCount: 5,
      expectedBoundaryReasons: {
        DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE: 1,
        NEWS_CONTEXT_ONLY: 3,
      },
      issueSummaries: expect.arrayContaining([
        expect.objectContaining({ reason: 'PARTIAL_INDICATOR_WINDOWS' }),
        expect.objectContaining({ reason: 'MISSING_VALUATION_OBSERVED_AT' }),
        expect.objectContaining({ reason: 'MISSING_PREVIOUS_CLOSE' }),
        expect.objectContaining({ reason: 'QUOTE_STALE' }),
        expect.objectContaining({ reason: 'MISSING_SOURCE_OBSERVED_AT' }),
      ]),
    });
    expect(evidenceSummary.issueSummaries).toHaveLength(5);
    expect(evidenceSummary.issueSummaries).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: 'DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE' }),
      expect.objectContaining({ reason: 'NEWS_CONTEXT_ONLY' }),
    ]));
  });

  it('logs a compact aggregate for equivalent evidence gaps in one round', async () => {
    vi.clearAllMocks();
    const adapter = createAdapter([toolResponse('evidence-round'), finalResponse('done')]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [
        { id: 'call-00-a', name: 'get_market_historical_intraday', args: { code: '000001' } },
        { id: 'call-00-b', name: 'get_market_historical_intraday', args: { code: '399001' } },
      ]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      calls.forEach((call, index) => {
        channel.record(call.id, 'daily OHLCV unavailable', [], call.function.name, {
          completedAt: `2026-08-26T07:00:0${index}.000Z`,
          evidence: [createStructuredEvidence({
            status: 'DEGRADED',
            source: 'same valuation source',
            provenance: 'TEST',
            observedAt: `2026-08-26T07:00:1${index}.000Z`,
            fetchedAt: `2026-08-26T07:00:2${index}.000Z`,
            rawOrDerived: 'RAW',
            reason: 'SHARED_DATA_BOUNDARY',
            data: { code: index === 0 ? '000001' : '399001', name: index === 0 ? 'SSE' : 'SZSE' },
            evidenceType: 'TEXT',
            qualityFlags: ['SHARED_DATA_BOUNDARY'],
          })],
        });
      });
    };

    const result = await runChatPipeline(adapter, ctx);
    const evidenceLog = debugLog.mock.calls
      .map(([message]) => String(message))
      .find(message => message.includes('[Evidence][R1]'));
    const evidenceSummary = JSON.parse(evidenceLog.slice(evidenceLog.indexOf('{')));

    expect(evidenceSummary).toMatchObject({
      semanticIssueCount: 1,
      errorCount: 0,
      dataBoundaryCount: 1,
      issueSummaries: [{
        status: 'DEGRADED',
        reason: 'SHARED_DATA_BOUNDARY',
        source: 'same valuation source',
        callCount: 2,
        entityCount: 2,
      }],
    });
    expect(evidenceLog).not.toContain('call-00-a');
    expect(evidenceLog).not.toContain('call-00-b');
    expect(evidenceLog).not.toContain('2026-08-26T07:00:00.000Z');
    expect(evidenceLog).not.toContain('000001');
    expect(evidenceLog).not.toContain('"data"');
    expect(result.evidenceIssues[0]).toMatchObject({
      callIds: ['call-00-a', 'call-00-b'],
      entityRefs: ['000001', '399001'],
      timestamps: expect.arrayContaining([
        '2026-08-26T07:00:10.000Z',
        '2026-08-26T07:00:11.000Z',
      ]),
    });
  });

  it('emits metadata-only telemetry at the tool-result boundary without passing args or output text', async () => {
    const adapter = createAdapter([toolResponse('call-telemetry'), finalResponse('done')]);
    const telemetryWriter = vi.fn().mockResolvedValue({ persisted: true });
    const ctx = {
      ...createCtx(2),
      firestoreContext: { db: {}, appId: 'test-app', userId: 'owner-1' },
      telemetryWriter,
    };

    await runChatPipeline(adapter, ctx);

    expect(telemetryWriter).toHaveBeenCalledOnce();
    const payload = telemetryWriter.mock.calls[0][0];
    expect(payload).toMatchObject({
      firestoreContext: ctx.firestoreContext,
      event: expect.objectContaining({
        route: 'full_review',
        toolName: 'get_macro_data',
        domain: 'optional',
        finalStatus: 'READY',
      }),
    });
    expect(payload.event).not.toHaveProperty('argsSummary');
    expect(payload.event).not.toHaveProperty('output');
    expect(JSON.stringify(payload.event)).not.toContain('result:call-telemetry');
  });

  it('emits metadata-only cancellation telemetry when a cancelled tool has no channel record', async () => {
    const controller = new AbortController();
    const adapter = createAdapter([toolResponse('call-cancel')]);
    const telemetryWriter = vi.fn().mockResolvedValue({ persisted: true });
    const ctx = {
      ...createCtx(2),
      signal: controller.signal,
      firestoreContext: { db: {}, appId: 'test-app', userId: 'owner-1' },
      telemetryWriter,
    };
    ctx.toolRegistry.executeAll = async () => {
      controller.abort(new DOMException('cancelled', 'AbortError'));
      throw new DOMException('cancelled', 'AbortError');
    };

    await expect(runChatPipeline(adapter, ctx)).rejects.toMatchObject({ name: 'AbortError' });

    expect(telemetryWriter).toHaveBeenCalledOnce();
    const payload = telemetryWriter.mock.calls[0][0];
    expect(payload).toMatchObject({
      firestoreContext: ctx.firestoreContext,
      signal: null,
      event: expect.objectContaining({
        toolName: 'get_macro_data',
        finalStatus: 'CANCELLED',
        reasonCode: 'USER_CANCELLED',
        cancelled: true,
      }),
    });
    expect(payload.event).not.toHaveProperty('output');
    expect(payload.event).not.toHaveProperty('pendingActions');
  });

  it('marks MAX_TOOL_ROUNDS in returned text, UI status, and serialized request context', async () => {
    const adapter = createAdapter([toolResponse('call-1'), toolResponse('call-2')]);
    const statuses = [];

    const result = await runChatPipeline(adapter, createCtx(2), status => statuses.push(status));

    expect(result.terminationReason).toBe('MAX_TOOL_ROUNDS');
    expect(result.text).toContain('MAX_TOOL_ROUNDS');
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'MAX_TOOL_ROUNDS' });
    expect(result.request.body.messages.at(-1).content).toContain('MAX_TOOL_ROUNDS');
    expect(adapter.executeOnce).toHaveBeenCalledTimes(2);
  });

  it('does not duplicate text from the tool-call response that reaches the round limit', async () => {
    const response = { kind: 'tool', id: 'call-1', text: 'partial-once' };
    const adapter = createAdapter([response]);

    const result = await runChatPipeline(adapter, createCtx(1));

    expect(result.terminationReason).toBe('MAX_TOOL_ROUNDS');
    expect(result.text.match(/partial-once/g)).toHaveLength(1);
  });

  it('distinguishes an empty provider completion', async () => {
    const adapter = createAdapter([finalResponse('')]);

    const result = await runChatPipeline(adapter, createCtx(2));

    expect(result).toMatchObject({ terminationReason: 'EMPTY_RESPONSE' });
    expect(result.text).toContain('EMPTY_RESPONSE');
  });

  it('distinguishes a tool execution error from normal completion', async () => {
    const adapter = createAdapter([toolResponse('call-1'), finalResponse('partial')]);
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'tool failed', [], calls[0].function.name, { status: 'ERROR' });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result).toMatchObject({ terminationReason: 'NORMAL_COMPLETION' });
    expect(result.text).toContain('partial');
    expect(result.text).toContain('TOOL_RESULT_ERROR');
  });

  it('keeps conditional analysis when a required tool errors without an unsafe conclusion', async () => {
    const adapter = createAdapter([toolResponse('call-1'), finalResponse('conditional market analysis')]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'tool failed', [], calls[0].function.name, { status: 'ERROR' });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain('conditional market analysis');
    expect(result.text).toContain('TOOL_RESULT_ERROR');
  });

  it.each(['MISSING', 'STALE', 'DEGRADED', 'DISABLED'])(
    'marks a %s evidence result as incomplete instead of normal completion',
    async (status) => {
      const adapter = createAdapter([toolResponse('call-1'), finalResponse('conditional answer')]);
      const ctx = createCtx(2);
      ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
        channel.record(calls[0].id, `tool ${status}`, [{ toolType: 'ledger' }], calls[0].function.name, {
          evidence: [createStructuredEvidence({
            status,
            source: 'test source',
            provenance: 'TEST',
            fetchedAt: '2026-08-13T07:00:00.000Z',
            rawOrDerived: 'RAW',
            reason: `${status}_TEST_DATA`,
            data: null,
            evidenceType: 'TEXT',
            qualityFlags: [`${status}_TEST_DATA`],
          })],
        });
      };

      const result = await runChatPipeline(adapter, ctx);

      expect(result.terminationReason).toBe('NORMAL_COMPLETION');
      expect(result.text).toContain('conditional answer');
      expect(result.pendingActions).toEqual([]);
    },
  );

  it('preserves safe conditional analysis and reports the exact incomplete evidence', async () => {
    const adapter = createAdapter([
      toolResponse('call-1'),
      {
        kind: 'final',
        text: '近期行情仍可作条件式观察，但缺少宏观数据，暂不形成交易结论。',
        reasoning: '先区分已确认行情与尚未取得的宏观证据。',
      },
    ]);
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'CPI unavailable', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING', source: 'fixture macro source', provenance: 'TEST',
          fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: 'MISSING_CPI', data: null, evidenceType: 'TEXT',
          qualityFlags: ['MISSING_CPI'],
        })],
      });
    };
    const statuses = [];

    const result = await runChatPipeline(adapter, ctx, status => statuses.push(status));

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain('近期行情仍可作条件式观察');
    expect(result.text).toContain('数据边界');
    expect(result.text).toContain('MISSING_CPI');
    expect(result.reasoning).toContain('先区分已确认行情');
    expect(statuses.at(-1)).toMatchObject({
      type: 'termination',
      reason: 'NORMAL_COMPLETION',
      evidenceIssues: [expect.objectContaining({
        toolName: 'get_macro_data',
        status: 'MISSING',
        reason: 'MISSING_CPI',
        source: 'fixture macro source',
      })],
    });
  });

  it('does not let one missing fund profile block a precise suggestion for another fund', async () => {
    const providerText = '近期市场维持震荡。\n019354 建议减仓 6150 元。';
    const adapter = createAdapter([toolResponse('call-1'), finalResponse(providerText)]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_batch_fund_data', args: { fundCodes: ['019354', '007362'] } }]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'partial batch result', [], calls[0].function.name, {
        evidence: [
          createStructuredEvidence({
            status: 'READY', source: 'fixture fund source', provenance: 'TEST',
            fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
            data: { fundCode: '019354', unitNav: 1.7 }, evidenceType: 'NUMERIC',
            unit: 'NAV_CNY_PER_SHARE', grain: 'fund_daily_snapshot',
            requiredFor: ['PRECISION_TRADE'], qualityFlags: [],
          }),
          createStructuredEvidence({
            status: 'MISSING', source: 'fixture fund source', provenance: 'TEST',
            fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW', reason: 'SOURCE_NO_COVERAGE',
            data: { fundCode: '007362' }, evidenceType: 'NUMERIC',
            unit: 'NAV_CNY_PER_SHARE', grain: 'fund_daily_snapshot',
            requiredFor: ['PRECISION_TRADE'], qualityFlags: ['SOURCE_NO_COVERAGE'],
          }),
        ],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain('019354 建议减仓 6150 元');
    expect(result.text).toContain('SOURCE_NO_COVERAGE');
  });

  it('preserves the precise line that depends on a missing fund profile', async () => {
    const adapter = createAdapter([
      toolResponse('call-1'),
      finalResponse('近期市场维持震荡。\n007362 建议卖出 672 元。\n其余债券基金继续观察。'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_batch_fund_data', args: { fundCodes: ['007362'] } }]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'fund unavailable', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING', source: 'fixture fund source', provenance: 'TEST',
          fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW', reason: 'SOURCE_NO_COVERAGE',
          data: { fundCode: '007362' }, evidenceType: 'NUMERIC',
          unit: 'NAV_CNY_PER_SHARE', grain: 'fund_daily_snapshot',
          requiredFor: ['PRECISION_TRADE'], qualityFlags: ['SOURCE_NO_COVERAGE'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain('近期市场维持震荡');
    expect(result.text).toContain('其余债券基金继续观察');
    expect(result.text).toContain('卖出 672 元');
    expect(result.text).toContain('SOURCE_NO_COVERAGE');
    expect(result.answerContract.content).toContain('卖出 672 元');
  });

  it('preserves a negative amount sentence and never creates a buy action', async () => {
    const providerText = '不建议买入1000元，当前只保留条件式观察。';
    const adapter = createAdapter([toolResponse('call-1'), finalResponse(providerText)]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'market unavailable', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING', source: 'fixture market', provenance: 'TEST',
          fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: 'MARKET_UNAVAILABLE', data: null, evidenceType: 'TEXT',
          qualityFlags: ['MARKET_UNAVAILABLE'], requiredFor: ['PRECISION_TRADE'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.text).toContain(providerText);
    expect(result.pendingActions).toEqual([]);
    expect(result.answerContract.content).toBe(result.text.split('\n\n### ℹ️ 数据边界')[0]);
  });

  it('falls back to the original content after a schema repair would change it', async () => {
    const providerText = '完整正文必须原样保留。';
    const adapter = createAdapter([{
      kind: 'final',
      text: providerText,
      answerContract: {
        content: '被格式修复器改写的正文',
        claims: [],
        proposedActions: [{ type: 'LEDGER', sourceClaimIds: ['missing-claim'] }],
      },
    }]);

    const result = await runChatPipeline(adapter, createCtx(2));

    expect(result.answerContract.content).toBe(providerText);
    expect(result.answerContract.repairStatus).toBe('REJECTED_CONTENT_CHANGED');
    expect(result.answerContract.proposedActions).toEqual([]);
    expect(result.text).toContain(providerText);
  });

  it('keeps a reviewable TODO proposal with full Provider capability', async () => {
    const adapter = createAdapter([
      toolResponse('market-read'),
      toolResponse('write-todo'),
      finalResponse('保留完整条件式分析，待办仅为待确认候选。'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'write-todo' ? 'manage_plan_todo' : 'get_macro_data',
        args: data.id === 'write-todo' ? { manageType: 'add' } : {},
      }]
      : [];
    const ctx = { ...createCtx(3), requestMode: 'FULL_REVIEW' };
    ctx.toolRegistry.executeAll = vi.fn(async (calls, _ctx, channel) => {
      const call = calls[0];
      const isTodo = call.function.name === 'manage_plan_todo';
      channel.record(call.id, isTodo ? 'todo proposal accepted' : 'macro ready', isTodo ? [{
        toolType: 'todo',
        manageType: 'add',
        tradeDirection: 'observe',
        evidenceMode: 'READY_BACKED',
        evidenceRefs: ['market-read'],
      }] : [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY', source: isTodo ? 'action acknowledgement' : 'fixture macro', provenance: 'TEST',
          fetchedAt: '2026-08-25T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
          data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
        })],
      });
    });

    const result = await runChatPipeline(adapter, ctx);

    expect(ctx.toolRegistry.executeAll).toHaveBeenCalledTimes(2);
    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain('待办仅为待确认候选');
    expect(result.pendingActions).toEqual([
      expect.objectContaining({ toolType: 'todo', requiresConfirmation: true }),
    ]);
  });

  it('does not apply the removed light-market allowlist to provider requests', async () => {
    const adapter = createAdapter([finalResponse('普通市场问题走完整复核。')]);
    adapter.buildRequest = vi.fn(requestCtx => ({
      body: { messages: [], tools: requestCtx.toolRegistry.getDefinitions() },
    }));
    const ctx = { ...createCtx(2), requestMode: 'LIGHT_MARKET_OUTLOOK' };
    ctx.toolRegistry.getDefinitions = () => [
      'get_market_historical_intraday',
      'get_index_valuation',
      'get_recent_scores',
      'get_cross_asset_data',
      'get_financial_news',
      'manage_plan_todo',
    ].map(name => ({ function: { name } }));

    await runChatPipeline(adapter, ctx);

    const exposedNames = adapter.buildRequest.mock.calls[0][0]
      .toolRegistry.getDefinitions()
      .map(tool => tool.function.name);
    expect(exposedNames).toEqual([
      'get_market_historical_intraday',
      'get_index_valuation',
      'get_recent_scores',
      'get_cross_asset_data',
      'get_financial_news',
      'manage_plan_todo',
    ]);
  });

  it('never filters Provider tools by a legacy request mode', async () => {
    const adapter = createAdapter([finalResponse('完整的市场决策分析。')]);
    adapter.buildRequest = vi.fn(requestCtx => ({
      body: { messages: [], tools: requestCtx.toolRegistry.getDefinitions() },
    }));
    const ctx = { ...createCtx(2), requestMode: 'MARKET_DECISION_ANALYSIS' };
    ctx.toolRegistry.getDefinitions = () => [
      'get_market_historical_intraday',
      'get_index_valuation',
      'get_recent_scores',
      'get_archive_market_history',
      'get_macro_data',
      'get_cross_asset_data',
      'get_bond_market_data',
      'get_financial_news',
      'get_batch_fund_data',
      'get_fund_history_data',
      'get_market_opportunities',
      'update_ledger',
      'manage_plan_todo',
      'update_decision_memo',
      'store_scoring_snapshot',
      'upsert_market_opportunities',
    ].map(name => ({ function: { name } }));

    await runChatPipeline(adapter, ctx);

    const exposedNames = adapter.buildRequest.mock.calls[0][0]
      .toolRegistry.getDefinitions()
      .map(tool => tool.function.name);
    expect(exposedNames).toEqual([
      'get_market_historical_intraday',
      'get_index_valuation',
      'get_recent_scores',
      'get_archive_market_history',
      'get_macro_data',
      'get_cross_asset_data',
      'get_bond_market_data',
      'get_financial_news',
      'get_batch_fund_data',
      'get_fund_history_data',
      'get_market_opportunities',
      'update_ledger',
      'manage_plan_todo',
      'update_decision_memo',
      'store_scoring_snapshot',
      'upsert_market_opportunities',
    ]);
  });

  it('preserves telemetry and reviewable proposals without a reduced-capability route', async () => {
    const adapter = createAdapter([toolResponse('call-read'), finalResponse('只读条件式分析。')]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_macro_data', args: {} }]
      : [];
    const telemetryWriter = vi.fn().mockResolvedValue({ persisted: true });
    const ctx = {
      ...createCtx(2),
      requestMode: 'MARKET_DECISION_ANALYSIS',
      telemetryWriter,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'macro read', [{
        toolType: 'todo',
        manageType: 'add',
        tradeDirection: 'observe',
        evidenceMode: 'READY_BACKED',
        evidenceRefs: ['call-read'],
      }], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY', source: 'fixture macro', provenance: 'TEST',
          fetchedAt: '2026-08-25T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: null, data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.pendingActions).toEqual([
      expect.objectContaining({ toolType: 'todo', requiresConfirmation: true }),
    ]);
    expect(telemetryWriter).toHaveBeenCalledTimes(1);
  });

  it('suppresses proposal cards only when the user explicitly asks for no cards', async () => {
    const adapter = createAdapter([toolResponse('call-read'), finalResponse('只读条件式分析。')]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_macro_data', args: {} }]
      : [];
    const ctx = {
      ...createCtx(2),
      requestMode: 'MARKET_DECISION_ANALYSIS',
      suppressProposalCards: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'macro read', [{
        toolType: 'memo',
        evidenceMode: 'READY_BACKED',
        evidenceRefs: ['call-read'],
      }], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY', source: 'fixture macro', provenance: 'TEST',
          fetchedAt: '2026-08-25T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: null, data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.pendingActions).toEqual([]);
  });

  it('preserves provider trade amounts and permission conclusions when evidence is incomplete', async () => {
    const providerText = '许可结论：允许买入 12345 元，立即执行。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'call-1', text: providerText },
      finalResponse(providerText),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'market evidence missing', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING', source: 'test source', provenance: 'TEST',
          fetchedAt: '2026-08-13T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: 'MISSING_MARKET', data: null, evidenceType: 'TEXT',
          qualityFlags: ['MISSING_MARKET'], requiredFor: ['PRECISION_TRADE'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain(providerText);
    expect(result.text).toContain('12345');
    expect(result.pendingActions).toEqual([]);
  });

  it('preserves an exact named market permission even when no amount is present', async () => {
    const providerText = '市场风险许可：OPPORTUNISTIC；权益上限10%，允许新增风险。';
    const adapter = createAdapter([toolResponse('call-1'), finalResponse(providerText)]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_index_valuation', args: {} }]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'valuation unavailable', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING', source: 'fixture valuation', provenance: 'TEST',
          fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: 'VALUATION_UNAVAILABLE', data: null, evidenceType: 'TEXT',
          qualityFlags: ['VALUATION_UNAVAILABLE'], requiredFor: ['MARKET_PERMISSION'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain('OPPORTUNISTIC');
    expect(result.text).toContain('10%');
    expect(result.text).toContain('数据边界');
    expect(result.text).toContain('VALUATION_UNAVAILABLE');
  });

  it('preserves provider text when a tool errors', async () => {
    const providerText = '许可结论：允许买入 54321 元。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'call-1', text: providerText },
      finalResponse(providerText),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: 'get_market_historical_intraday', args: {} }]
      : [];
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, providerText, [{ toolType: 'ledger' }], calls[0].function.name, { status: 'ERROR' });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.text).toContain(providerText);
    expect(result.pendingActions).toEqual([]);
  });

  it('blocks later write actions when an earlier decision input was incomplete', async () => {
    const adapter = createAdapter([
      toolResponse('missing-market'),
      toolResponse('write-ledger'),
      finalResponse('record it'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'write-ledger' ? 'update_ledger' : 'get_market_historical_intraday',
        args: {},
      }]
      : [];
    const ctx = createCtx(3);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isWrite = call.function.name === 'update_ledger';
      channel.record(call.id, isWrite ? 'ready write' : 'missing market', isWrite ? [{ toolType: 'ledger', evidenceRefs: ['missing-market'] }] : [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: isWrite ? 'READY' : 'MISSING',
          source: 'test source', provenance: 'TEST', fetchedAt: '2026-08-13T07:00:00.000Z',
          rawOrDerived: 'RAW', reason: isWrite ? null : 'MISSING_MARKET',
          data: isWrite ? { action: 'write' } : null, evidenceType: 'TEXT',
          qualityFlags: isWrite ? ['PENDING_USER_CONFIRMATION'] : ['MISSING_MARKET'],
          ...(isWrite ? {} : { requiredFor: ['PRECISION_TRADE'] }),
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.pendingActions).toEqual([]);
  });

  it('keeps a todo backed by READY evidence when an unrelated tool is incomplete', async () => {
    const adapter = createAdapter([
      toolResponse('optional-news'),
      toolResponse('ready-market'),
      toolResponse('write-todo'),
      finalResponse('已生成基于已确认行情的观察待办。'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'write-todo'
          ? 'manage_plan_todo'
          : (data.id === 'ready-market' ? 'get_market_historical_intraday' : 'get_financial_news'),
        args: {},
      }]
      : [];
    const ctx = createCtx(4);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isOptionalFailure = call.id === 'optional-news';
      const isWrite = call.id === 'write-todo';
      channel.record(
        call.id,
        isOptionalFailure ? 'news unavailable' : 'ready result',
        isWrite ? [{
          toolType: 'todo',
          manageType: 'add',
          tradeDirection: 'observe',
          condition: '等待已确认行情触发条件',
          evidenceMode: 'READY_BACKED',
          evidenceRefs: ['ready-market'],
        }] : [],
        call.function.name,
        {
          evidence: [createStructuredEvidence({
            status: isOptionalFailure ? 'MISSING' : 'READY',
            source: isOptionalFailure ? 'fixture news' : 'fixture market',
            provenance: 'TEST', fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW',
            reason: isOptionalFailure ? 'NEWS_UNAVAILABLE' : null,
            data: isOptionalFailure ? null : { value: 1 }, evidenceType: 'TEXT',
            qualityFlags: isOptionalFailure ? ['NEWS_UNAVAILABLE'] : [],
          })],
        },
      );
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('NORMAL_COMPLETION');
    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'todo',
        evidenceMode: 'READY_BACKED',
        evidenceRefs: ['ready-market'],
        evidenceStatus: 'READY',
        evidenceTrace: [expect.objectContaining({
          callId: 'ready-market',
          toolName: 'get_market_historical_intraday',
          status: 'READY',
          source: 'fixture market',
          fetchedAt: '2026-08-22T07:00:00.000Z',
        })],
      }),
    ]);
  });

  it('keeps an observe-only DATA_GAP todo visibly degraded', async () => {
    const result = await runTodoDependencyScenario({
      toolType: 'todo',
      manageType: 'add',
      tradeDirection: 'observe',
      condition: '等待数据源恢复后再复核',
      evidenceMode: 'DATA_GAP',
      evidenceRefs: ['missing-evidence'],
    });

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'todo',
        tradeDirection: 'observe',
        evidenceStatus: 'DEGRADED',
      }),
    ]);
  });

  it('keeps a known-read-evidence DATA_GAP buy todo as a degraded confirmation card', async () => {
    const result = await runTodoDependencyScenario({
      toolType: 'todo', manageType: 'add', tradeDirection: 'buy', amount: 1000,
      condition: '达到条件后由用户确认', evidenceMode: 'DATA_GAP', evidenceRefs: ['missing-evidence'],
    });

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'todo',
        tradeDirection: 'buy',
        amount: 1000,
        evidenceMode: 'DATA_GAP',
        evidenceStatus: 'DEGRADED',
        requiresConfirmation: true,
        evidenceRefs: ['missing-evidence'],
        evidenceIssues: [expect.objectContaining({
          status: 'MISSING',
          reason: 'SOURCE_UNAVAILABLE',
        })],
        evidenceTrace: [expect.objectContaining({
          callId: 'missing-evidence',
          toolName: 'get_financial_news',
          status: 'MISSING',
        })],
      }),
    ]);
  });

  it('keeps a known-read-evidence DATA_GAP memo as a degraded confirmation card', async () => {
    const result = await runTodoDependencyScenario({
      toolType: 'memo', target: 'GLOBAL_MARKET', coreLogic: '等待数据恢复后再复核',
      evidenceMode: 'DATA_GAP', evidenceRefs: ['missing-evidence'],
    });

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'memo',
        evidenceMode: 'DATA_GAP',
        evidenceStatus: 'DEGRADED',
        requiresConfirmation: true,
        evidenceIssues: [expect.objectContaining({ reason: 'SOURCE_UNAVAILABLE' })],
        evidenceTrace: [expect.objectContaining({ callId: 'missing-evidence', status: 'MISSING' })],
      }),
    ]);
  });

  it.each([
    [{
      toolType: 'todo', manageType: 'add', tradeDirection: 'observe',
      evidenceMode: 'READY_BACKED', evidenceRefs: ['unknown-call'],
    }],
    [{
      toolType: 'todo', manageType: 'add', tradeDirection: 'observe',
      evidenceMode: 'READY_BACKED', evidenceRefs: ['write-todo'],
    }],
  ])('blocks a todo whose declared evidence cannot authorize it', async (action) => {
    const result = await runTodoDependencyScenario(action);

    expect(result.pendingActions).toEqual([]);
  });

  it('converts an evidence-incomplete official snapshot into a non-official degraded attempt', async () => {
    const adapter = createAdapter([
      toolResponse('missing-market'),
      toolResponse('write-review'),
      finalResponse('行情数据缺失，保留条件式复核。'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'write-review' ? 'store_scoring_snapshot' : 'get_market_historical_intraday',
        args: {},
      }]
      : [];
    const ctx = createCtx(3);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isWrite = call.id === 'write-review';
      channel.record(call.id, isWrite ? 'review accepted' : 'market unavailable', isWrite ? [{
        toolType: 'score_record',
        date: '2026-08-22',
        reviewType: 'CLOSE_OFFICIAL',
        changeReason: '行情来源不可用',
        evidenceRefs: ['missing-market'],
        marketAssessment: {
          permission: 'OPPORTUNISTIC',
          dataAsOf: '2026-08-22T15:00:00+08:00',
          dataGaps: '市场行情缺失',
          counterEvidence: '无法复核',
        },
      }] : [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: isWrite ? 'READY' : 'MISSING',
          source: isWrite ? 'action acknowledgement' : 'fixture market',
          provenance: 'TEST', fetchedAt: '2026-08-22T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: isWrite ? null : 'MARKET_UNAVAILABLE',
          data: isWrite ? { accepted: true } : null, evidenceType: 'TEXT',
          qualityFlags: isWrite ? ['PENDING_USER_CONFIRMATION'] : ['MARKET_UNAVAILABLE'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'score_record',
        reviewType: 'DEGRADED_ATTEMPT',
        requestedReviewType: 'CLOSE_OFFICIAL',
        evidenceStatus: 'DEGRADED',
        evidenceRefs: ['missing-market'],
        evidenceIssues: [expect.objectContaining({ reason: 'MARKET_UNAVAILABLE' })],
      }),
    ]);
    expect(result.pendingActions[0]).not.toHaveProperty('marketAssessment.permission');
    expect(result.pendingActions[0]).not.toHaveProperty('previousPermission');
  });

  it('keeps an official snapshot when its market call has only an expected disabled boundary', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      toolResponse('write-review'),
      finalResponse('完整市场复核。'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'write-review' ? 'store_scoring_snapshot' : 'get_market_historical_intraday',
        args: data.id === 'write-review' ? {
          reviewType: 'CLOSE_OFFICIAL',
          evidenceRefs: ['market-call'],
        } : {},
      }]
      : [];
    const ctx = {
      ...createCtx(3),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isWrite = call.id === 'write-review';
      channel.record(call.id, isWrite ? 'snapshot queued' : 'market data', isWrite ? [{
        toolType: 'score_record',
        reviewType: 'CLOSE_OFFICIAL',
        evidenceRefs: ['market-call'],
      }] : [], call.function.name, {
        evidence: isWrite
          ? [createStructuredEvidence({
            status: 'READY', source: 'action acknowledgement', provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
            data: { accepted: true }, evidenceType: 'TEXT', qualityFlags: [],
          })]
          : [
          createStructuredEvidence({
            status: 'READY', source: 'Tencent K-line', provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
            data: { close: 1 }, evidenceType: 'MARKET_OBSERVATION',
            observedAt: '2026-08-29T07:00:00.000Z',
            effectiveAvailableAt: '2026-08-29T07:00:00.000Z',
            staleAfter: '2026-09-30T07:00:00.000Z',
            unit: 'index points', grain: 'daily',
            fieldRefs: ['close', 'ma', 'rsi'], requiredFor: ['MARKET_PERMISSION'], qualityFlags: [],
          }),
          createStructuredEvidence({
            status: 'DISABLED', source: 'POC/VA unavailable', provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW',
            reason: 'DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE', data: null,
            unit: 'index points', grain: 'daily',
            evidenceType: 'NUMERIC', fieldRefs: ['poc', 'va'], qualityFlags: ['DISABLED'],
          }),
          ],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'score_record',
        reviewType: 'CLOSE_OFFICIAL',
        evidenceStatus: 'READY',
        evidenceRefs: ['market-call'],
      }),
    ]);
  });

  it('keeps a complete market review when a referenced optional context call is non-ready', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      toolResponse('cross-asset-call'),
      toolResponse('write-review'),
      finalResponse('核心市场复核仍然完整。'),
    ]);
    const toolNames = {
      'market-call': 'get_market_historical_intraday',
      'cross-asset-call': 'get_cross_asset_data',
      'write-review': 'store_scoring_snapshot',
    };
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: toolNames[data.id], args: {} }]
      : [];
    const ctx = createCtx(4);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      if (call.id === 'write-review') {
        channel.record(call.id, 'snapshot queued', [{
          toolType: 'score_record',
          date: '2026-08-29',
          reviewType: 'CLOSE_OFFICIAL',
          evidenceMode: 'READY_BACKED',
          evidenceRefs: ['market-call', 'cross-asset-call'],
        }], call.function.name, {
          evidence: [createStructuredEvidence({
            status: 'READY', source: 'action acknowledgement', provenance: 'TEST',
            fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
            data: { accepted: true }, evidenceType: 'TEXT', qualityFlags: [],
          })],
        });
        return;
      }
      const isOptional = call.id === 'cross-asset-call';
      channel.record(call.id, isOptional ? 'cross-asset context degraded' : 'market data', [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: isOptional ? 'DEGRADED' : 'READY',
          source: isOptional ? 'cross-asset fixture' : 'Tencent K-line', provenance: 'TEST',
          fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: isOptional ? 'MISSING_PREVIOUS_CLOSE' : null,
          data: isOptional ? { instrument: 'USD/CNY', previousClose: null } : { close: 1 },
          evidenceType: isOptional ? 'NUMERIC' : 'MARKET_OBSERVATION',
          ...(isOptional ? {} : {
            observedAt: '2026-08-29T07:00:00.000Z',
            effectiveAvailableAt: '2026-08-29T07:00:00.000Z',
            staleAfter: '2026-09-30T07:00:00.000Z',
          }),
          unit: isOptional ? 'declared_per_asset' : 'index points',
          grain: isOptional ? 'cross_asset_quote' : 'daily',
          requiredFor: [isOptional ? 'OPTIONAL_CONTEXT' : 'MARKET_PERMISSION'],
          qualityFlags: isOptional ? ['MISSING_PREVIOUS_CLOSE'] : [],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'score_record',
        reviewType: 'CLOSE_OFFICIAL',
        evidenceStatus: 'READY',
        evidenceRefs: ['market-call', 'cross-asset-call'],
        evidenceTrace: expect.arrayContaining([
          expect.objectContaining({
            callId: 'cross-asset-call', status: 'DEGRADED', requiredFor: ['OPTIONAL_CONTEXT'],
          }),
        ]),
      }),
    ]);
  });

  it('degrades a market review when a referenced core market call is non-ready', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      toolResponse('write-review'),
      finalResponse('核心市场证据缺失。'),
    ]);
    const toolNames = {
      'market-call': 'get_market_historical_intraday',
      'write-review': 'store_scoring_snapshot',
    };
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{ id: data.id, name: toolNames[data.id], args: {} }]
      : [];
    const ctx = createCtx(3);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isWrite = call.id === 'write-review';
      channel.record(call.id, isWrite ? 'snapshot queued' : 'market data unavailable', isWrite ? [{
        toolType: 'score_record',
        date: '2026-08-29',
        reviewType: 'CLOSE_OFFICIAL',
        evidenceMode: 'READY_BACKED',
        evidenceRefs: ['market-call'],
      }] : [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: isWrite ? 'READY' : 'MISSING',
          source: isWrite ? 'action acknowledgement' : 'market fixture', provenance: 'TEST',
          fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: isWrite ? null : 'MISSING_MARKET', data: isWrite ? { accepted: true } : null,
          evidenceType: 'TEXT', requiredFor: isWrite ? [] : ['MARKET_PERMISSION'],
          qualityFlags: isWrite ? [] : ['MISSING_MARKET'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'score_record',
        reviewType: 'DEGRADED_ATTEMPT',
        requestedReviewType: 'CLOSE_OFFICIAL',
        evidenceStatus: 'DEGRADED',
        evidenceRefs: ['market-call'],
      }),
    ]);
  });

  it('downgrades a snapshot explicitly marked DATA_GAP even when referenced reads are READY', async () => {
    const adapter = createAdapter([
      toolResponse('market-call'),
      toolResponse('write-review'),
      finalResponse('保留数据边界并完成市场复核。'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'write-review' ? 'store_scoring_snapshot' : 'get_market_historical_intraday',
        args: data.id === 'write-review'
          ? { reviewType: 'CLOSE_OFFICIAL', evidenceMode: 'DATA_GAP', evidenceRefs: ['market-call'] }
          : {},
      }]
      : [];
    const ctx = {
      ...createCtx(3),
      requestMode: 'FULL_REVIEW',
      requiresMarketReviewSnapshot: true,
    };
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isWrite = call.id === 'write-review';
      channel.record(call.id, isWrite ? 'snapshot queued' : 'market data', isWrite ? [{
        toolType: 'score_record',
        reviewType: 'CLOSE_OFFICIAL',
        evidenceMode: 'DATA_GAP',
        evidenceRefs: ['market-call'],
      }] : [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY', source: isWrite ? 'action acknowledgement' : 'Tencent K-line',
          provenance: 'TEST', fetchedAt: '2026-08-29T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: null, data: { close: 1 }, evidenceType: 'MARKET_OBSERVATION',
          observedAt: '2026-08-29T07:00:00.000Z',
          effectiveAvailableAt: '2026-08-29T07:00:00.000Z',
          staleAfter: '2026-09-30T07:00:00.000Z',
          unit: 'index points', grain: 'daily', qualityFlags: [],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.pendingActions).toEqual([
      expect.objectContaining({
        toolType: 'score_record',
        reviewType: 'DEGRADED_ATTEMPT',
        requestedReviewType: 'CLOSE_OFFICIAL',
        evidenceStatus: 'DEGRADED',
        evidenceMode: 'DATA_GAP',
        evidenceRefs: ['market-call'],
      }),
    ]);
  });

  it('treats a tool-budget block as incomplete evidence instead of normal completion', async () => {
    const adapter = createAdapter([
      toolResponse('call-1'),
      toolResponse('call-2'),
      finalResponse('conditional answer'),
    ]);

    const result = await runChatPipeline(adapter, createCtx(3));

    expect(result.terminationReason).toBe('EVIDENCE_INCOMPLETE');
    expect(result.text).toContain('EVIDENCE_INCOMPLETE');
    expect(result.pendingActions).toEqual([]);
  });

  it('reports cancellation before rethrowing the provider error', async () => {
    const cancellation = Object.assign(new Error('cancelled'), { code: 'AI_REQUEST_CANCELLED' });
    const adapter = createAdapter([]);
    adapter.executeOnce.mockRejectedValue(cancellation);
    const statuses = [];

    await expect(runChatPipeline(adapter, createCtx(2), status => statuses.push(status)))
      .rejects.toBe(cancellation);
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'CANCELLED' });
  });

  it('forwards the caller AbortSignal to every provider execution', async () => {
    const adapter = createAdapter([finalResponse('done')]);
    const controller = new AbortController();
    const ctx = { ...createCtx(2), signal: controller.signal };

    await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledWith(expect.any(Object), { signal: controller.signal });
  });

  it('terminates as CANCELLED while a tool handler is still in flight', async () => {
    const adapter = createAdapter([toolResponse('call-1')]);
    const controller = new AbortController();
    const statuses = [];
    const ctx = { ...createCtx(2), signal: controller.signal };
    let signalToolStarted;
    const toolStarted = new Promise(resolve => { signalToolStarted = resolve; });
    ctx.toolRegistry.executeAll = async () => new Promise((resolve, reject) => {
      signalToolStarted();
      controller.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
    });

    const pending = runChatPipeline(adapter, ctx, status => statuses.push(status));
    await toolStarted;
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'CANCELLED' });
  });
});
