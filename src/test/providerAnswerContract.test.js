// Provider answer-contract adapter 公共边界测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { GeminiAdapter } from '../utils/ai/adapters/gemini';
import { OpenAIAdapter } from '../utils/ai/adapters/openai';
import { buildAnswerContractSchema } from '../utils/ai/answer-contract';
import { createStructuredEvidence } from '../utils/ai/evidence/tool-result';
import { runChatPipeline } from '../utils/ai/pipelines/chat-pipeline';

const contract = {
  content: '完整回答：当前证据只支持条件式观察。',
  claims: [{
    id: 'claim-market-1',
    text: '当前证据只支持条件式观察。',
    kind: 'INFERENCE',
    evidenceRefs: [{ callId: 'market-call-1', domain: 'market', status: 'READY' }],
    uncertainty: 'MEDIUM',
  }],
  proposedActions: [],
};

const context = overrides => ({
  provider: { apiKey: 'fixture-key', targetModel: 'fixture-model', ...overrides?.provider },
  settings: {},
  systemPrompt: 'system',
  stateWrapper: 'state',
  history: [],
  toolRegistry: {
    getDefinitions: () => [{
      type: 'function',
      function: {
        name: 'get_market_data',
        description: 'fixture',
        parameters: { type: 'object', properties: {} },
      },
    }],
    ...overrides?.toolRegistry,
  },
  ...overrides,
});

const openAiData = value => ({
  choices: [{ message: { role: 'assistant', content: value } }],
});

const geminiData = value => ({
  candidates: [{ content: { role: 'model', parts: [{ text: value }] } }],
});

