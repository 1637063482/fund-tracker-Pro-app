// Provider 工具能力策略测试
import { describe, expect, it } from 'vitest';
import { GeminiAdapter } from '../utils/ai/adapters/gemini';
import { OpenAIAdapter } from '../utils/ai/adapters/openai';
import { ToolRegistry } from '../utils/ai/tools/registry';

const namesOf = registry => registry.getDefinitions().map(tool => tool.function.name);

describe('provider tool capability policy', () => {
  it.each(['openai', 'deepseek', 'siliconflow'])(
    'does not expose web-search functions to %s when user search is off',
    provider => {
      const registry = new ToolRegistry({ serperApiKey: 's', tavilyApiKey: 't', exaApiKey: 'e' }, {
        provider,
        targetModel: 'model',
        useWebSearch: false,
      });

      expect(namesOf(registry)).not.toEqual(expect.arrayContaining([
        'get_financial_news',
        'search_fund_products',
        'google_macro_search',
        'tavily_news_search',
        'exa_research',
      ]));
      expect(registry.has('google_macro_search')).toBe(false);
      expect(registry.getPromptCapabilityNotice()).not.toContain('google_macro_search');
    },
  );

  it('uses the same filtered definitions for OpenAI-compatible providers', () => {
    const settings = { serperApiKey: 's', tavilyApiKey: 't', exaApiKey: 'e' };
    const buildNames = provider => {
      const registry = new ToolRegistry(settings, { provider, targetModel: 'model', useWebSearch: false });
      const request = new OpenAIAdapter(provider).buildRequest({
        provider: { apiKey: 'k', targetModel: 'model' },
        settings: {}, systemPrompt: 'system', stateWrapper: 'state', history: [], toolRegistry: registry,
      });
      return request.body.tools.map(tool => tool.function.name);
    };

    expect(buildNames('deepseek')).toEqual(buildNames('openai'));
    expect(buildNames('siliconflow')).toEqual(buildNames('openai'));
  });

  it('preserves core Gemini function tools when built-in search cannot be combined', () => {
    const registry = new ToolRegistry({}, {
      provider: 'gemini',
      targetModel: 'gemini-2.5-pro',
      useWebSearch: true,
    });
    const request = new GeminiAdapter().buildRequest({
      provider: { apiKey: 'k', targetModel: 'gemini-2.5-pro' },
      settings: {}, systemPrompt: 'system', stateWrapper: 'state', history: [], toolRegistry: registry,
      useWebSearch: true,
    });

    expect(registry.getExposure()).toMatchObject({
      mode: 'FUNCTION_TOOLS_ONLY',
      builtInSearch: false,
      searchReason: 'GEMINI_COMBINATION_UNAVAILABLE',
    });
    expect(namesOf(registry)).toContain('get_realtime_fund_data');
    expect(namesOf(registry)).toContain('update_ledger');
    expect(request.body.tools).toContainEqual(expect.objectContaining({ functionDeclarations: expect.any(Array) }));
    expect(request.body.tools).not.toContainEqual({ googleSearch: {} });
    expect(registry.getPromptCapabilityNotice()).toContain('GEMINI_COMBINATION_UNAVAILABLE');
  });

  it('does not expose Gemini built-in or function search tools when user search is off', () => {
    const registry = new ToolRegistry({ serperApiKey: 's' }, {
      provider: 'gemini', targetModel: 'gemini-3-pro', useWebSearch: false,
    });
    const request = new GeminiAdapter().buildRequest({
      provider: { apiKey: 'k', targetModel: 'gemini-3-pro' },
      settings: {}, systemPrompt: 'system', stateWrapper: 'state', history: [], toolRegistry: registry,
      useWebSearch: false,
    });

    expect(request.body.tools).not.toContainEqual({ googleSearch: {} });
    expect(namesOf(registry)).not.toContain('google_macro_search');
  });

  it('requires the corresponding configured key for key-backed search functions', () => {
    const registry = new ToolRegistry({}, { provider: 'openai', targetModel: 'gpt', useWebSearch: true });
    expect(namesOf(registry)).not.toEqual(expect.arrayContaining([
      'search_fund_products', 'google_macro_search', 'tavily_news_search', 'exa_research',
    ]));
    expect(namesOf(registry)).toContain('get_financial_news');
  });
});
