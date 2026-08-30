// 普通 PortfolioChat 运行时合同：公开入口到 provider、工具证据与终局文本
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';

// ---
import { chatWithPortfolioAI } from '../utils/ai/core';
import { AnswerContractStatus } from '../components/Chat/PortfolioChat';
import { buildAutomaticRecordFailureNotice } from '../components/Chat/actionHandlers';

const MARKET_SNAPSHOT_TEXT = [
  '【STRUCTURED_MARKET_SNAPSHOT】',
  'status=READY source=fixture-market observedAt=2026-08-20T07:00:00.000Z',
  '【STRUCTURED_EVIDENCE_ENVELOPES】[{"status":"READY","source":"fixture-market"}]',
].join('\n');

const portfolioStats = {
  computedFundsWithMetrics: [{
    fundCode: '000001',
    name: '验收基金',
    currentValue: 110,
    profit: 10,
    netInvested: 100,
    totalInvested: 100,
    shares: 10,
    xirr: 0.1,
    isArchived: false,
    transactions: [{ type: 'buy', date: '2026-08-01', amountRaw: '100', amount: 100, shares: 10 }],
  }],
  totalCurrentValue: 110,
  totalProfit: 10,
  overallXirr: 0.1,
  overallSimpleReturn: 0.1,
  alpha: 0,
  deviationAmount: 0,
};

const providerResponse = (body) => ({
  ok: true,
  json: async () => body,
});

const createRuntimeDeps = () => ({
  fetchQuantitativeSnapshot: vi.fn(async () => ({
    text: MARKET_SNAPSHOT_TEXT,
    marketText: MARKET_SNAPSHOT_TEXT,
    datasets: { market: { status: 'READY' } },
    evidence: [{ status: 'READY', data: { dataset: 'marketAvailability' } }],
  })),
  persistQuantitativeSnapshot: vi.fn(async () => undefined),
  fetchOvernightMarketEvidence: vi.fn(async () => ({ lines: [], evidence: [] })),
});

const providerCases = [
  {
    name: 'Gemini',
    id: 'gemini',
    callId: 'gemini-call-1',
    settings: { aiProvider: 'gemini', geminiApiKey: 'fixture-key', geminiModel: 'gemini-2.5-pro', maxToolLoops: 2 },
  },
  {
    name: 'DeepSeek',
    id: 'deepseek',
    callId: 'deepseek-call-1',
    settings: { aiProvider: 'deepseek', deepseekApiKey: 'fixture-key', deepseekModel: 'fixture-model', maxToolLoops: 2 },
  },
  {
    name: 'SiliconFlow',
    id: 'siliconflow',
    callId: 'siliconflow-call-1',
    settings: { aiProvider: 'siliconflow', siliconflowApiKey: 'fixture-key', siliconflowModel: 'fixture-model', maxToolLoops: 2 },
  },
  {
    name: 'custom OpenAI-compatible',
    id: 'custom_fixture',
    callId: 'custom-call-1',
    settings: {
      aiProvider: 'custom_fixture',
      customAiProviders: [{
        id: 'custom_fixture', key: 'fixture-key', model: 'fixture-model', apiBase: 'http://localhost:4321/v1',
      }],
      maxToolLoops: 2,
    },
  },
];

const createProviderToolResponse = ({ id, gemini, name = 'get_fund_transaction_history', args = { fundCode: '000001' } }) => gemini
  ? {
    candidates: [{ content: {
      role: 'model',
      parts: [{ functionCall: {
        id,
        name,
        args,
      } }],
    } }],
  }
  : {
    choices: [{ message: {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id,
        type: 'function',
        function: {
          name,
          arguments: JSON.stringify(args),
        },
      }],
    } }],
  };

const createProviderFinalResponse = ({ id, gemini }) => gemini
  ? { candidates: [{ content: { role: 'model', parts: [{ text: `${id} final answer` }] } }] }
  : { choices: [{ message: { role: 'assistant', content: `${id} final answer` } }] };

