import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const exportRoot = join(repoRoot, 'dot-migration-export');
const out = relativePath => join(exportRoot, relativePath);
const writeText = async (relativePath, contents) => {
  await mkdir(dirname(out(relativePath)), { recursive: true });
  await writeFile(out(relativePath), contents, 'utf8');
};
const readSource = relativePath => readFile(join(repoRoot, relativePath), 'utf8');
const extractLines = (source, start, end) => source.split(/\r?\n/).slice(start - 1, end).join('\n');

const extractTemplateConstant = (source, name) => {
  const startMarker = `export const ${name} = \``;
  const start = source.indexOf(startMarker);
  if (start < 0) throw new Error(`Missing prompt constant ${name}`);
  const bodyStart = start + startMarker.length;
  const end = source.indexOf('\n`;', bodyStart);
  if (end < 0) throw new Error(`Unterminated prompt constant ${name}`);
  return source.slice(bodyStart, end);
};

const promptSourceFiles = [
  'src/utils/ai/prompts/system.js',
  'src/utils/ai/prompts/wrapper.js',
  'src/utils/ai/prompts/analysis.js',
  'src/utils/ai/prompts/inspection.js',
  'src/utils/ai/prompts/modules.js',
  'src/utils/ai/prompts/index.js',
  'src/utils/ai/market-policy.js',
  'src/utils/ai/market-decision-mode.js',
  'src/utils/ai/answer-contract.js',
  'src/utils/ai/context-manager.js',
  'src/utils/ai/context/history.js',
  'src/utils/ai/precompute.js',
  'src/utils/ai/core.js',
];

const toolKeySettings = {
  serperApiKey: 'REDACTED_AUDIT_PLACEHOLDER',
  tavilyApiKey: 'REDACTED_AUDIT_PLACEHOLDER',
  exaApiKey: 'REDACTED_AUDIT_PLACEHOLDER',
};
const scenarios = [
  { id: 'web_off', settings: { aiProvider: 'openai', maxToolLoops: 6 }, capability: { provider: 'openai', targetModel: 'gpt-audit', useWebSearch: false } },
  { id: 'openai_web_on', settings: { ...toolKeySettings, aiProvider: 'openai' }, capability: { provider: 'openai', targetModel: 'gpt-audit', useWebSearch: true } },
  { id: 'gemini_25_no_keys', settings: { aiProvider: 'gemini' }, capability: { provider: 'gemini', targetModel: 'gemini-2.5-pro', useWebSearch: true } },
  { id: 'gemini_25_with_keys', settings: { ...toolKeySettings, aiProvider: 'gemini' }, capability: { provider: 'gemini', targetModel: 'gemini-2.5-pro', useWebSearch: true } },
  { id: 'gemini_3_no_keys', settings: { aiProvider: 'gemini' }, capability: { provider: 'gemini', targetModel: 'gemini-3-pro-preview', useWebSearch: true } },
];

const vite = await createServer({
  configFile: join(repoRoot, 'vite.config.js'),
  server: { middlewareMode: true },
  appType: 'custom',
});

