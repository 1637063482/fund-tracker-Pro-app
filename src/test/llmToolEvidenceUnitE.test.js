// Unit E：跨 Provider、Pipeline 与答案/证据/UI 合同的受控自动审计
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { render } from '@testing-library/react';

// ---
import { OpenAIAdapter } from '../utils/ai/adapters/openai';
import { GeminiAdapter } from '../utils/ai/adapters/gemini';
import { createStructuredEvidence } from '../utils/ai/evidence/tool-result';
import { bindAnswerContractEvidence } from '../utils/ai/answer-contract';
import { runChatPipeline } from '../utils/ai/pipelines/chat-pipeline';
import { ToolResultChannel } from '../utils/ai/tools/channel';
import { ToolRegistry } from '../utils/ai/tools/registry';
import { defineTools } from '../utils/ai/tools-definitions';
import { renderMarkdown } from '../utils/renderMarkdown';
import { downsampleHistory, selectPriorChatHistory } from '../utils/ai/context/history';

const FETCHED_AT = '2026-08-30T07:00:00.000Z';

const fixtureEvidence = ({
  status = 'READY',
  reason = null,
  qualityFlags = [],
  source = 'unit-e-fixture',
  data = { value: 1 },
} = {}) => createStructuredEvidence({
  status,
  source,
  provenance: 'TEST',
  fetchedAt: FETCHED_AT,
  effectiveAvailableAt: FETCHED_AT,
  observedAt: FETCHED_AT,
  staleAfter: null,
  rawOrDerived: 'RAW',
  reason,
  data,
  evidenceType: 'TEXT',
  unit: 'NOT_APPLICABLE',
  grain: 'unit_e_fixture',
  entityRefs: [],
  fieldRefs: ['value'],
  requiredFor: [],
  qualityFlags,
});

const createProtocolRegistry = (toolName, evidence = fixtureEvidence()) => ({
  getDefinitions: () => [{
    type: 'function',
    function: { name: toolName, description: 'Unit E fixture', parameters: { type: 'object', properties: {} } },
  }],
  executeAll: vi.fn(async (calls, _ctx, channel) => calls.forEach(call => channel.record(
    call.id,
    `fixture result ${call.id}`,
    [],
    call.function.name,
    { evidence: [evidence], argsSummary: { fixture: true } },
  ))),
});

const providerContext = (toolRegistry, provider) => ({
  provider: { apiKey: 'unit-e-key', targetModel: 'unit-e-model', ...provider },
  settings: { maxToolLoops: 2, temperature: 0, topP: 0 },
  systemPrompt: 'Unit E system prompt',
  stateWrapper: 'Unit E state wrapper',
  history: [],
  toolRegistry,
});

const openAiToolResponse = (callId, reasoning = 'DeepSeek internal reasoning') => ({
  choices: [{ message: {
    role: 'assistant',
    content: null,
    reasoning_content: reasoning,
    tool_calls: [{
      id: callId,
      type: 'function',
      function: { name: 'get_fund_transaction_history', arguments: JSON.stringify({ fundCode: '000001' }) },
    }],
  } }],
});

const geminiToolResponse = (callId, reasoning = 'Gemini internal reasoning') => ({
  candidates: [{ content: {
    role: 'model',
    parts: [
      { text: reasoning, thought: true },
      { functionCall: { id: callId, name: 'get_fund_transaction_history', args: { fundCode: '000001' } } },
    ],
  } }],
});

const finalOpenAiResponse = content => ({
  choices: [{ message: { role: 'assistant', content } }],
});

const finalGeminiResponse = content => ({
  candidates: [{ content: { role: 'model', parts: [{ text: content }] } }],
});

const runProviderFixture = async ({ adapter, initial, final, context }) => {
  const requestBodies = [];
  const responses = [initial, final];
  adapter.executeOnce = vi.fn(async request => {
    requestBodies.push(structuredClone(request.body));
    return responses.shift();
  });
  const result = await runChatPipeline(adapter, context);
  return { result, requestBodies };
};

