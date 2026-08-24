// Archive V2 history tool tests: schema parity and owner-scoped execution contract
import { describe, expect, it } from 'vitest';
import { GeminiAdapter } from '../utils/ai/adapters/gemini';
import { OpenAIAdapter } from '../utils/ai/adapters/openai';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { ToolRegistry } from '../utils/ai/tools/registry';
import { TOOL_LABELS } from '../utils/ai/providers/shared';
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';

const ARCHIVE_TOOL_NAME = 'get_archive_market_history';
const ARCHIVE_DOMAINS = ['TURNOVER', 'INDEX_DAILY', 'MARKET_BREADTH', 'MAIN_FUND_FLOW'];

const archiveArgs = {
  domain: 'TURNOVER',
  startDay: '2026-08-08',
  endDay: '2026-08-08',
  asOf: '2026-08-10T08:00:00.000Z',
  limit: 60,
};

const createArchiveStore = ({ fail = false } = {}) => {
  const calls = [];
  const versionId = 'v-ready';
  const store = {
    calls,
    async list(path) {
      const key = path.join('/');
      calls.push(['list', key]);
      if (fail) throw new Error('raw archive backend secret');
      if (key.endsWith('/data_archive_days')) return [{ id: '2026-08-08', dayKey: '2026-08-08', activeOfficialVersionId: versionId }];
      if (key.endsWith('/versions')) return [{
        id: versionId, schemaVersion: 'data_archive.v2', lifecycleStatus: 'OFFICIAL_READY',
        publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
        publishedAt: '2026-08-08T09:00:00.000Z', effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
      }];
      if (key.endsWith(`/versions/${versionId}/records`)) return [{
        id: 'turnover-ready',
        recordId: 'turnover-ready',
        schemaVersion: 'data_archive.v2',
        dayKey: '2026-08-08',
        domainId: 'turnover',
        publicationStatus: 'OFFICIAL_READY',
        capturePhase: 'POST_CLOSE',
        completeness: 'COMPLETE',
        publishedAt: '2026-08-08T09:00:00.000Z',
        effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
        source: 'archive-fixture',
        sourceUrls: ['https://example.test/archive'],
        data: { todayTurnoverYi: 1234, rawPayload: { secret: 'raw secret' } },
      }];
      return [];
    },
    async get(path) {
      const key = path.join('/');
      calls.push(['get', key]);
      if (fail) throw new Error('raw archive backend secret');
      if (key.endsWith(`/versions/${versionId}`)) return {
        id: versionId,
        schemaVersion: 'data_archive.v2',
        lifecycleStatus: 'OFFICIAL_READY',
        publicationStatus: 'OFFICIAL_READY',
        capturePhase: 'POST_CLOSE',
        completeness: 'COMPLETE',
        publishedAt: '2026-08-08T09:00:00.000Z',
        effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
      };
      return null;
    },
  };
  return store;
};