const runProviderChat = async ({ providerCase, marketData = 'FETCH_NOW', runtimeDeps = null, initialResponse, finalResponse, settingsOverrides = {}, statuses = [] }) => {
  const providerRequests = [];
  const isGemini = providerCase.id === 'gemini';
  const fetchMock = vi.fn(async (url, options) => {
    const stringUrl = String(url);
    if (stringUrl.includes('/chat/completions') || stringUrl.includes(':generateContent')) {
      providerRequests.push({ url, body: JSON.parse(options.body) });
      return providerResponse(providerRequests.length === 1 ? initialResponse : finalResponse);
    }
    if (stringUrl.includes('/api/market-microstructure')) {
      return providerResponse({ overall_signal: 'FIXTURE_SIGNAL' });
    }
    throw new Error(`unexpected external request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  const result = await chatWithPortfolioAI(
    { ...providerCase.settings, ...settingsOverrides },
    portfolioStats,
    [],
    '请读取验收基金交易流水',
    marketData,
    false,
    [],
    [],
    status => statuses.push(status),
    null,
    { testRuntimeDeps: runtimeDeps },
  );
  return { result, providerRequests, runtimeDeps, isGemini, statuses };
};

describe('PortfolioChat runtime acceptance', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns an automatic market-record persistence failure into a visible reply boundary', () => {
    const notice = buildAutomaticRecordFailureNotice(new Error('firestore unavailable'));

    expect(notice).toContain('市场复核历史写入失败');
    expect(notice).toContain('firestore unavailable');
  });

  it('shows answer mode and evidence status without replacing the full answer body', () => {
    render(createElement(AnswerContractStatus, { answerContract: {
      answerMode: 'SCENARIO_ONLY',
      evidenceStatus: 'MIXED',
      claims: [{ supportStatus: 'UNSUPPORTED' }],
    } }));

    expect(screen.getByRole('status', { name: '回答模式与证据状态' })).toHaveTextContent('回答模式：SCENARIO_ONLY');
    expect(screen.getByRole('status', { name: '回答模式与证据状态' })).toHaveTextContent('证据状态：MIXED');
    expect(screen.getByRole('status', { name: '回答模式与证据状态' })).toHaveTextContent('未支持主张：1/1');
  });

  it('explains that ordinary Markdown has not received claim-level evidence audit', () => {
    render(createElement(AnswerContractStatus, { answerContract: {
      answerMode: 'GENERIC',
      evidenceStatus: 'UNASSESSED',
      claims: [],
    } }));

    expect(screen.getByRole('status', { name: '回答模式与证据状态' }))
      .toHaveTextContent('未完成逐条主张审计（UNASSESSED，不代表证据否定）');
  });

  it('does not let a public caller override runtime dependencies', async () => {
    const trustedRuntimeDeps = createRuntimeDeps();
    const publicRuntimeDeps = {
      fetchQuantitativeSnapshot: vi.fn(async () => ({
        text: 'UNTRUSTED_RUNTIME_DEPS',
        marketText: 'UNTRUSTED_RUNTIME_DEPS',
        datasets: { market: { status: 'READY' } },
      })),
      persistQuantitativeSnapshot: vi.fn(async () => undefined),
      fetchOvernightMarketEvidence: vi.fn(async () => ({ lines: [], evidence: [] })),
    };
    const providerRequests = [];
    const fetchMock = vi.fn(async (url, options) => {
      if (String(url).includes('/chat/completions')) {
        providerRequests.push({ url, body: JSON.parse(options.body) });
        return providerResponse({ choices: [{ message: { role: 'assistant', content: 'fixture final answer' } }] });
      }
      throw new Error(`unexpected external request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      '请读取验收基金交易流水',
      'FETCH_NOW',
      false,
      [],
      [],
      null,
      null,
      { runtimeDeps: publicRuntimeDeps, testRuntimeDeps: trustedRuntimeDeps },
    );

    expect(result).toMatchObject({ type: 'ANSWER', text: 'fixture final answer' });
    expect(trustedRuntimeDeps.fetchQuantitativeSnapshot).toHaveBeenCalledOnce();
    expect(publicRuntimeDeps.fetchQuantitativeSnapshot).not.toHaveBeenCalled();
    expect(providerRequests[0].body.messages.at(-1).content).toContain('fixture-market');
    expect(providerRequests[0].body.messages.at(-1).content).not.toContain('UNTRUSTED_RUNTIME_DEPS');
  });

  it('passes a radar snapshot through the public chat entry and completes a real tool loop', async () => {
    const runtimeDeps = createRuntimeDeps();
    const providerRequests = [];
    const fetchMock = vi.fn(async (url, options) => {
      if (String(url).includes('/chat/completions')) {
        providerRequests.push({ url, body: JSON.parse(options.body) });
        return providerResponse(providerRequests.length === 1
          ? {
            choices: [{ message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'openai-call-1',
                type: 'function',
                function: {
                  name: 'get_fund_transaction_history',
                  arguments: JSON.stringify({ fundCode: '000001' }),
                },
              }],
            } }],
          }
          : { choices: [{ message: { role: 'assistant', content: 'fixture final answer' } }] });
      }
      throw new Error(`unexpected external request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      '请读取验收基金交易流水',
      'FETCH_NOW',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({ type: 'ANSWER', text: 'fixture final answer' });
    expect(runtimeDeps.fetchQuantitativeSnapshot).toHaveBeenCalledOnce();
    expect(providerRequests).toHaveLength(2);
    expect(providerRequests[0].body.messages.at(-1).content).toContain('STRUCTURED_MARKET_SNAPSHOT');
    expect(providerRequests[0].body.messages.at(-1).content).toContain('RADAR_PREFETCH_STATUS=READY');
    expect(providerRequests[0].body.messages.at(-1).content).toContain('RADAR_EVIDENCE_STATUS=READY');
    expect(providerRequests[1].body.messages).toContainEqual(expect.objectContaining({
      role: 'tool',
      tool_call_id: 'openai-call-1',
    }));
  });

  it('returns the structured answer contract through the public chat entry', async () => {
    const runtimeDeps = createRuntimeDeps();
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/chat/completions')) {
        return providerResponse({
          choices: [{ message: {
            role: 'assistant',
            content: '完整回答：不建议买入1000元。',
            answerContract: {
              content: '完整回答：不建议买入1000元。',
              claims: [{
                id: 'claim-1',
                text: '当前证据只支持条件式观察。',
                kind: 'RECOMMENDATION',
                evidenceRefs: [{ callId: 'market-call-1', domain: 'market', status: 'MISSING' }],
                invalidators: ['行情源恢复后重新复核'],
              }],
              proposedActions: [],
            },
          } }],
        });
      }
      throw new Error(`unexpected external request: ${url}`);
    }));

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      '请给出条件式分析',
      'FETCH_NOW',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({
      type: 'ANSWER',
      text: '完整回答：不建议买入1000元。',
      answerContract: expect.objectContaining({
        claims: [expect.objectContaining({ supportStatus: 'UNSUPPORTED' })],
      }),
    });
  });

  it('returns reasoning separately from the persisted answer content', async () => {
    const runtimeDeps = createRuntimeDeps();
    const reasoning = '<img src=x onerror=alert(1)>\n<script>alert("x")</script>\nPRIVATE_REASONING_FROM_PROVIDER';
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/chat/completions')) {
        return providerResponse({
          choices: [{ message: {
            role: 'assistant',
            content: 'Public answer from provider',
            reasoning_content: reasoning,
          } }],
        });
      }
      throw new Error(`unexpected external request: ${url}`);
    }));

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      'Separate the answer and reasoning',
      'RADAR_OFF',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({
      type: 'ANSWER',
      text: 'Public answer from provider',
      content: 'Public answer from provider',
      reasoning,
    });
    expect(result.text).not.toContain(reasoning);
    expect(result.content).not.toContain(reasoning);
    expect(result.text).not.toContain('<img');
    expect(result.text).not.toContain('<script>');
    expect(result.text).not.toContain('<div>');
    expect(result.text).not.toContain('<br/>');
    expect(result.text).not.toContain('### 🧠');
  });

  it('returns an ANSWER envelope when a provider contract has no claims or actions', async () => {
    const runtimeDeps = createRuntimeDeps();
    const content = '证据不足时保留完整的条件式分析，不生成持久化动作。';
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/chat/completions')) {
        return providerResponse({
          choices: [{ message: {
            role: 'assistant',
            content: JSON.stringify({
              content,
              claims: [],
              proposedActions: [],
              evidenceStatus: 'UNSUPPORTED',
            }),
          } }],
        });
      }
      throw new Error(`unexpected external request: ${url}`);
    }));

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      '请给出证据不足时的分析',
      'RADAR_OFF',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({
      type: 'ANSWER',
      text: content,
      answerContract: expect.objectContaining({
        content,
        claims: [],
        proposedActions: [],
        evidenceStatus: 'UNSUPPORTED',
      }),
    });
  });

  it('does not claim a READY radar injection when the prefetched market snapshot is missing', async () => {
    const runtimeDeps = {
      fetchQuantitativeSnapshot: vi.fn(async () => ({
        status: 'READY',
        text: 'status=MISSING source=fixture-market',
        marketText: 'status=MISSING source=fixture-market',
        datasets: {},
      })),
      persistQuantitativeSnapshot: vi.fn(async () => undefined),
      fetchOvernightMarketEvidence: vi.fn(async () => ({ lines: [], evidence: [] })),
    };
    const providerRequests = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (String(url).includes('/chat/completions')) {
        providerRequests.push({ url, body: JSON.parse(options.body) });
        return providerResponse({ choices: [{ message: { content: 'fixture final answer' } }] });
      }
      throw new Error(`unexpected external request: ${url}`);
    }));

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      'market data check',
      'FETCH_NOW',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({ type: 'ANSWER', text: 'fixture final answer' });
    expect(providerRequests[0].body.messages.at(-1).content).toContain('RADAR_PREFETCH_STATUS=MISSING');
    expect(providerRequests[0].body.messages.at(-1).content).not.toContain('RADAR_READY_INJECTION');
  });

  it('does not claim a READY radar injection when the market envelope is degraded', async () => {
    const runtimeDeps = {
      fetchQuantitativeSnapshot: vi.fn(async () => ({
        status: 'READY',
        text: 'status=READY source=fixture-market',
        marketText: 'status=READY source=fixture-market',
        datasets: { market: { status: 'READY' } },
        evidence: [{ status: 'DEGRADED', data: { dataset: 'marketAvailability' } }],
      })),
      persistQuantitativeSnapshot: vi.fn(async () => undefined),
      fetchOvernightMarketEvidence: vi.fn(async () => ({ lines: [], evidence: [] })),
    };
    const providerRequests = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (String(url).includes('/chat/completions')) {
        providerRequests.push({ url, body: JSON.parse(options.body) });
        return providerResponse({ choices: [{ message: { content: 'fixture final answer' } }] });
      }
      throw new Error(`unexpected external request: ${url}`);
    }));

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      'market data check',
      'FETCH_NOW',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({ type: 'ANSWER', text: 'fixture final answer' });
    expect(providerRequests[0].body.messages.at(-1).content).toContain('RADAR_PREFETCH_STATUS=DEGRADED');
    expect(providerRequests[0].body.messages.at(-1).content).not.toContain('RADAR_READY_INJECTION');
  });

  it('does not claim a READY radar injection when only a degraded market child is present', async () => {
    const runtimeDeps = {
      fetchQuantitativeSnapshot: vi.fn(async () => ({
        status: 'READY',
        text: 'status=READY source=fixture-market-child',
        marketText: 'status=READY source=fixture-market-child',
        datasets: { market: { status: 'READY' } },
        evidence: [{ status: 'DEGRADED', data: { dataset: 'marketQuote' } }],
      })),
      persistQuantitativeSnapshot: vi.fn(async () => undefined),
      fetchOvernightMarketEvidence: vi.fn(async () => ({ lines: [], evidence: [] })),
    };
    const providerRequests = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (String(url).includes('/chat/completions')) {
        providerRequests.push({ url, body: JSON.parse(options.body) });
        return providerResponse({ choices: [{ message: { content: 'fixture final answer' } }] });
      }
      throw new Error(`unexpected external request: ${url}`);
    }));

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      'market data check',
      'FETCH_NOW',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({ type: 'ANSWER', text: 'fixture final answer' });
    expect(providerRequests[0].body.messages.at(-1).content).toContain('RADAR_PREFETCH_STATUS=DEGRADED');
    expect(providerRequests[0].body.messages.at(-1).content).not.toContain('RADAR_READY_INJECTION');
  });

  it('does not claim a radar injection when the radar switch is disabled', async () => {
    const runtimeDeps = {
      fetchQuantitativeSnapshot: vi.fn(async () => { throw new Error('radar must remain disabled'); }),
      persistQuantitativeSnapshot: vi.fn(async () => undefined),
      fetchOvernightMarketEvidence: vi.fn(async () => ({ lines: [], evidence: [] })),
    };
    const providerRequests = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (String(url).includes('/chat/completions')) {
        providerRequests.push({ url, body: JSON.parse(options.body) });
        return providerResponse({ choices: [{ message: { content: 'fixture final answer' } }] });
      }
      throw new Error(`unexpected external request: ${url}`);
    }));

    const result = await chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'fixture-key', openaiModel: 'fixture-model', maxToolLoops: 2 },
      portfolioStats,
      [],
      'market data check',
      'RADAR_OFF',
      false,
      [],
      [],
      null,
      null,
      { testRuntimeDeps: runtimeDeps },
    );

    expect(result).toMatchObject({ type: 'ANSWER', text: 'fixture final answer' });
    expect(runtimeDeps.fetchQuantitativeSnapshot).not.toHaveBeenCalled();
    expect(providerRequests[0].body.messages.at(-1).content).not.toContain('RADAR_READY_INJECTION');
    expect(providerRequests[0].body.messages.at(-1).content).toContain('RADAR_PREFETCH_STATUS=DISABLED');
    expect(providerRequests[0].body.messages.at(-1).content).toContain('RADAR_EVIDENCE_STATUS=MISSING');
  });

  it.each(providerCases)('$name completes a tool call, evidence rehydration, and final text', async (providerCase) => {
    const runtimeDeps = createRuntimeDeps();
    const isGemini = providerCase.id === 'gemini';
    const { result, providerRequests } = await runProviderChat({
      providerCase,
      runtimeDeps,
      initialResponse: createProviderToolResponse({ id: providerCase.callId, gemini: isGemini }),
      finalResponse: createProviderFinalResponse({ id: providerCase.id, gemini: isGemini }),
    });

    expect(result).toMatchObject({ type: 'ANSWER', text: `${providerCase.id} final answer` });
    expect(providerRequests).toHaveLength(2);
    const stateText = isGemini
      ? providerRequests[0].body.contents.at(-1).parts[0].text
      : providerRequests[0].body.messages.at(-1).content;
    expect(stateText).toContain('STRUCTURED_MARKET_SNAPSHOT');

    if (isGemini) {
      const functionResponse = providerRequests[1].body.contents.at(-1).parts[0].functionResponse;
      expect(functionResponse).toMatchObject({ id: providerCase.callId, name: 'get_fund_transaction_history' });
      expect(functionResponse.response).toMatchObject({
        call: { id: providerCase.callId, name: 'get_fund_transaction_history' },
        status: 'READY',
      });
      expect(functionResponse.response.evidence[0].status).toBe('READY');
    } else {
      const toolMessage = providerRequests[1].body.messages.find(message => message.role === 'tool');
      const payload = JSON.parse(toolMessage.content);
      expect(toolMessage.tool_call_id).toBe(providerCase.callId);
      expect(payload).toMatchObject({
        call: { id: providerCase.callId, name: 'get_fund_transaction_history' },
        status: 'READY',
      });
      expect(payload.evidence[0].status).toBe('READY');
    }
  });

  it.each(providerCases)('$name preserves a normal answer when an unrelated tool result is MISSING', async (providerCase) => {
    const statuses = [];
    const isGemini = providerCase.id === 'gemini';
    const { result, providerRequests } = await runProviderChat({
      providerCase,
      marketData: '【纯净模式】',
      statuses,
      initialResponse: createProviderToolResponse({
        id: `${providerCase.callId}-missing`,
        gemini: isGemini,
        args: { fundCode: '999999' },
      }),
      finalResponse: createProviderFinalResponse({ id: `${providerCase.id}-missing`, gemini: isGemini }),
    });

    expect(result.type).toBe('ANSWER');
    expect(result.text).toContain(`${providerCase.id}-missing final answer`);
    expect(result.text).toContain('数据边界');
    expect(result.text).toContain('MISSING_FUND_LEDGER');
    expect(result.text).not.toMatch(/ACTION_REQUIRED/);
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'NORMAL_COMPLETION' });
    const callId = `${providerCase.callId}-missing`;
    if (isGemini) {
      const payload = providerRequests[1].body.contents.at(-1).parts[0].functionResponse.response;
      expect(payload).toMatchObject({ call: { id: callId }, status: 'DEGRADED' });
      expect(payload.evidence[0].status).toBe('MISSING');
    } else {
      const toolMessage = providerRequests[1].body.messages.find(message => message.role === 'tool');
      const payload = JSON.parse(toolMessage.content);
      expect(toolMessage.tool_call_id).toBe(callId);
      expect(payload).toMatchObject({ call: { id: callId }, status: 'DEGRADED' });
      expect(payload.evidence[0].status).toBe('MISSING');
    }
  });

  it.each(providerCases)('$name preserves a normal answer when an unrelated tool result is DEGRADED', async (providerCase) => {
    const statuses = [];
    const isGemini = providerCase.id === 'gemini';
    const { result, providerRequests } = await runProviderChat({
      providerCase,
      marketData: '【纯净模式】',
      statuses,
      settingsOverrides: { cfWorkerUrl: 'https://fixture-worker.example', cfWorkerSecret: 'fixture-secret' },
      initialResponse: createProviderToolResponse({
        id: `${providerCase.callId}-degraded`,
        gemini: isGemini,
        name: 'get_market_microstructure',
        args: {},
      }),
      finalResponse: createProviderFinalResponse({ id: `${providerCase.id}-degraded`, gemini: isGemini }),
    });

    expect(result.type).toBe('ANSWER');
    expect(result.text).toContain(`${providerCase.id}-degraded final answer`);
    expect(result.text).toContain('数据边界');
    expect(result.text).toContain('MISSING_SOURCE_OBSERVED_AT_AND_REPLAY_CONTRACT');
    expect(result.text).not.toMatch(/ACTION_REQUIRED/);
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'NORMAL_COMPLETION' });
    const callId = `${providerCase.callId}-degraded`;
    if (isGemini) {
      const payload = providerRequests[1].body.contents.at(-1).parts[0].functionResponse.response;
      expect(payload).toMatchObject({ call: { id: callId }, status: 'DEGRADED' });
      expect(payload.evidence[0].status).toBe('DEGRADED');
    } else {
      const toolMessage = providerRequests[1].body.messages.find(message => message.role === 'tool');
      const payload = JSON.parse(toolMessage.content);
      expect(toolMessage.tool_call_id).toBe(callId);
      expect(payload).toMatchObject({ call: { id: callId }, status: 'DEGRADED' });
      expect(payload.evidence[0].status).toBe('DEGRADED');
    }
  });
});