try {
  const load = path => vite.ssrLoadModule(path);
  const [definitionsModule, registryModule, handlersModule, promptModule, inspectionModule, marketDecisionModule] = await Promise.all([
    load('/src/utils/ai/tools-definitions.js'),
    load('/src/utils/ai/tools/registry.js'),
    load('/src/utils/ai/tools/handlers.js'),
    load('/src/utils/ai/prompts/system.js'),
    load('/src/utils/ai/prompts/inspection.js'),
    load('/src/utils/ai/market-decision-mode.js'),
  ]);

  const baselineToolSchemas = definitionsModule.defineTools({});
  const toolSchemas = definitionsModule.defineTools(toolKeySettings);
  const toolNames = toolSchemas.map(item => item.function.name);
  const missingHandlers = toolNames.filter(name => !handlersModule.HANDLER_MAP.has(name));
  const unadvertisedHandlers = [...handlersModule.HANDLER_MAP.keys()].filter(name => !toolNames.includes(name));
  const exposureScenarios = scenarios.map(({ id, settings, capability }) => {
    const registry = new registryModule.ToolRegistry(settings, capability);
    const definitions = registry.getDefinitions();
    return {
      id,
      exposure: registry.getExposure(),
      availableTools: definitions.map(item => item.function.name),
      capabilityNotice: registry.getPromptCapabilityNotice(),
      definitions,
    };
  });

  const systemSource = await readSource('src/utils/ai/prompts/system.js');
  const legacyScoring = extractTemplateConstant(systemSource, 'LEGACY_SCORING_SYSTEM');
  const legacyInspection = extractTemplateConstant(systemSource, 'LEGACY_INSPECTION_ROUTINE');
  const coreSource = await readSource('src/utils/ai/core.js');
  const analysisSystemStrings = [...coreSource.matchAll(/const analysisSystem = '([^']+)';/g)].map(match => match[1]);
  if (analysisSystemStrings.length !== 2) throw new Error('Expected separate single-fund and portfolio analysis system strings');

  for (const sourceFile of promptSourceFiles) {
    const destination = sourceFile
      .replace(/^src\/utils\/ai\/prompts\//, 'prompts/active/source/')
      .replace(/^src\/utils\/ai\//, 'prompts/active/source/');
    await writeText(destination, await readSource(sourceFile));
  }

  const fileParserSource = await readSource('src/services/fileParser.js');
  const actionHandlersSource = await readSource('src/components/Chat/actionHandlers.js');
  const portfolioChatSource = await readSource('src/components/Chat/PortfolioChat.jsx');
  const orchestratorSource = await readSource('src/utils/ai/orchestrator.js');
  const uiFragments = [
    '# 精确源代码片段（保持源码原文）',
    '',
    '## src/services/fileParser.js:52-69 `extractionPrompt`',
    '```js',
    extractLines(fileParserSource, 52, 69),
    '```',
    '',
    '## src/components/Chat/PortfolioChat.jsx:402-422 周五巡检触发',
    '```js',
    extractLines(portfolioChatSource, 402, 422),
    '```',
    '',
    '## src/components/Chat/PortfolioChat.jsx:874-931 附件 OCR 与确认前中止 AI 对话',
    '```js',
    extractLines(portfolioChatSource, 874, 931),
    '```',
    '',
    '## src/components/Chat/PortfolioChat.jsx:936-940 雷达开关上下文片段',
    '```js',
    extractLines(portfolioChatSource, 936, 940),
    '```',
    '',
    '## src/components/Chat/actionHandlers.js:155-162 OCR 确认后的二次分析拼接',
    '```js',
    extractLines(actionHandlersSource, 155, 162),
    '```',
    '',
    '## src/utils/ai/orchestrator.js:534-542 雷达状态覆盖字符串',
    '```js',
    extractLines(orchestratorSource, 534, 542),
    '```',
    '',
  ].join('\n');
  await writeText('prompts/active/source/ui-file-prompt-fragments.md', uiFragments);

  await writeText('prompts/active/system-openai.txt', promptModule.buildProviderSystemPrompt('openai'));
  await writeText('prompts/active/system-deepseek.txt', promptModule.buildProviderSystemPrompt('deepseek'));
  await writeText('prompts/active/analysis-system-fund.txt', analysisSystemStrings[0]);
  await writeText('prompts/active/analysis-system-portfolio.txt', analysisSystemStrings[1]);
  await writeText('prompts/legacy/system-market-decision.txt', promptModule.buildMarketDecisionSystemPrompt());
  await writeText('prompts/active/inspection-user-prompt.txt', inspectionModule.buildInspectionPrompt());
  await writeText('prompts/legacy/system-scoring.txt', legacyScoring);
  await writeText('prompts/legacy/system-inspection-routine.txt', legacyInspection);
  await writeText('prompts/legacy/market-decision-completion-template.txt', marketDecisionModule.buildMarketDecisionCompletionPrompt(['{{missingSections}}']));
  await writeText('prompts/active/market-review-snapshot-completion-template.txt', marketDecisionModule.buildMarketReviewSnapshotCompletionPrompt([
    { callId: '{{callId}}', toolName: '{{toolName}}', status: '{{status}}' },
  ]));

  const writeToolMetadata = {
    update_ledger: {
      category: 'WRITE_PROPOSAL',
      handlerEffect: 'Returns ledger action cards; does not write the ledger during tool execution.',
      persistence: 'MANUAL_CONFIRMATION_REQUIRED',
      confirmation: 'PortfolioChat ActionCard confirm -> actionHandlers.handleLedgerTransaction',
      evidenceGate: 'Normal completion, known read call IDs, READY declared evidence, and at least one READY execution-grade fund NAV/batch/transaction-history read; rechecked by evaluateActionGate before persistence.',
    },
    manage_plan_todo: {
      category: 'WRITE_PROPOSAL',
      handlerEffect: 'Returns TODO action cards; does not write a todo during tool execution.',
      persistence: 'MANUAL_CONFIRMATION_REQUIRED',
      confirmation: 'PortfolioChat ActionCard confirm -> actionHandlers.handleTodoCRUD',
      evidenceGate: 'Read evidence references; READY_BACKED or limited DATA_GAP candidates; requiresConfirmation=true; rechecked by evaluateActionGate before persistence.',
    },
    update_decision_memo: {
      category: 'WRITE_PROPOSAL',
      handlerEffect: 'Returns memo action cards; does not write a memo during tool execution.',
      persistence: 'MANUAL_CONFIRMATION_REQUIRED',
      confirmation: 'PortfolioChat ActionCard confirm -> actionHandlers.handleMemoWrite',
      evidenceGate: 'Read evidence references; READY_BACKED or conditional DATA_GAP memo; requiresConfirmation=true; rechecked by evaluateActionGate before persistence.',
    },
    store_scoring_snapshot: {
      category: 'REVIEW_RECORD',
      handlerEffect: 'Returns score_record for the UI to persist after the pipeline result.',
      persistence: 'AUTOMATIC_AFTER_PIPELINE',
      confirmation: 'No ActionCard confirmation on normal PortfolioChat result; PortfolioChat.persistAutomaticMarketRecords -> handleScoreRecord.',
      evidenceGate: 'Pipeline converts non-READY referenced reads to DEGRADED_ATTEMPT; handleScoreRecord normalizes market permission, evidence timing and review transitions before write.',
    },
    upsert_market_opportunities: {
      category: 'MARKET_OPPORTUNITY_RECORD',
      handlerEffect: 'Returns market_opportunity_record for the UI to persist after the pipeline result.',
      persistence: 'AUTOMATIC_AFTER_PIPELINE',
      confirmation: 'No ActionCard confirmation on normal PortfolioChat result; PortfolioChat.persistAutomaticMarketRecords -> handleMarketOpportunityRecord.',
      evidenceGate: 'Pipeline checks the write tool action receipt; handler validates status, stable key and ENTERABLE target/permission. Source read evidenceRefs are not independently required by this path.',
    },
  };

  const readOnlyTools = new Set([
    'get_realtime_fund_data', 'get_batch_fund_data', 'get_fund_comparison', 'get_fund_history_data',
    'get_market_historical_intraday', 'get_financial_news', 'search_fund_products', 'google_macro_search',
    'tavily_news_search', 'exa_research', 'get_market_opportunities', 'get_fund_transaction_history',
    'get_index_valuation', 'get_cross_asset_data', 'get_bond_market_data', 'get_macro_data',
    'get_recent_scores', 'get_fund_risk_metrics', 'get_market_microstructure', 'get_archive_market_history',
  ]);
  const presentationAndCompute = new Set(['generate_trend_chart', 'execute_javascript']);
  const definitionsWithRuntimePermissions = toolSchemas.map(tool => {
    const name = tool.function.name;
    const metadata = writeToolMetadata[name];
    return {
      ...tool,
      runtimePermissions: {
        category: metadata?.category || (presentationAndCompute.has(name) ? 'PRESENTATION_OR_COMPUTATION' : (readOnlyTools.has(name) ? 'READ_ONLY_OR_EXTERNAL_LOOKUP' : 'READ_OR_DERIVED_RESULT')),
        handlerPresent: handlersModule.HANDLER_MAP.has(name),
        handlerEffect: metadata?.handlerEffect || (name === 'execute_javascript'
          ? 'Runs model-provided code in a Web Worker with a 5 second timeout; no explicit fetch/network denylist is visible in this handler.'
          : name === 'generate_trend_chart'
            ? 'Builds a QuickChart URL from supplied chart data and returns Markdown; client image loading can send chart data to QuickChart.'
            : 'Returns read/derived evidence; no business-data write in the tool handler.'),
        persistence: metadata?.persistence || 'NO_BUSINESS_DATA_WRITE_IN_HANDLER',
        confirmation: metadata?.confirmation || null,
        evidenceGate: metadata?.evidenceGate || null,
        readOnlyRequestExposure: 'NOT_REMOVED_FROM_TOOL_SCHEMA_BY_CONTEXT_ROUTER',
      },
    };
  });

  const catalog = {
    schemaVersion: 'ai-tool-catalog.v1',
    source: 'src/utils/ai/tools-definitions.js:defineTools',
    definitionCount: toolSchemas.length,
    baselineDefinitionCount: baselineToolSchemas.length,
    conditionalDefinitions: toolNames.filter(name => !baselineToolSchemas.some(item => item.function.name === name)),
    handlerCount: handlersModule.HANDLER_MAP.size,
    missingHandlers,
    unadvertisedHandlers,
    definitions: definitionsWithRuntimePermissions,
    globalPermissionModes: {
      analysisMode: 'NO_TOOL_REGISTRY; single-shot request receives toolRegistry=null and useWebSearch=false.',
      normalChat: 'Read-only wording does not change resolveToolExposure or remove write-capable schemas.',
      explicitReadOnlyRequest: 'Skips radar snapshot persistence and filters score_record/market_opportunity_record outputs; TODO/memo suppression depends on a separate no-proposal-card pattern; ledger cards are not filtered here.',
      persistence: 'update_ledger/manage_plan_todo/update_decision_memo create manual-confirmation cards; store_scoring_snapshot/upsert_market_opportunities auto-persist in PortfolioChat after a successful pipeline response.',
    },
    runtimeExposure: {
      source: 'src/utils/ai/tools/registry.js:resolveToolExposure/ToolRegistry.getDefinitions',
      scenarios: exposureScenarios,
    },
  };
  await writeText('07_TOOL_CATALOG.json', `${JSON.stringify(catalog, null, 2)}\n`);

  if (missingHandlers.length || unadvertisedHandlers.length) {
    throw new Error(`Tool schema/handler mismatch: missing=${missingHandlers.join(',')}; unadvertised=${unadvertisedHandlers.join(',')}`);
  }
  console.log(JSON.stringify({
    definitionCount: toolSchemas.length,
    handlerCount: handlersModule.HANDLER_MAP.size,
    missingHandlers,
    unadvertisedHandlers,
    output: 'dot-migration-export/07_TOOL_CATALOG.json',
  }));
} finally {
  await vite.close();
}