describe('get_archive_market_history tool contract', () => {
  it('keeps OpenAI and Gemini schemas aligned without Gemini-incompatible additionalProperties', () => {
    const openAiDefinition = defineTools({}).find(tool => tool.function.name === ARCHIVE_TOOL_NAME);
    expect(openAiDefinition).toBeDefined();
    expect(openAiDefinition.function.parameters.required).toEqual(['domain', 'startDay', 'endDay', 'asOf', 'limit']);
    expect(openAiDefinition.function.parameters.properties.domain.enum).toEqual(ARCHIVE_DOMAINS);
    expect(openAiDefinition.function.parameters.properties.limit).toMatchObject({ type: 'integer', minimum: 1, maximum: 60 });

    const registry = new ToolRegistry({}, { provider: 'gemini', targetModel: 'gemini-2.5-pro', useWebSearch: false });
    const geminiRequest = new GeminiAdapter().buildRequest({
      provider: { targetModel: 'gemini-2.5-pro', apiKey: 'test-key' },
      settings: {},
      history: [],
      stateWrapper: '{}',
      systemPrompt: 'test',
      toolRegistry: registry,
      useWebSearch: false,
    });
    const geminiDefinition = geminiRequest.body.tools
      .flatMap(tool => tool.functionDeclarations || [])
      .find(tool => tool.name === ARCHIVE_TOOL_NAME);
    expect(geminiDefinition).toBeDefined();
    expect(geminiDefinition.parameters.required).toEqual(openAiDefinition.function.parameters.required);
    expect(geminiDefinition.parameters.properties.domain.enum).toEqual(ARCHIVE_DOMAINS);
    expect(geminiDefinition.parameters.properties.limit).toMatchObject({ type: 'integer', minimum: 1, maximum: 60 });

    const openAiRequest = new OpenAIAdapter('openai').buildRequest({
      provider: { targetModel: 'gpt-test', apiKey: 'test-key', apiBase: 'https://api.example.test/v1' },
      settings: {},
      history: [],
      stateWrapper: '{}',
      systemPrompt: 'test',
      toolRegistry: registry,
    });
    const openAiRequestDefinition = openAiRequest.body.tools.find(tool => tool.function.name === ARCHIVE_TOOL_NAME);
    expect(openAiRequestDefinition.function.parameters.properties).toEqual(openAiDefinition.function.parameters.properties);

    const serializedGemini = JSON.stringify(geminiDefinition);
    expect(serializedGemini).not.toContain('additionalProperties');
  });

  it('registers a read-only handler and a visible label without adding it to the light-market allowlist', () => {
    expect(HANDLER_MAP.has(ARCHIVE_TOOL_NAME)).toBe(true);
    expect(TOOL_LABELS[ARCHIVE_TOOL_NAME]).toBeTruthy();
    expect(buildFullSystemPrompt()).toContain(ARCHIVE_TOOL_NAME);
    expect(buildFullSystemPrompt()).toContain('OFFICIAL_READY');
    expect(buildFullSystemPrompt()).toContain('MAIN_FUND_FLOW');
    const registry = new ToolRegistry({}, { provider: 'gemini', targetModel: 'gemini-2.5-pro', useWebSearch: false });
    expect(registry.getDefinitions().some(tool => tool.function.name === ARCHIVE_TOOL_NAME)).toBe(true);
  });

  it('uses only authenticated runtime owner scope and returns safe structured history evidence', async () => {
    const store = createArchiveStore();
    const handler = HANDLER_MAP.get(ARCHIVE_TOOL_NAME);
    const result = await handler({
      args: { ...archiveArgs, uid: 'attacker-user', path: 'artifacts/attacker', write: true },
      firestoreContext: { archiveStore: store, appId: 'fund-tracker', userId: 'owner-user' },
    });

    expect(result.eligibleRecords.map(record => record.recordId)).toEqual(['turnover-ready']);
    expect(result.excludedSummary).toEqual([]);
    expect(result.status).toBe('READY');
    expect(result.evidence[0]).toMatchObject({ status: 'READY', evidenceType: 'TEXT' });
    expect(result.output).not.toContain('attacker-user');
    expect(result.output).not.toContain('raw secret');
    expect(store.calls[0][1]).toContain('/users/owner-user/');
    expect(store.calls.some(([, path]) => path.includes('attacker'))).toBe(false);
  });

  it('fails closed on invalid input, missing auth, and archive read errors without exposing backend details', async () => {
    const handler = HANDLER_MAP.get(ARCHIVE_TOOL_NAME);
    const store = createArchiveStore();
    const invalid = await handler({
      args: { ...archiveArgs, limit: 61 },
      firestoreContext: { archiveStore: store, appId: 'fund-tracker', userId: 'owner-user' },
    });
    expect(invalid.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'INVALID_LIMIT' });
    expect(store.calls).toEqual([]);

    const invalidDate = await handler({
      args: { ...archiveArgs, startDay: '2026-02-30' },
      firestoreContext: { archiveStore: store, appId: 'fund-tracker', userId: 'owner-user' },
    });
    expect(invalidDate.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'INVALID_START_DAY' });

    const invalidAsOf = await handler({
      args: { ...archiveArgs, asOf: 'not-an-iso-timestamp' },
      firestoreContext: { archiveStore: store, appId: 'fund-tracker', userId: 'owner-user' },
    });
    expect(invalidAsOf.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'INVALID_AS_OF' });

    const missingAuth = await handler({
      args: archiveArgs,
      firestoreContext: { archiveStore: store, appId: 'fund-tracker' },
    });
    expect(missingAuth.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'AUTH_CONTEXT_REQUIRED' });

    const failed = await handler({
      args: archiveArgs,
      firestoreContext: { archiveStore: createArchiveStore({ fail: true }), appId: 'fund-tracker', userId: 'owner-user' },
    });
    expect(failed.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'ARCHIVE_READ_ERROR' });
    expect(failed.output).not.toContain('raw archive backend secret');
  });
});
