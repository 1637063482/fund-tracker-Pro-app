// LLM 全工具定义、handler 与 Provider 暴露契约回归测试
import { describe, expect, it } from 'vitest';

// ---
import { GeminiAdapter } from '../utils/ai/adapters/gemini';
import { OpenAIAdapter } from '../utils/ai/adapters/openai';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { ToolRegistry, resolveToolExposure } from '../utils/ai/tools/registry';

const ALL_SEARCH_SETTINGS = Object.freeze({
  serperApiKey: 'serper-fixture',
  tavilyApiKey: 'tavily-fixture',
  exaApiKey: 'exa-fixture',
});

// 这是 Unit A 冻结的 27 项工具清单；分类与审计矩阵同步维护在 LLM_TOOL_EVIDENCE_AUDIT.md。
const TOOL_CONTRACTS = [
  { name: 'get_realtime_fund_data', category: '净值行情' },
  { name: 'get_batch_fund_data', category: '净值行情' },
  { name: 'get_fund_comparison', category: '净值行情' },
  { name: 'get_fund_history_data', category: '净值行情' },
  { name: 'get_market_historical_intraday', category: '净值行情' },
  { name: 'get_financial_news', category: '资讯搜索' },
  { name: 'search_fund_products', category: '资讯搜索' },
  { name: 'google_macro_search', category: '资讯搜索' },
  { name: 'tavily_news_search', category: '资讯搜索' },
  { name: 'exa_research', category: '资讯搜索' },
  { name: 'get_market_opportunities', category: '市场机会池' },
  { name: 'upsert_market_opportunities', category: '市场机会池' },
  { name: 'update_ledger', category: '实体操作' },
  { name: 'manage_plan_todo', category: '实体操作' },
  { name: 'update_decision_memo', category: '实体操作' },
  { name: 'generate_trend_chart', category: '可视化与计算' },
  { name: 'execute_javascript', category: '可视化与计算' },
  { name: 'get_fund_transaction_history', category: '交易流水' },
  { name: 'get_index_valuation', category: '宏观与估值' },
  { name: 'get_cross_asset_data', category: '宏观与估值' },
  { name: 'get_bond_market_data', category: '宏观与估值' },
  { name: 'get_macro_data', category: '宏观与估值' },
  { name: 'get_fund_risk_metrics', category: '风险指标' },
  { name: 'get_recent_scores', category: '打分存储' },
  { name: 'store_scoring_snapshot', category: '打分存储' },
  { name: 'get_market_microstructure', category: '深度微观结构' },
  { name: 'get_archive_market_history', category: 'Archive V2 历史查询' },
];

const EXPECTED_TOOL_NAMES = TOOL_CONTRACTS.map(tool => tool.name);
const WEB_TOOL_NAMES = new Set([
  'get_financial_news',
  'search_fund_products',
  'google_macro_search',
  'tavily_news_search',
  'exa_research',
]);
const KEY_BACKED_TOOL_NAMES = new Set([
  'search_fund_products',
  'google_macro_search',
  'tavily_news_search',
  'exa_research',
]);

const namesOf = definitions => definitions.map(tool => tool.function.name);
const definitionByName = (definitions, name) => definitions.find(tool => tool.function.name === name);

const adapterContext = (toolRegistry, targetModel = 'fixture-model') => ({
  provider: { apiKey: 'fixture-key', targetModel, apiBase: 'https://compat.example/v1' },
  settings: {},
  systemPrompt: 'system',
  stateWrapper: 'state',
  history: [],
  toolRegistry,
});

const fullRegistry = (provider = 'openai') => new ToolRegistry(ALL_SEARCH_SETTINGS, {
  provider,
  targetModel: provider === 'gemini' ? 'gemini-2.5-pro' : 'fixture-model',
  useWebSearch: true,
});