const simpleToolResponse = (id, calls = null) => ({
  kind: 'tool',
  id,
  calls: calls || [{ id, name: 'get_market_historical_intraday', args: {} }],
});

const simpleFinalResponse = text => ({ kind: 'final', text });

const createSimplePipelineAdapter = responses => {
  const adapter = {
    provider: 'unit-e',
    buildRequest: () => ({ body: { messages: [] } }),
    executeOnce: vi.fn(async () => responses.shift()),
    hasToolCalls: data => data?.kind === 'tool',
    extractToolCalls: data => data?.kind === 'tool' ? data.calls : [],
    parseText: data => data?.text || '',
    parseReasoning: data => data?.reasoning || '',
    applyToolResults: (body, channel, data) => {
      const calls = data.calls || [{ id: data.id }];
      calls.forEach(call => body.messages.push({ role: 'tool', content: channel.get(call.id) }));
    },
  };
  return adapter;
};

const simplePipelineContext = (toolRegistry, overrides = {}) => ({
  settings: { maxToolLoops: 3 },
  portfolioStats: {},
  systemPrompt: '',
  stateWrapper: '',
  history: [],
  toolRegistry,
  ...overrides,
});

const runLedgerDependencyScenario = async ({ backgroundStatus = 'READY' } = {}) => {
  const adapter = createSimplePipelineAdapter([
    simpleToolResponse('reads-call', [
      { id: 'nav-call', name: 'get_realtime_fund_data', args: {} },
      { id: 'background-call', name: 'get_market_historical_intraday', args: {} },
    ]),
    simpleToolResponse('ledger-call', [{ id: 'ledger-call', name: 'update_ledger', args: {} }]),
    simpleFinalResponse('保留待确认记账卡。'),
  ]);
  const registry = {
    getDefinitions: () => [],
    executeAll: vi.fn(async (calls, _ctx, channel) => calls.forEach(call => {
      const isLedger = call.function.name === 'update_ledger';
      const isBackground = call.id === 'background-call';
      channel.record(
        call.id,
        isLedger ? '记账动作已校验' : (isBackground ? '市场背景' : '最新净值'),
        isLedger ? [{
          toolType: 'ledger', fundCode: '000001', amount: 100,
          actionType: 'buy', evidenceMode: 'READY_BACKED',
          evidenceRefs: ['nav-call', 'background-call'], requiresConfirmation: true,
        }] : [],
        call.function.name,
        {
          evidence: [fixtureEvidence({
            status: isBackground ? backgroundStatus : 'READY',
            reason: isBackground && backgroundStatus !== 'READY' ? 'BACKGROUND_UNAVAILABLE' : null,
            qualityFlags: isLedger ? ['PENDING_USER_CONFIRMATION'] : [],
          })],
        },
      );
    })),
  };

  return runChatPipeline(adapter, simplePipelineContext(registry));
};

