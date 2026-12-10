// 单次分析 dispatch 回归测试
import { afterEach, describe, expect, it, vi } from 'vitest';
import { orchestratorChat } from '../utils/ai/orchestrator';
import { executeAIRequest } from '../utils/ai/providers/shared';

vi.mock('../config/featureFlags', () => ({
  ENABLE_AI_ANALYSIS_REGENERATION: true,
  assertAiAnalysisEnabled: vi.fn(),
}));

const analysisInput = {
  analysisMode: true,
  analysisSystem: 'system contract',
  analysisPrompt: 'user contract',
  newMessage: 'user contract',
};

const response = data => ({
  ok: true,
  status: 200,
  json: async () => data,
});

const runAnalysis = (settings, overrides = {}) => orchestratorChat({
  ...analysisInput,
  settings: {
    temperature: 0.2,
    topP: 0.3,
    maxOutputTokens: 256,
    ...settings,
  },
  ...overrides,
});

describe('analysis single-shot dispatch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('dispatches analysis through the adapter pipeline instead of a missing sendMessage method', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'analysis response' } }] }),
    }));

    await expect(runAnalysis({
      aiProvider: 'openai',
      openaiApiKey: 'test-key',
      openaiModel: 'gpt-test',
    })).resolves.toBe('analysis response');
  });

  it.each([
    {
      label: 'OpenAI',
      settings: { aiProvider: 'openai', openaiApiKey: 'open-key', openaiModel: 'gpt-test' },
      apiKey: 'open-key',
      url: 'https://api.openai.com/v1/chat/completions',
    },
    {
      label: 'DeepSeek',
      settings: { aiProvider: 'deepseek', deepseekApiKey: 'deep-key', deepseekModel: 'deep-test' },
      apiKey: 'deep-key',
      url: 'https://api.deepseek.com/chat/completions',
    },
    {
      label: 'SiliconFlow',
      settings: { aiProvider: 'siliconflow', siliconflowApiKey: 'silicon-key', siliconflowModel: 'silicon-test' },
      apiKey: 'silicon-key',
      url: 'https://api.siliconflow.cn/v1/chat/completions',
    },
    {
      label: 'custom OpenAI-compatible provider',
      settings: {
        aiProvider: 'custom_local',
        customAiProviders: [{ id: 'custom_local', key: 'custom-key', model: 'custom-test', apiBase: 'https://llm.example/v1/' }],
      },
      apiKey: 'custom-key',
      url: 'https://llm.example/v1/chat/completions',
    },
  ])('$label builds a layered OpenAI-compatible single-shot request', async ({ settings, apiKey, url }) => {
    const fetchSpy = vi.fn().mockResolvedValue(response({ choices: [{ message: { content: 'analysis response' } }] }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(runAnalysis(settings)).resolves.toBe('analysis response');

    const [requestUrl, requestOptions] = fetchSpy.mock.calls[0];
    const body = JSON.parse(requestOptions.body);
    expect(requestUrl).toBe(url);
    expect(requestOptions.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    });
    expect(body).toMatchObject({
      model: expect.any(String),
      temperature: 0.2,
      top_p: 0.3,
      max_tokens: 256,
    });
    const expectedSystem = settings.aiProvider === 'deepseek'
      ? expect.stringContaining('本轮最终回答必须直接输出完整')
      : 'system contract';
    expect(body.messages).toEqual([
      { role: 'system', content: expectedSystem },
      { role: 'user', content: 'user contract' },
    ]);
  });

  it('builds a Gemini single-shot request with system/user separation and no search when disabled', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(response({
      candidates: [{ content: { parts: [{ text: 'gemini response' }] } }],
    }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(runAnalysis({
      aiProvider: 'gemini',
      geminiApiKey: 'gem-key',
      geminiModel: 'gem-test',
    }, { useWebSearch: false })).resolves.toBe('gemini response');

    const [requestUrl, requestOptions] = fetchSpy.mock.calls[0];
    const body = JSON.parse(requestOptions.body);
    expect(requestUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models/gem-test:generateContent?key=gem-key');
    expect(requestOptions.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'system contract' }] });
    expect(body.contents).toEqual([{ parts: [{ text: 'user contract' }] }]);
    expect(body.tools).toEqual([]);
    expect(body.generationConfig).toMatchObject({ temperature: 0.2, topP: 0.3, maxOutputTokens: 256 });
  });

  it('never enables Gemini native search for single-shot analysis even when requested', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(response({
      candidates: [{ content: { parts: [{ text: 'searched response' }] } }],
    }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(runAnalysis({
      aiProvider: 'gemini',
      geminiApiKey: 'gem-key',
      geminiModel: 'gem-test',
    }, { useWebSearch: true })).resolves.toBe('searched response');

    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.tools).toEqual([]);
  });

  it('defaults analysis single-shot dispatch to no web search', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(response({
      candidates: [{ content: { parts: [{ text: 'fixed snapshot response' }] } }],
    }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(runAnalysis({
      aiProvider: 'gemini',
      geminiApiKey: 'gem-key',
      geminiModel: 'gem-test',
    })).resolves.toBe('fixed snapshot response');

    expect(JSON.parse(fetchSpy.mock.calls[0][1].body).tools).toEqual([]);
  });

  it('drops provider reasoning from the legacy single-shot answer while preserving visible text', async () => {
    const reasoning = '<img src=x onerror=alert(1)>\n<script>alert("x")</script>\nline two';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      choices: [{ message: { reasoning_content: reasoning, content: 'final response' } }],
    })));

    const result = await runAnalysis({
      aiProvider: 'deepseek',
      deepseekApiKey: 'deep-key',
      deepseekModel: 'deep-test',
    });

    expect(result).toBe('final response');
    expect(result).not.toContain(reasoning);
    expect(result).not.toContain('<img');
    expect(result).not.toContain('<script>');
    expect(result).not.toContain('<div>');
    expect(result).not.toContain('<br/>');
    expect(result).not.toContain('### 🧠');
  });

  it('normalizes provider API errors without exposing an API key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'invalid key for secret-key' } }),
    }));

    const error = await runAnalysis({
      aiProvider: 'openai',
      openaiApiKey: 'secret-key',
      openaiModel: 'gpt-test',
    }).catch(value => value);

    expect(error).toMatchObject({ provider: 'openai', stage: 'execute', code: 'AI_PROVIDER_ERROR' });
    expect(error.message).toContain('invalid key');
    expect(error.message).not.toContain('secret-key');
  });

  it('normalizes missing provider configuration at the public boundary', async () => {
    const error = await runAnalysis({
      aiProvider: 'openai',
      openaiApiKey: '',
      openaiModel: 'gpt-test',
    }).catch(value => value);

    expect(error).toMatchObject({ provider: 'openai', stage: 'config', code: 'AI_CONFIGURATION_ERROR' });
    expect(error.message).not.toContain('undefined');
  });

  it.each([
    {
      label: 'API base',
      provider: { id: 'custom_missing_base', key: 'custom-secret', model: 'custom-model', apiBase: '' },
      expectedMessage: 'API 端点',
    },
    {
      label: 'model',
      provider: { id: 'custom_missing_model', key: 'custom-secret', model: '', apiBase: 'https://llm.example/v1' },
      expectedMessage: '模型',
    },
    {
      label: 'HTTPS endpoint',
      provider: { id: 'custom_http', key: 'custom-secret', model: 'custom-model', apiBase: 'http://llm.example/v1' },
      expectedMessage: 'HTTPS',
    },
  ])('rejects a custom provider missing a safe $label before dispatch', async ({ provider, expectedMessage }) => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const error = await runAnalysis({
      aiProvider: provider.id,
      customAiProviders: [provider],
    }).catch(value => value);

    expect(error).toMatchObject({ provider: 'openai', stage: 'config', code: 'AI_CONFIGURATION_ERROR' });
    expect(error.message).toContain(expectedMessage);
    expect(error.message).not.toContain('custom-secret');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('normalizes empty responses and cancellation at the public dispatch boundary', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ choices: [{ message: { content: '' } }] })));
    const emptyError = await runAnalysis({
      aiProvider: 'openai',
      openaiApiKey: 'secret-key',
      openaiModel: 'gpt-test',
    }).catch(value => value);
    expect(emptyError).toMatchObject({ provider: 'openai', stage: 'parse', code: 'AI_EMPTY_RESPONSE' });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    const cancelledError = await runAnalysis({
      aiProvider: 'openai',
      openaiApiKey: 'secret-key',
      openaiModel: 'gpt-test',
    }, { signal: new AbortController().signal }).catch(value => value);
    expect(cancelledError).toMatchObject({ provider: 'openai', stage: 'execute', code: 'AI_REQUEST_CANCELLED' });
  });
});

describe('legacy shared single-shot helper', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns only provider content when reasoning_content contains markup or newlines', async () => {
    const reasoning = '<img src=x onerror=alert(1)>\n<script>alert("x")</script>\nline two';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      choices: [{ message: { reasoning_content: reasoning, content: 'shared visible answer' } }],
    })));

    const result = await executeAIRequest(
      { reasoningEffort: 'high', maxOutputTokens: 256 },
      'deepseek',
      'deep-key',
      'deep-model',
      'prompt',
      0.2,
      0.3,
    );

    expect(result).toBe('shared visible answer');
    expect(result).not.toContain(reasoning);
    expect(result).not.toContain('<img');
    expect(result).not.toContain('<script>');
    expect(result).not.toContain('<div>');
    expect(result).not.toContain('<br/>');
    expect(result).not.toContain('### 🧠');
  });
});