describe('LLM 全工具静态契约基线', () => {
  it('freezes the complete definition and handler name sets without relying on counts alone', () => {
    const definitions = defineTools(ALL_SEARCH_SETTINGS);

    expect(namesOf(definitions)).toEqual(EXPECTED_TOOL_NAMES);
    expect(new Set(namesOf(definitions)).size).toBe(EXPECTED_TOOL_NAMES.length);
    expect([...HANDLER_MAP.keys()].sort()).toEqual([...EXPECTED_TOOL_NAMES].sort());
    expect(HANDLER_MAP.size).toBe(EXPECTED_TOOL_NAMES.length);
  });

  it.each(TOOL_CONTRACTS.map(contract => [contract.name, contract]))(
    '逐工具 %s 均有定义、分类和可执行 handler',
    (name, contract) => {
      const definition = definitionByName(defineTools(ALL_SEARCH_SETTINGS), name);

      expect(contract.category).toBeTruthy();
      expect(definition).toMatchObject({
        type: 'function',
        function: { name, parameters: { type: 'object' } },
      });
      expect(definition.function.description).toEqual(expect.any(String));
      expect(typeof HANDLER_MAP.get(name)).toBe('function');
      expect(fullRegistry().has(name)).toBe(true);
      expect(fullRegistry().getPromptCapabilityNotice()).toContain(name);
    },
  );

  it.each(['openai', 'deepseek', 'siliconflow'])(
    'OpenAI-compatible provider %s 逐工具暴露同一套全量 definitions',
    provider => {
      const registry = fullRegistry(provider);
      const definitions = registry.getDefinitions();
      const request = new OpenAIAdapter(provider).buildRequest(adapterContext(registry));

      expect(namesOf(definitions)).toEqual(EXPECTED_TOOL_NAMES);
      expect(namesOf(request.body.tools)).toEqual(EXPECTED_TOOL_NAMES);
      EXPECTED_TOOL_NAMES.forEach(name => {
        expect(definitionByName(request.body.tools, name)).toEqual(definitionByName(definitions, name));
      });
    },
  );

  it('Gemini 逐工具转换为 functionDeclarations，且不丢失参数合同', () => {
    const registry = fullRegistry('gemini');
    const definitions = registry.getDefinitions();
    const request = new GeminiAdapter().buildRequest(adapterContext(registry, 'gemini-2.5-pro'));
    const declarations = request.body.tools.flatMap(tool => tool.functionDeclarations || []);

    expect(namesOf(definitions)).toEqual(EXPECTED_TOOL_NAMES);
    expect(declarations.map(tool => tool.name)).toEqual(EXPECTED_TOOL_NAMES);
    EXPECTED_TOOL_NAMES.forEach(name => {
      const source = definitionByName(definitions, name).function;
      const declaration = declarations.find(tool => tool.name === name);
      expect(declaration).toMatchObject({
        name,
        description: source.description,
        parameters: source.parameters,
      });
    });
    expect(JSON.stringify(declarations)).not.toContain('additionalProperties');
  });

  it('full capability notice does not apply an allowlist to the complete tool set', () => {
    const registry = fullRegistry();
    const notice = registry.getPromptCapabilityNotice();

    EXPECTED_TOOL_NAMES.forEach(name => expect(notice).toContain(name));
    expect(registry.getDefinitions()).toHaveLength(EXPECTED_TOOL_NAMES.length);
  });
});

describe('LLM 工具暴露过滤契约', () => {
  it('turns off all web functions while retaining every non-web tool by name', () => {
    const registry = new ToolRegistry(ALL_SEARCH_SETTINGS, {
      provider: 'deepseek',
      targetModel: 'deepseek-chat',
      useWebSearch: false,
    });
    const expected = EXPECTED_TOOL_NAMES.filter(name => !WEB_TOOL_NAMES.has(name));

    expect(resolveToolExposure(ALL_SEARCH_SETTINGS, {
      provider: 'deepseek', targetModel: 'deepseek-chat', useWebSearch: false,
    })).toEqual({ mode: 'FUNCTION_TOOLS_ONLY', allowWebFunctions: false, builtInSearch: false });
    expect(namesOf(registry.getDefinitions())).toEqual(expected);
    EXPECTED_TOOL_NAMES.forEach(name => expect(registry.has(name)).toBe(expected.includes(name)));
  });

  it('removes only key-backed search definitions when their credentials are absent', () => {
    const registry = new ToolRegistry({}, {
      provider: 'openai',
      targetModel: 'gpt-fixture',
      useWebSearch: true,
    });
    const expected = EXPECTED_TOOL_NAMES.filter(name => !KEY_BACKED_TOOL_NAMES.has(name));

    expect(namesOf(registry.getDefinitions())).toEqual(expected);
    expect(registry.has('get_financial_news')).toBe(true);
    KEY_BACKED_TOOL_NAMES.forEach(name => expect(registry.has(name)).toBe(false));
  });

  it('does not combine Gemini 2.x built-in search with function tools without an external search key', () => {
    const registry = new ToolRegistry({}, {
      provider: 'gemini',
      targetModel: 'gemini-2.5-pro',
      useWebSearch: true,
    });
    const request = new GeminiAdapter().buildRequest(adapterContext(registry, 'gemini-2.5-pro'));

    expect(registry.getExposure()).toEqual({
      mode: 'FUNCTION_TOOLS_ONLY',
      allowWebFunctions: false,
      builtInSearch: false,
      searchReason: 'GEMINI_COMBINATION_UNAVAILABLE',
    });
    expect(namesOf(registry.getDefinitions())).toEqual(
      EXPECTED_TOOL_NAMES.filter(name => !WEB_TOOL_NAMES.has(name)),
    );
    expect(request.body.tools).not.toContainEqual({ googleSearch: {} });
  });

  it('uses Gemini 3 built-in search and retains available function tools without external keys', () => {
    const registry = new ToolRegistry({}, {
      provider: 'gemini',
      targetModel: 'gemini-3-pro',
      useWebSearch: true,
    });
    const request = new GeminiAdapter().buildRequest(adapterContext(registry, 'gemini-3-pro'));

    expect(registry.getExposure()).toEqual({ mode: 'COMBINED_SEARCH', allowWebFunctions: true, builtInSearch: true });
    expect(namesOf(registry.getDefinitions())).toEqual(
      EXPECTED_TOOL_NAMES.filter(name => !KEY_BACKED_TOOL_NAMES.has(name)),
    );
    expect(request.body.tools).toContainEqual({ googleSearch: {} });
  });
});