describe('Unit E: OpenAI-compatible and Gemini tool-call continuation', () => {
  it('keeps DeepSeek reasoning separate and replays the assistant call with full evidence', async () => {
    const callId = 'deepseek-call-1';
    const registry = createProtocolRegistry('get_fund_transaction_history');
    const { result, requestBodies } = await runProviderFixture({
      adapter: new OpenAIAdapter('deepseek'),
      initial: openAiToolResponse(callId),
      final: finalOpenAiResponse('## 最终回答\n\n已保留工具结果。'),
      context: providerContext(registry, { targetModel: 'deepseek-chat' }),
    });

    expect(result.roundNum).toBe(1);
    expect(result.text).toContain('已保留工具结果');
    expect(result.reasoning).toContain('DeepSeek internal reasoning');
    expect(requestBodies).toHaveLength(2);
    expect(requestBodies[1].messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', reasoning_content: 'DeepSeek internal reasoning' }),
      expect.objectContaining({ role: 'tool', tool_call_id: callId }),
    ]));
    const toolMessage = requestBodies[1].messages.find(item => item.role === 'tool');
    const payload = JSON.parse(toolMessage.content);
    expect(payload).toMatchObject({
      call: { id: callId, name: 'get_fund_transaction_history' },
      displayText: `fixture result ${callId}`,
      evidence: [expect.objectContaining({ status: 'READY', source: 'unit-e-fixture' })],
    });
  });

  it('keeps Gemini thought parts folded as reasoning and preserves function-response identity', async () => {
    const callId = 'gemini-call-1';
    const registry = createProtocolRegistry('get_fund_transaction_history');
    const { result, requestBodies } = await runProviderFixture({
      adapter: new GeminiAdapter(),
      initial: geminiToolResponse(callId),
      final: finalGeminiResponse('## Gemini 最终回答\n\n工具结果已复核。'),
      context: providerContext(registry, { targetModel: 'gemini-2.5-pro' }),
    });

    expect(result.roundNum).toBe(1);
    expect(result.text).toContain('工具结果已复核');
    expect(result.text).not.toContain('Gemini internal reasoning');
    expect(result.reasoning).toContain('Gemini internal reasoning');
    expect(requestBodies).toHaveLength(2);
    const replayedModel = requestBodies[1].contents.find(item => item.role === 'model');
    expect(replayedModel.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ functionCall: expect.objectContaining({ id: callId }) }),
      expect.objectContaining({ thought: true, text: 'Gemini internal reasoning' }),
    ]));
    const responsePart = requestBodies[1].contents
      .find(item => item.role === 'user')?.parts?.find(part => part.functionResponse);
    expect(responsePart.functionResponse).toMatchObject({
      id: callId,
      name: 'get_fund_transaction_history',
      response: {
        call: { id: callId, name: 'get_fund_transaction_history' },
        evidence: [expect.objectContaining({ status: 'READY' })],
      },
    });
  });
});