describe('provider answer-contract adapter boundary', () => {
  it('requests strict JSON schema for OpenAI and JSON object fallback for compatible providers', () => {
    const openAi = new OpenAIAdapter('openai').buildRequest(context());
    const deepSeek = new OpenAIAdapter('deepseek').buildRequest(context({ provider: { targetModel: 'deepseek-chat' } }));
    const siliconFlow = new OpenAIAdapter('siliconflow').buildRequest(context({ provider: { targetModel: 'Qwen' } }));
    const custom = new OpenAIAdapter('openai').buildRequest(context({ provider: { apiBase: 'https://compat.example/v1' } }));

    expect(openAi.body.response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'investment_answer_contract',
        strict: true,
        schema: buildAnswerContractSchema('openai'),
      },
    });
    expect(openAi.body.response_format.json_schema.schema.required)
      .toEqual(Object.keys(openAi.body.response_format.json_schema.schema.properties));
    expect(openAi.body.response_format.json_schema.schema.properties.claims.items.required)
      .toEqual(Object.keys(openAi.body.response_format.json_schema.schema.properties.claims.items.properties));
    expect(openAi.body.response_format.json_schema.schema.properties.evidenceStatus.enum)
      .toContain('UNASSESSED');
    expect(deepSeek.body).not.toHaveProperty('response_format');
    expect(siliconFlow.body.response_format).toEqual({ type: 'json_object' });
    expect(custom.body.response_format).toEqual({ type: 'json_object' });
    expect(openAi.body.tools).toHaveLength(1);
    expect(deepSeek.body.tools).toHaveLength(1);
  });

  it('requests Gemini JSON schema without additionalProperties', () => {
    const request = new GeminiAdapter().buildRequest(context({
      provider: { targetModel: 'gemini-2.5-pro' },
    }));

    expect(request.body.generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      responseSchema: buildAnswerContractSchema('gemini'),
    });
    expect(JSON.stringify(request.body.generationConfig.responseSchema)).not.toContain('additionalProperties');
    expect(request.body.generationConfig.responseSchema.properties.evidenceStatus.enum)
      .toContain('UNASSESSED');
    expect(request.body.generationConfig.responseSchema.properties.claims.items.properties.kind.enum)
      .toEqual(expect.arrayContaining(['FACT', 'INFERENCE', 'SCENARIO', 'RECOMMENDATION']));
    expect(request.body.tools).toHaveLength(1);
  });

  it('recovers multiline Markdown but does not trust a malformed contract tail', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const content = [
      '## 本周市场判断',
      '',
      '结论：呈"指数箱体+高低切换"而非普涨。',
      '',
      '- If-Then：若上证回踩 3860-3890 且量能收缩，则继续观察。',
    ].join('\n');
    const raw = `{"content":"${content}","claims":[{"id":"claim-1","text":"箱体震荡","kind":"INFERENCE","evidenceRefs":[{"callId":"call-1","status":"READY"}],"uncertainty":"MEDIUM"}],"proposedActions":[{"id":"action-1","type":"TODO","action":"继续观察","sourceClaimIds":["claim-1"],"requiresConfirmation":true}]}`;
    const data = openAiData(raw);

    expect(adapter.parseText(data)).toBe(content);
    expect(adapter.parseText(data)).not.toContain('{"content"');
    expect(adapter.parseText(data)).not.toContain('"claims"');
    const parsed = adapter.parseAnswerContract(data);

    expect(parsed).toMatchObject({
      content,
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNSUPPORTED',
      actionStatus: 'NONE',
    });
    expect(parsed.content).not.toContain('{"content"');
  });

  it('hides a malformed Gemini contract while marking it unsupported', () => {
    const adapter = new GeminiAdapter();
    const raw = '{"content":"incomplete","claims":[';
    const data = geminiData(raw);
    const text = adapter.parseText(data);

    expect(text).toBe('【安全提示】模型返回的回答格式不完整，已隐藏未确认内容，请重试。');
    expect(text).not.toContain(raw);
    expect(text).not.toContain('claims');
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: text,
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNSUPPORTED',
      actionStatus: 'NONE',
    });
  });

  it.each([
    ['openai', new OpenAIAdapter('openai'), openAiData],
    ['deepseek', new OpenAIAdapter('deepseek'), openAiData],
    ['siliconflow', new OpenAIAdapter('siliconflow'), openAiData],
    ['gemini', new GeminiAdapter(), geminiData],
  ])('parses a legal %s contract without exposing raw JSON', (_name, adapter, makeData) => {
    const data = makeData(JSON.stringify(contract));

    expect(adapter.parseText(data)).toBe(contract.content);
    expect(adapter.parseText(data)).not.toContain('claims');
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: contract.content,
      claims: [expect.objectContaining({ id: 'claim-market-1', supportStatus: 'SUPPORTED' })],
      proposedActions: [],
    });
  });

  it('keeps ordinary DeepSeek Markdown visible through the pipeline without a contract envelope', async () => {
    const adapter = new OpenAIAdapter('deepseek');
    const markdown = [
      '## 本周市场判断',
      '',
      '结论：当前证据只支持条件式观察。',
      '',
      '| 维度 | 状态 |',
      '| --- | --- |',
      '| 趋势 | DEGRADED |',
    ].join('\n');
    adapter.executeOnce = vi.fn(async () => openAiData(markdown));

    const result = await runChatPipeline(adapter, {
      ...context({ provider: { targetModel: 'deepseek-v4-pro' } }),
      settings: { maxToolLoops: 1 },
      toolRegistry: {
        getDefinitions: () => [],
        executeAll: vi.fn(),
      },
    });

    expect(result.text).toBe(markdown);
    expect(result.text).not.toContain('claims');
    expect(result.answerContract).toMatchObject({
      content: markdown,
      evidenceStatus: 'UNASSESSED',
      proposedActions: [],
    });
  });

  it('keeps valid content from a partial contract while clearing untrusted claims and actions', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const content = '## 合法正文\n\n当前只保留条件式观察。';
    const data = openAiData(JSON.stringify({
      content,
      claims: [{ id: 'untrusted-claim', text: '不应被采用' }],
    }));

    const text = adapter.parseText(data);
    const parsed = adapter.parseAnswerContract(data);

    expect(text).toBe(content);
    expect(text).not.toContain('{"content"');
    expect(parsed).toMatchObject({
      content,
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNASSESSED',
      actionStatus: 'NONE',
    });
  });

  it('marks an empty structured shell as unassessed content-only output', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const content = '## 空结构壳\n\n正文完整，但没有可审计主张。';
    const data = openAiData(JSON.stringify({ content, claims: [], proposedActions: [] }));

    expect(adapter.parseText(data)).toBe(content);
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content,
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNASSESSED',
      actionStatus: 'NONE',
    });
  });

  it('keeps Gemini content-only payloads unassessed without exposing contract fields', () => {
    const adapter = new GeminiAdapter();
    const content = '## Gemini 正文\n\n仅保留未审计的条件式观察。';
    const data = geminiData(JSON.stringify({ content, proposedActions: 'incomplete' }));

    expect(adapter.parseText(data)).toBe(content);
    expect(adapter.parseText(data)).not.toContain('{"content"');
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content,
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNASSESSED',
      actionStatus: 'NONE',
    });
  });

  it('marks ordinary Markdown as unassessed after a tool loop with READY evidence', async () => {
    const adapter = new OpenAIAdapter('deepseek');
    const markdown = '## 工具证据支持的普通 Markdown\n\n结论仍未逐条声明。';
    const toolCallResponse = {
      choices: [{ message: {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'market-call-1',
          type: 'function',
          function: { name: 'get_market_data', arguments: '{}' },
        }],
      } }],
    };
    adapter.executeOnce = vi.fn()
      .mockResolvedValueOnce(toolCallResponse)
      .mockResolvedValueOnce(openAiData(markdown));

    const executeAll = vi.fn(async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'ready market output', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY',
          source: 'fixture market',
          provenance: 'TEST',
          fetchedAt: '2026-08-29T07:00:00.000Z',
          observedAt: '2026-08-29T06:59:00.000Z',
          rawOrDerived: 'RAW',
          reason: null,
          data: { value: 1 },
          evidenceType: 'TEXT',
          qualityFlags: [],
        })],
      });
    });

    const result = await runChatPipeline(adapter, {
      ...context({ provider: { targetModel: 'deepseek-v4-pro' } }),
      settings: { maxToolLoops: 2 },
      toolRegistry: { getDefinitions: () => [], executeAll },
    });

    expect(executeAll).toHaveBeenCalledTimes(1);
    expect(result.text).toBe(markdown);
    expect(result.answerContract).toMatchObject({
      content: markdown,
      claims: [],
      evidenceStatus: 'UNASSESSED',
      proposedActions: [],
    });
  });

  it('normalizes string evidence references before auditing claims', () => {
    const adapter = new OpenAIAdapter('openai');
    const data = openAiData(JSON.stringify({
      ...contract,
      claims: [{ ...contract.claims[0], evidenceRefs: ['call_00_x'] }],
    }));

    const parsed = adapter.parseAnswerContract(data);

    expect(parsed.claims[0]).toMatchObject({
      supportStatus: 'SUPPORTED',
      evidenceRefs: [{ callId: 'call_00_x', status: 'READY', requiredFor: [] }],
    });
  });

  it('recovers a bounded contract whose content contains raw JSON control characters', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const raw = ['{"content":"## 结论', '市场处于震荡。","claims":[],"proposedActions":[]}'].join('\n');
    const data = openAiData(raw);

    expect(adapter.parseText(data)).toBe('## 结论\n市场处于震荡。');
    expect(adapter.parseText(data)).not.toMatch(/^\s*\{\s*"content"/);
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: '## 结论\n市场处于震荡。',
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNASSESSED',
      actionStatus: 'NONE',
    });
  });

  it('keeps safely recovered content-only contracts unassessed', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const raw = ['{"content":"## 内容优先', '当前只保留条件式观察。"}'].join('\n');
    const data = openAiData(raw);

    expect(adapter.parseText(data)).toBe('## 内容优先\n当前只保留条件式观察。');
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: '## 内容优先\n当前只保留条件式观察。',
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNASSESSED',
      actionStatus: 'NONE',
    });
  });

  it('recovers complete Markdown content when the answer-contract tail is truncated', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const content = '## Market view\n\n| Signal | Value |\n| --- | --- |\n| Trend | Observe |';
    const raw = `{"content":"${content}","claims":[{"id":"claim-1","text":"truncated`;
    const data = openAiData(raw);

    expect(adapter.parseText(data)).toBe(content);
    expect(adapter.parseText(data)).not.toContain('{"content"');
    expect(adapter.parseText(data)).not.toContain('claims');
    expect(adapter.parseText(data)).not.toContain('proposedActions');
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content,
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNSUPPORTED',
    });
  });

  it('does not mistake ordinary text mentioning contract fields for recovered content', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const text = 'Ordinary Markdown mentions content, claims, and proposedActions without being a JSON contract.';
    const data = openAiData(text);

    expect(adapter.parseText(data)).toBe(text);
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: text,
      evidenceStatus: 'UNASSESSED',
      proposedActions: [],
    });
  });

  it('does not repair controls outside strings or admit actions from an untrusted payload', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const raw = `{"content":"正文","claims":[]${String.fromCharCode(1)},"proposedActions":[{"type":"LEDGER","sourceClaimIds":["claim-1"]}]}`;
    const parsed = adapter.parseAnswerContract(openAiData(raw));
    const text = adapter.parseText(openAiData(raw));

    expect(text).toBe('【安全提示】模型返回的回答格式不完整，已隐藏未确认内容，请重试。');
    expect(text).not.toContain(raw);
    expect(text).not.toContain('claims');
    expect(text).not.toContain('proposedActions');
    expect(parsed.content).toBe(text);
    expect(parsed.proposedActions).toEqual([]);
    expect(parsed.evidenceStatus).toBe('UNSUPPORTED');
  });

  it.each([
    ['openai', new OpenAIAdapter('openai'), openAiData],
    ['deepseek', new OpenAIAdapter('deepseek'), openAiData],
    ['siliconflow', new OpenAIAdapter('siliconflow'), openAiData],
    ['gemini', new GeminiAdapter(), geminiData],
  ])('preserves ordinary %s Markdown as UNASSESSED', (_name, adapter, makeData) => {
    const text = '普通 Markdown：不建议把缺失证据写成确定事实。';
    const data = makeData(text);

    expect(adapter.parseText(data)).toBe(text);
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: text,
      evidenceStatus: 'UNASSESSED',
      proposedActions: [],
    });
  });

  it('keeps a valid content-only payload when contract fields are missing', () => {
    const adapter = new OpenAIAdapter('openai');
    const raw = '{"content":"不完整合同","claims":[]}';
    const data = openAiData(raw);
    const text = adapter.parseText(data);

    expect(text).toBe('不完整合同');
    expect(text).not.toContain(raw);
    expect(text).not.toContain('claims');
    expect(text).not.toContain('proposedActions');
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: '不完整合同',
      evidenceStatus: 'UNASSESSED',
      proposedActions: [],
    });
  });

  it('hides a DeepSeek contract truncated by finish_reason length when content cannot be recovered', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const raw = '{"content":"不完整正文';
    const data = {
      ...openAiData(raw),
      choices: [{ ...openAiData(raw).choices[0], finish_reason: 'length' }],
    };
    const text = adapter.parseText(data);

    expect(text).toBe('【安全提示】模型返回的回答格式不完整，已隐藏未确认内容，请重试。');
    expect(text).not.toContain(raw);
    expect(text).not.toContain('claims');
    expect(text).not.toContain('proposedActions');
    expect(adapter.parseAnswerContract(data)).toMatchObject({
      content: text,
      evidenceStatus: 'UNSUPPORTED',
      proposedActions: [],
    });
  });

  it('keeps structured output constraints and tool loop compatibility at the pipeline seam', async () => {
    const adapter = new OpenAIAdapter('openai');
    const requestBodies = [];
    adapter.executeOnce = vi.fn(async request => {
      requestBodies.push(request.body);
      return openAiData(JSON.stringify(contract));
    });

    const result = await runChatPipeline(adapter, {
      ...context(),
      settings: { maxToolLoops: 1 },
      toolRegistry: {
        getDefinitions: () => [],
        executeAll: vi.fn(),
      },
    });

    expect(result.text).toBe(contract.content);
    expect(result.answerContract.claims[0]).toMatchObject({
      id: 'claim-market-1',
      supportStatus: 'UNSUPPORTED',
      evidenceRefs: [expect.objectContaining({ callId: 'market-call-1' })],
    });
    expect(result.text).not.toContain('"claims"');
    expect(requestBodies[0].response_format.type).toBe('json_schema');
  });

  it('keeps a Gemini-shaped contract visible through the pipeline seam', async () => {
    const adapter = new GeminiAdapter();
    const requestBodies = [];
    adapter.executeOnce = vi.fn(async request => {
      requestBodies.push(request.body);
      return geminiData(JSON.stringify(contract));
    });

    const result = await runChatPipeline(adapter, {
      ...context({ provider: { targetModel: 'gemini-2.5-pro' } }),
      settings: { maxToolLoops: 1 },
      toolRegistry: {
        getDefinitions: () => [],
        executeAll: vi.fn(),
      },
    });

    expect(result.text).toBe(contract.content);
    expect(result.answerContract).toMatchObject({
      content: contract.content,
      claims: [expect.objectContaining({ id: 'claim-market-1', supportStatus: 'UNSUPPORTED' })],
    });
    expect(requestBodies[0].generationConfig.responseMimeType).toBe('application/json');
  });

  it('appends the previous assistant response and completion instruction for OpenAI-compatible requests', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const request = adapter.buildRequest(context());
    const previous = openAiData('浅正文');

    adapter.appendCompletionRequest(request.body, previous, '请补全现有分析。');

    expect(request.body.messages.at(-2)).toMatchObject({ role: 'assistant', content: '浅正文' });
    expect(request.body.messages.at(-1)).toEqual({ role: 'user', content: '请补全现有分析。' });
  });

  it('appends the previous model response and completion instruction for Gemini requests', () => {
    const adapter = new GeminiAdapter();
    const request = adapter.buildRequest(context({ provider: { targetModel: 'gemini-2.5-pro' } }));
    const previous = geminiData('浅正文');

    adapter.appendCompletionRequest(request.body, previous, '请补全现有分析。');

    expect(request.body.contents.at(-2)).toEqual({
      role: 'model',
      parts: [{ text: '浅正文' }],
    });
    expect(request.body.contents.at(-1)).toEqual({
      role: 'user',
      parts: [{ text: '请补全现有分析。' }],
    });
  });
});
