// OpenAI 兼容适配器响应处理与 DeepSeek 工具续轮回归测试
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIAdapter } from '../utils/ai/adapters/openai';
import { ToolResultChannel } from '../utils/ai/tools/channel';
import { createStructuredEvidence } from '../utils/ai/evidence/tool-result';

const makeResponse = ({ status = 200, body = '', contentType = 'application/json' } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers({ 'content-type': contentType }),
  text: vi.fn().mockResolvedValue(body),
});

const request = () => new OpenAIAdapter('deepseek').buildRequest({
  provider: { apiKey: 'secret-key', targetModel: 'deepseek-chat' },
  settings: {},
  systemPrompt: 'system',
  stateWrapper: 'state',
  history: [],
  toolRegistry: { getDefinitions: () => [] },
});

const validResponseBody = JSON.stringify({
  choices: [{ message: { role: 'assistant', content: 'ok' } }],
});

describe('OpenAI-compatible adapter response handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports safe HTTP diagnostics for a final non-JSON 502 response without echoing body or key', async () => {
    const body = '<html>gateway failure: secret-key</html>';
    const fetchSpy = vi.fn().mockImplementation(() => Promise.resolve(makeResponse({
      status: 502,
      body,
      contentType: 'text/html; charset=utf-8',
    })));
    vi.stubGlobal('fetch', fetchSpy);

    const error = await new OpenAIAdapter('deepseek').executeOnce(request()).catch(value => value);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(error).toMatchObject({
      provider: 'deepseek',
      stage: 'execute',
      code: 'AI_INVALID_RESPONSE',
      status: 502,
      contentType: 'text/html; charset=utf-8',
      bodyLength: body.length,
    });
    expect(error.message).toContain('HTTP 502');
    expect(error.message).toContain('text/html; charset=utf-8');
    expect(error.message).toContain(`body length: ${body.length}`);
    expect(error.message).not.toContain(body);
    expect(error.message).not.toContain('secret-key');
  });

  it.each([
    ['empty', ''],
    ['truncated JSON', '{"choices":['],
  ])('retries one successful %s response and accepts valid JSON on the second attempt', async (_label, body) => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(makeResponse({ body, contentType: 'application/json' }))
      .mockResolvedValueOnce(makeResponse({ body: validResponseBody }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(new OpenAIAdapter('deepseek').executeOnce(request())).resolves.toEqual(JSON.parse(validResponseBody));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it.each([429, 500, 503])('retries HTTP %s once and accepts valid JSON on the second attempt', async status => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(makeResponse({
        status,
        body: JSON.stringify({ error: { message: 'temporary provider failure' } }),
      }))
      .mockResolvedValueOnce(makeResponse({ body: validResponseBody }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(new OpenAIAdapter('deepseek').executeOnce(request())).resolves.toEqual(JSON.parse(validResponseBody));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('preserves a parseable provider error after the single recoverable retry', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(makeResponse({
        status: 503,
        body: JSON.stringify({ error: { message: 'temporary provider failure' } }),
      }))
      .mockResolvedValueOnce(makeResponse({
        status: 503,
        body: JSON.stringify({ error: { message: 'provider rejected request' } }),
      }));
    vi.stubGlobal('fetch', fetchSpy);

    const error = await new OpenAIAdapter('deepseek').executeOnce(request()).catch(value => value);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(error).toMatchObject({ provider: 'deepseek', stage: 'execute', code: 'AI_PROVIDER_ERROR' });
    expect(error.message).toContain('provider rejected request');
  });

  it('does not retry a non-recoverable provider error', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(makeResponse({
      status: 401,
      body: JSON.stringify({ error: { message: 'invalid key for secret-key' } }),
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const error = await new OpenAIAdapter('deepseek').executeOnce(request()).catch(value => value);

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(error).toMatchObject({ provider: 'deepseek', stage: 'execute', code: 'AI_PROVIDER_ERROR' });
    expect(error.message).toContain('invalid key');
    expect(error.message).not.toContain('secret-key');
  });

  it('does not retry AbortError', async () => {
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const fetchSpy = vi.fn().mockRejectedValue(abortError);
    vi.stubGlobal('fetch', fetchSpy);

    const error = await new OpenAIAdapter('deepseek').executeOnce(request()).catch(value => value);

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(error).toMatchObject({ provider: 'deepseek', stage: 'execute', code: 'AI_REQUEST_CANCELLED' });
  });
});

describe('DeepSeek reasoning content in tool loops', () => {
  it('keeps DeepSeek assistant reasoning_content while replaying the native tool-call protocol', () => {
    const adapter = new OpenAIAdapter('deepseek');
    const nextRequest = request();
    const responseMsg = {
      role: 'assistant',
      content: null,
      reasoning_content: 'reasoning must be returned with tool calls',
      tool_calls: [{
        id: 'call-1',
        type: 'function',
        function: { name: 'get_market_data', arguments: '{}' },
      }],
    };
    const channel = {
      getModelPayload: vi.fn(() => '{"ok":true}'),
    };

    adapter.applyToolResults(
      nextRequest.body,
      channel,
      { choices: [{ message: responseMsg }] },
    );

    expect(nextRequest.body.messages.at(-2)).toEqual(responseMsg);
    expect(nextRequest.body.messages.at(-2).reasoning_content)
      .toBe('reasoning must be returned with tool calls');
    expect(nextRequest.body.messages.at(-1)).toEqual({
      role: 'tool',
      tool_call_id: 'call-1',
      content: '{"ok":true}',
    });
  });

  it('keeps the assistant/tool protocol unchanged for the official OpenAI provider', () => {
    const adapter = new OpenAIAdapter('openai');
    const nextRequest = adapter.buildRequest({
      provider: { apiKey: 'secret-key', targetModel: 'gpt-test' },
      settings: {}, systemPrompt: 'system', stateWrapper: 'state', history: [],
      toolRegistry: { getDefinitions: () => [] },
    });
    const responseMsg = {
      role: 'assistant',
      content: null,
      reasoning_content: 'provider-specific reasoning',
      tool_calls: [{
        id: 'call-openai',
        type: 'function',
        function: { name: 'get_market_data', arguments: '{}' },
      }],
    };

    adapter.applyToolResults(
      nextRequest.body,
      { getModelPayload: vi.fn(() => '{"ok":true}') },
      { choices: [{ message: responseMsg }] },
    );

    expect(nextRequest.body.messages.at(-2)).toEqual(responseMsg);
    expect(nextRequest.body.messages.at(-1)).toEqual({
      role: 'tool', tool_call_id: 'call-openai', content: '{"ok":true}',
    });
  });

  it('compacts only DeepSeek evidence data and keeps it for other OpenAI-compatible providers', () => {
    const responseMsg = {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: 'call-evidence',
        type: 'function',
        function: { name: 'get_market_data', arguments: '{}' },
      }],
    };
    const data = { rawSeries: 'raw-series-payload-' + 'x'.repeat(4000) };
    const makeChannel = () => {
      const channel = new ToolResultChannel();
      channel.record('call-evidence', 'visible market summary', [], 'get_market_data', {
        completedAt: '2026-08-13T07:00:02.000Z',
        evidence: [createStructuredEvidence({
          status: 'READY', source: 'test', provenance: 'TEST',
          observedAt: '2026-08-13T07:00:00.000Z',
          effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
          fetchedAt: '2026-08-13T07:00:01.000Z', staleAfter: '2026-08-14T07:00:00.000Z',
          rawOrDerived: 'RAW', reason: null, data, evidenceType: 'TEXT', qualityFlags: [],
          entityRefs: ['sh000001'], fieldRefs: ['close'], requiredFor: ['market_review'],
        })],
      });
      return channel;
    };

    const deepSeekRequest = request();
    new OpenAIAdapter('deepseek').applyToolResults(
      deepSeekRequest.body, makeChannel(), { choices: [{ message: responseMsg }] },
    );
    const deepSeekPayload = JSON.parse(deepSeekRequest.body.messages.at(-1).content);
    expect(deepSeekRequest.body.messages.at(-2)).toEqual(responseMsg);
    expect(deepSeekPayload.displayText).toContain('visible market summary');
    expect(deepSeekPayload.evidence[0]).not.toHaveProperty('data');
    expect(deepSeekPayload.evidence[0]).toMatchObject({
      entityRefs: ['sh000001'],
      fieldRefs: ['close'],
      status: 'READY',
    });

    const openAiRequest = new OpenAIAdapter('openai').buildRequest({
      provider: { apiKey: 'secret-key', targetModel: 'gpt-test' },
      settings: {}, systemPrompt: 'system', stateWrapper: 'state', history: [],
      toolRegistry: { getDefinitions: () => [] },
    });
    new OpenAIAdapter('openai').applyToolResults(
      openAiRequest.body, makeChannel(), { choices: [{ message: responseMsg }] },
    );
    const openAiPayload = JSON.parse(openAiRequest.body.messages.at(-1).content);
    expect(openAiPayload.evidence[0].data).toEqual(data);
  });
});