describe('Unit E: all-tool result channel and evidence semantics', () => {
  it('round-trips all 27 configured tools without losing name, call id, output, evidence, or actions', () => {
    const definitions = defineTools({ serperApiKey: 'serper', tavilyApiKey: 'tavily', exaApiKey: 'exa' });
    expect(definitions).toHaveLength(27);
    const channel = new ToolResultChannel();

    definitions.forEach((definition, index) => {
      const name = definition.function.name;
      const callId = `unit-e-${index}-${name}`;
      const evidence = fixtureEvidence({ source: `fixture:${name}`, data: { toolName: name, index } });
      channel.record(callId, `result:${name}`, [{
        toolType: 'memo', evidenceMode: 'READY_BACKED', evidenceRefs: [callId], toolName: name,
      }], name, { evidence: [evidence], argsSummary: { index } });

      const openAi = channel.formatForOpenAI([callId])[0];
      const gemini = channel.formatForGemini([{ id: callId, name }])[0];
      const openAiPayload = JSON.parse(openAi.content);
      expect(openAi).toMatchObject({ role: 'tool', tool_call_id: callId });
      expect(openAiPayload).toMatchObject({
        call: { id: callId, name }, displayText: `result:${name}`,
        evidence: [expect.objectContaining({ source: `fixture:${name}`, data: { toolName: name, index } })],
      });
      expect(gemini.functionResponse).toMatchObject({
        id: callId,
        name,
        response: { call: { id: callId, name }, displayText: `result:${name}` },
      });
      expect(channel.getPendingActions()).toEqual(expect.arrayContaining([
        expect.objectContaining({ toolType: 'memo', evidenceRefs: [callId] }),
      ]));
    });
  });

  it('does not replace a handler reason when the native evidence envelope is missing', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    registry._handlers = new Map([['get_fund_risk_metrics', async () => ({
      output: 'risk unavailable',
      reason: 'RISK_SOURCE_TIMEOUT',
      pendingActions: [],
    })]]);
    const channel = new ToolResultChannel();

    await registry.executeOne('get_fund_risk_metrics', {}, 'missing-native-reason', {}, channel);

    expect(channel.getRecord('missing-native-reason')).toMatchObject({
      status: 'ERROR',
      safeError: 'RISK_SOURCE_TIMEOUT',
      evidence: [expect.objectContaining({ reason: 'RISK_SOURCE_TIMEOUT' })],
      output: '工具结果缺少原生结构化证据，已安全阻断。',
    });
  });

  it('defaults optional evidence contract fields and isolates DEGRADED claims', () => {
    const result = bindAnswerContractEvidence({
      content: '一条已确认，一条待补证据。',
      claims: [
        { id: 'ready', text: '已确认', kind: 'FACT', evidenceRefs: [{ callId: 'ready-call' }] },
        { id: 'gap', text: '待补证据', kind: 'FACT', evidenceRefs: [{ callId: 'gap-call', status: 'DEGRADED' }] },
      ],
      proposedActions: [],
    }, new Map([
      ['ready-call', { callIdentity: 'ready-call', toolName: 'get_realtime_fund_data', status: 'READY', evidence: [fixtureEvidence()] }],
      ['gap-call', { callIdentity: 'gap-call', toolName: 'get_financial_news', status: 'DEGRADED', evidence: [fixtureEvidence({ status: 'DEGRADED', reason: 'NEWS_CONTEXT_ONLY' })] }],
    ]));

    expect(result.claims).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'ready', supportStatus: 'SUPPORTED' }),
      expect.objectContaining({ id: 'gap', supportStatus: 'UNSUPPORTED' }),
    ]));
    expect(result.evidenceStatus).toBe('MIXED');
  });

  it('keeps a ledger card when NAV and additional READY market context are declared', async () => {
    const result = await runLedgerDependencyScenario();

    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'ledger',
      evidenceRefs: ['nav-call', 'background-call'],
      evidenceStatus: 'READY',
      requiresConfirmation: true,
    })]);
  });

  it('fails closed when a declared market context dependency is DEGRADED', async () => {
    const result = await runLedgerDependencyScenario({ backgroundStatus: 'DEGRADED' });

    expect(result.pendingActions).toEqual([]);
  });

  it.each([
    ['get_market_historical_intraday', fixtureEvidence()],
    ['get_fund_risk_metrics', fixtureEvidence()],
    ['generate_trend_chart', fixtureEvidence({ qualityFlags: ['PRESENTATION_ONLY', 'NOT_FACT_EVIDENCE'] })],
    ['execute_javascript', fixtureEvidence({ qualityFlags: ['LLM_CALCULATION_ONLY'] })],
  ])('does not bind %s as precision-trade evidence when it is only context/presentation', (toolName, evidence) => {
    const result = bindAnswerContractEvidence({
      content: '不可据此执行交易。',
      claims: [{
        id: 'trade-fact', text: '可据此执行', kind: 'FACT', evidenceRefs: [{
          callId: 'context-call', requiredFor: ['PRECISION_TRADE'], status: 'READY',
        }],
      }],
      proposedActions: [],
    }, new Map([[
      'context-call', { callIdentity: 'context-call', toolName, status: 'READY', evidence: [evidence] },
    ]]));

    expect(result.claims[0]).toMatchObject({
      supportStatus: 'UNSUPPORTED',
      evidenceRefs: [expect.objectContaining({ status: 'DEGRADED' })],
    });
    expect(result.claims[0].evidenceRefs[0].reason).toBeTruthy();
  });

  it.each([
    ['get_fund_risk_metrics', []],
    ['generate_trend_chart', ['PRESENTATION_ONLY', 'NOT_FACT_EVIDENCE']],
    ['execute_javascript', ['LLM_CALCULATION_ONLY', 'NOT_MARKET_EVIDENCE']],
  ])('does not create a ledger card from READY %s evidence alone', async (toolName, qualityFlags) => {
    const adapter = createSimplePipelineAdapter([
      simpleToolResponse('presentation-call', [{ id: 'presentation-call', name: toolName, args: {} }]),
      simpleToolResponse('ledger-call', [{ id: 'ledger-call', name: 'update_ledger', args: {} }]),
      simpleFinalResponse('保留正文，不自动记账。'),
    ]);
    const registry = {
      getDefinitions: () => [],
      executeAll: vi.fn(async (calls, _ctx, channel) => {
        calls.forEach(call => {
          const isPresentation = call.function.name === toolName;
          channel.record(
            call.id,
            isPresentation ? '图表/计算结果' : '记账动作已校验',
            isPresentation ? [] : [{
              toolType: 'ledger', fundCode: '000001', amount: 100,
              actionType: 'buy', evidenceMode: 'READY_BACKED', evidenceRefs: ['presentation-call'],
              requiresConfirmation: true,
            }],
            call.function.name,
            { evidence: [fixtureEvidence({ qualityFlags: isPresentation ? qualityFlags : ['PENDING_USER_CONFIRMATION'] })] },
          );
        });
      }),
    };

    const result = await runChatPipeline(adapter, simplePipelineContext(registry));

    expect(result.text).toContain('不自动记账');
    expect(result.pendingActions).toEqual([]);
  });

  it('allows READY execute_javascript evidence for an ordinary derived fact', () => {
    const result = bindAnswerContractEvidence({
      content: '目标差额为 200 元。',
      claims: [{
        id: 'calculation-fact', text: '目标差额为 200 元。', kind: 'FACT', evidenceRefs: [{
          callId: 'calculation-call', status: 'READY',
        }],
      }],
      proposedActions: [],
    }, new Map([[
      'calculation-call', {
        callIdentity: 'calculation-call', toolName: 'execute_javascript', status: 'READY',
        evidence: [fixtureEvidence({ qualityFlags: ['LLM_CALCULATION_ONLY', 'NOT_MARKET_EVIDENCE'] })],
      },
    ]]));

    expect(result.claims[0]).toMatchObject({
      supportStatus: 'SUPPORTED',
      evidenceRefs: [expect.objectContaining({ status: 'READY' })],
    });
  });

  it.each(['MARKET_PERMISSION', 'PRECISION_TRADE'])('does not use execute_javascript evidence for %s', requiredFor => {
      const result = bindAnswerContractEvidence({
        content: '不可据此执行。',
        claims: [{
          id: 'execution-claim', text: '可据此执行', kind: 'FACT', evidenceRefs: [{
            callId: 'calculation-call', requiredFor: [requiredFor], status: 'READY',
          }],
        }],
        proposedActions: [],
      }, new Map([[
        'calculation-call', {
          callIdentity: 'calculation-call', toolName: 'execute_javascript', status: 'READY',
          evidence: [fixtureEvidence({ qualityFlags: ['LLM_CALCULATION_ONLY', 'NOT_MARKET_EVIDENCE'] })],
        },
      ]]));

      expect(result.claims[0]).toMatchObject({
        supportStatus: 'UNSUPPORTED',
        evidenceRefs: [expect.objectContaining({ status: 'DEGRADED', reason: 'NOT_MARKET_EVIDENCE' })],
      });
    });

  it('keeps an independent market-opportunity record when another call is budget-blocked', async () => {
    const adapter = createSimplePipelineAdapter([
      simpleToolResponse('duplicate-a', [
        { id: 'duplicate-a', name: 'get_financial_news', args: { topic: 'market' } },
        { id: 'duplicate-b', name: 'get_financial_news', args: { topic: 'market' } },
      ]),
      simpleToolResponse('opportunity-call', [{ id: 'opportunity-call', name: 'upsert_market_opportunities', args: {} }]),
      simpleFinalResponse('市场机会已保留，正文说明存在数据边界。'),
    ]);
    const opportunity = {
      opportunityKey: 'theme-tech', status: 'WATCHING', targetType: 'THEME',
      title: '科技主题观察', entryTrigger: '广度改善', invalidation: '跌破前低',
    };
    const registry = {
      getDefinitions: () => [],
      executeAll: vi.fn(async (calls, _ctx, channel) => calls.forEach(call => {
        const isOpportunity = call.function.name === 'upsert_market_opportunities';
        channel.record(
          call.id,
          isOpportunity ? '机会记录已生成' : '新闻上下文',
          isOpportunity ? [{
            toolType: 'market_opportunity_record', opportunities: [opportunity], actionReceipt: call.id,
          }] : [],
          call.function.name,
          { evidence: [fixtureEvidence({
            status: 'READY', qualityFlags: isOpportunity ? ['PENDING_USER_CONFIRMATION'] : [],
          })] },
        );
      })),
    };

    const result = await runChatPipeline(adapter, simplePipelineContext(registry));

    expect(result.terminationReason).toBe('EVIDENCE_INCOMPLETE');
    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'market_opportunity_record',
      actionReceipt: 'opportunity-call',
      opportunities: [opportunity],
      evidenceStatus: 'READY',
    })]);
  });

  it('preserves the first user turn and role order when selecting prior history', () => {
    const now = new Date().toISOString();
    const messages = [
      { role: 'assistant', content: '欢迎使用。', timestamp: now },
      { role: 'user', content: '第一条问题：请保留我的策略条件。', timestamp: now },
      { role: 'assistant', content: '先前策略：回撤后观察，当前行情需重新核验。', timestamp: now },
      { role: 'user', content: '第二条问题：继续按条件复核。', timestamp: now },
      { role: 'assistant', content: '第二轮策略。', timestamp: now },
      { role: 'user', content: '本轮问题：请重新读取当前数据。', timestamp: now },
    ];

    const prior = selectPriorChatHistory(messages);
    const sampled = downsampleHistory(prior, { maxHistoryMessages: 6 });

    expect(sampled.map(item => item.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(sampled[0].content).toContain('第一条问题');
    expect(sampled[1].content).toContain('MODEL_HISTORY_CONTEXT');
    expect(sampled[2].content).toContain('第二条问题');
    expect(sampled[3].content).toContain('第二轮策略');
  });
});

describe('Unit E: Markdown contract rendering', () => {
  it('renders multiline headings, lists, tables, reasoning, and contract audit separately', () => {
    const markdown = [
      '## 市场结论',
      '',
      '- 保留条件式观察',
      '- 等待下一次复核',
      '',
      '| 维度 | 状态 |',
      '| --- | --- |',
      '| 趋势 | DEGRADED |',
    ].join('\n');
    const contract = {
      claims: [{ id: 'claim-1', text: '条件式观察', supportStatus: 'UNSUPPORTED', evidenceRefs: [] }],
    };
    const { container } = render(createElement('div', null,
      renderMarkdown(markdown, contract, '内部推理不应混入正文'),
    ));

    expect(container.querySelector('h2')).toHaveTextContent('市场结论');
    expect(container.querySelectorAll('ul li')).toHaveLength(2);
    expect(container.querySelector('table tbody tr')).toHaveTextContent('DEGRADED');
    expect(container.querySelector('button[aria-expanded="false"]')).not.toBeNull();
    expect(container.textContent).not.toContain('内部推理不应混入正文');
    expect(container.textContent).not.toContain('"claims"');
    expect([...container.querySelectorAll('button')]
      .some(button => /确认并入账|确认保存|执行交易/.test(button.textContent || ''))).toBe(false);
  });
});
