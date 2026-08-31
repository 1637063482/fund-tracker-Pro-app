// 工具结果通道的唯一身份、证据封装和错误状态测试
import { describe, expect, it } from 'vitest';

// ---
import { ToolResultChannel } from '../utils/ai/tools/channel';
import { LEGACY_UNSTRUCTURED_TOOL_WHITELIST, ToolRegistry } from '../utils/ai/tools/registry';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';
import { createStructuredEvidence } from '../utils/ai/evidence/tool-result';
import { buildQuantitativeEvidenceEnvelopes } from '../utils/ai/market-snapshot';
import { createMainFundFlowDataset } from '../utils/ai/main-fund-flow';

describe('tool evidence channel', () => {
  it('preserves call identity, arguments, timing and a valid structured envelope', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    const evidence = createStructuredEvidence({
      status: 'READY', source: 'test', provenance: 'TEST', fetchedAt: '2026-08-13T07:00:00.000Z',
      rawOrDerived: 'RAW', reason: null, data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
    });
    registry._handlers = new Map([['get_fund_risk_metrics', async () => ({ output: '风险数据', pendingActions: [], evidence: [evidence] })]]);
    const channel = new ToolResultChannel();

    await registry.executeOne('get_fund_risk_metrics', { fundCode: '000001' }, 'call-7', {}, channel);

    const record = channel.getRecord('call-7');
    expect(record).toMatchObject({ callIdentity: 'call-7', argsSummary: { fundCode: '000001' } });
    expect(record.startedAt).toBeTruthy();
    expect(record.completedAt).toBeTruthy();
    expect(record.evidence[0].contractState).toBe('STRUCTURED');
    expect(validateEvidenceEnvelope(record.evidence[0])).toEqual({ valid: true, errors: [] });
    expect(JSON.parse(channel.getModelPayload('call-7')).evidence[0].schemaVersion).toBe('evidence.v1');
  });

  it('keeps confirmed-flat quantitative evidence READY in the result channel', () => {
    const dataset = createMainFundFlowDataset({ data: {
      f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0, f86: 1787900400,
    } }, 'proxy-a', '2026-08-28T07:00:01.000Z');
    const [evidence] = buildQuantitativeEvidenceEnvelopes({
      requestCompletedAt: '2026-08-28T07:00:01.000Z',
      datasets: {
        mainFundFlow: { ...dataset, staleAfter: '2026-08-28T07:15:00.000Z' },
      },
    });
    const channel = new ToolResultChannel();

    channel.record('call-flat', 'flat observation', [], 'get_macro_data', {
      completedAt: '2026-08-28T07:00:01.000Z', evidence: [evidence],
    });

    expect(channel.getRecord('call-flat').status).toBe('READY');
    expect(channel.getRecord('call-flat').evidence[0]).toMatchObject({
      status: 'READY', valueState: 'CONFIRMED_FLAT', qualityFlags: ['CONFIRMED_FLAT'],
    });
    expect(channel.hasIncompleteEvidence()).toBe(false);
    expect(JSON.parse(channel.getModelPayload('call-flat', { compactEvidence: true })).evidence[0])
      .toMatchObject({ status: 'READY', valueState: 'CONFIRMED_FLAT' });
  });

  it('marks a whitelisted legacy text handler explicitly without promoting it to structured READY', async () => {
    expect([...LEGACY_UNSTRUCTURED_TOOL_WHITELIST].sort()).toEqual(['execute_javascript', 'generate_trend_chart']);
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    registry._handlers = new Map([['generate_trend_chart', async () => ({ output: 'legacy text', pendingActions: [] })]]);
    const channel = new ToolResultChannel();

    await registry.executeOne('generate_trend_chart', {}, 'call-legacy', {}, channel);

    expect(channel.getRecord('call-legacy').evidence[0]).toMatchObject({
      contractState: 'LEGACY_UNSTRUCTURED',
      qualityFlags: ['LEGACY_UNSTRUCTURED'],
    });
    expect(LEGACY_UNSTRUCTURED_TOOL_WHITELIST.has('generate_trend_chart')).toBe(true);
  });

  it('fails closed when a non-whitelisted tool omits native evidence', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    registry._handlers = new Map([['get_fund_risk_metrics', async () => ({
      output: 'unstructured risk number: 99', pendingActions: [],
    })]]);
    const channel = new ToolResultChannel();

    await registry.executeOne('get_fund_risk_metrics', {}, 'call-native-required', {}, channel);

    expect(channel.getRecord('call-native-required')).toMatchObject({
      status: 'ERROR', safeError: 'MISSING_NATIVE_EVIDENCE',
      output: '工具结果缺少原生结构化证据，已安全阻断。',
    });
  });

  it('never wraps an execution error as READY', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    registry._handlers = new Map([['get_fund_risk_metrics', async () => { throw new Error('secret details'); }]]);
    const channel = new ToolResultChannel();

    await registry.executeOne('get_fund_risk_metrics', {}, 'call-error', {}, channel);

    expect(channel.getRecord('call-error')).toMatchObject({ status: 'ERROR', safeError: 'TOOL_EXECUTION_ERROR' });
    expect(channel.getRecord('call-error').evidence[0].status).toBe('ERROR');
    expect(channel.getModelPayload('call-error')).not.toContain('secret details');
  });

  it('recursively redacts secret arguments from the model payload', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    registry._handlers = new Map([['generate_trend_chart', async () => ({ output: 'legacy', pendingActions: [] })]]);
    const channel = new ToolResultChannel();
    await registry.executeOne('generate_trend_chart', { nested: { apiKey: 'secret-value' }, token: 'token-value' }, 'call-secret', {}, channel);
    const payload = channel.getModelPayload('call-secret');
    expect(payload).not.toMatch(/secret-value|token-value/);
    expect(payload).toContain('[redacted]');
  });

  it('serializes an equivalent provider-neutral payload for OpenAI and Gemini', () => {
    const channel = new ToolResultChannel();
    channel.record('call-equivalent', 'result', [], 'get_macro_data', {
      argsSummary: { indicator: 'PMI' },
    });

    const openAiPayload = JSON.parse(channel.formatForOpenAI(['call-equivalent'])[0].content);
    const geminiPayload = channel.formatForGemini([{
      id: 'call-equivalent', name: 'get_macro_data', args: { indicator: 'PMI' },
    }])[0].functionResponse.response;

    expect(geminiPayload).toEqual(openAiPayload);
  });

  it('can compact only evidence data while preserving display text and decision metadata', () => {
    const channel = new ToolResultChannel();
    const largeData = {
      quotes: Array.from({ length: 80 }, (_, index) => ({
        observedAt: `2026-08-13T07:${String(index).padStart(2, '0')}:00.000Z`,
        value: `raw-market-payload-${index}-${'x'.repeat(2400)}`,
      })),
    };
    const evidence = createStructuredEvidence({
      status: 'READY',
      source: 'Eastmoney',
      sourceKind: 'EXTERNAL',
      sourceUrl: 'https://example.test/market',
      provenance: 'EASTMONEY_MARKET',
      publishedAt: '2026-08-13T06:59:00.000Z',
      observedAt: '2026-08-13T07:00:00.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
      fetchedAt: '2026-08-13T07:00:01.000Z',
      staleAfter: '2026-08-14T07:00:00.000Z',
      expiresAt: '2026-08-14T07:00:00.000Z',
      reason: null,
      rawOrDerived: 'RAW',
      evidenceType: 'MARKET_OBSERVATION',
      unit: 'CNY',
      grain: 'quote',
      entityRefs: ['sh000001'],
      fieldRefs: ['close', 'volume'],
      requiredFor: ['market_review'],
      methodVersion: 'market-v1',
      inputRefs: ['request-1'],
      qualityFlags: ['SOURCE_VERIFIED'],
      data: largeData,
    });
    const displayText = '上证指数收盘 3912.52，趋势维持条件式观察。';
    channel.record('call-compact', displayText, [], 'get_market_data', {
      completedAt: '2026-08-13T07:00:02.000Z',
      evidence: [evidence],
    });

    const full = JSON.parse(channel.getModelPayload('call-compact'));
    const compact = JSON.parse(channel.getModelPayload('call-compact', { compactEvidence: true }));

    expect(full.evidence[0].data).toEqual(largeData);
    expect(compact.displayText).toBe(displayText);
    expect(compact.evidence[0]).not.toHaveProperty('data');
    expect(compact.evidence[0]).toMatchObject({
      status: 'READY',
      source: 'Eastmoney',
      sourceKind: 'EXTERNAL',
      sourceUrl: 'https://example.test/market',
      provenance: 'EASTMONEY_MARKET',
      observedAt: '2026-08-13T07:00:00.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
      fetchedAt: '2026-08-13T07:00:01.000Z',
      staleAfter: '2026-08-14T07:00:00.000Z',
      expiresAt: '2026-08-14T07:00:00.000Z',
      reason: null,
      rawOrDerived: 'RAW',
      evidenceType: 'MARKET_OBSERVATION',
      unit: 'CNY',
      grain: 'quote',
      entityRefs: ['sh000001'],
      fieldRefs: ['close', 'volume'],
      requiredFor: ['market_review'],
      methodVersion: 'market-v1',
      inputRefs: ['request-1'],
      qualityFlags: ['SOURCE_VERIFIED'],
    });
    expect(compact.evidence[0].data).toBeUndefined();
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length / 10);
  });

  it('fails closed when a handler returns an invalid explicit envelope', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    registry._handlers = new Map([['get_fund_risk_metrics', async () => ({
      output: 'must not be trusted', pendingActions: [{ toolType: 'ledger' }], evidence: [{ status: 'READY' }],
    })]]);
    const channel = new ToolResultChannel();

    await registry.executeOne('get_fund_risk_metrics', {}, 'call-invalid', {}, channel);

    expect(channel.getRecord('call-invalid')).toMatchObject({
      status: 'ERROR', safeError: 'INVALID_EVIDENCE_ENVELOPE',
    });
    expect(channel.getModelPayload('call-invalid')).not.toContain('must not be trusted');
    expect(channel.getPendingActions()).toEqual([]);
    expect(channel.getRecord('call-invalid').evidence[0]).toMatchObject({
      status: 'ERROR', reason: 'INVALID_EVIDENCE_ENVELOPE',
    });
  });

  it('derives result status from evidence instead of trusting handler metadata', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    const missing = createStructuredEvidence({
      status: 'MISSING', source: 'test', provenance: 'TEST', fetchedAt: '2026-08-13T07:00:00.000Z',
      rawOrDerived: 'RAW', reason: 'MISSING_TEST_DATA', data: null,
      evidenceType: 'TEXT', qualityFlags: ['MISSING_TEST_DATA'],
    });
    registry._handlers = new Map([['get_fund_risk_metrics', async () => ({
      status: 'READY', output: 'missing', pendingActions: [{ toolType: 'ledger' }], evidence: [missing],
    })]]);
    const channel = new ToolResultChannel();

    await registry.executeOne('get_fund_risk_metrics', {}, 'call-status-mismatch', {}, channel);

    expect(channel.getRecord('call-status-mismatch').status).toBe('DEGRADED');
    expect(channel.getPendingActions()).toEqual([]);
  });

  it('downgrades READY market evidence whose staleAfter has passed', () => {
    const channel = new ToolResultChannel();
    const expired = createStructuredEvidence({
      status: 'READY', source: 'test market source', provenance: 'TEST',
      fetchedAt: '2026-08-13T07:00:00.000Z', observedAt: '2026-08-13T06:59:00.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
      staleAfter: '2026-08-13T07:01:00.000Z', rawOrDerived: 'RAW', reason: null,
      data: { value: 1 }, evidenceType: 'MARKET_OBSERVATION', unit: 'point',
      grain: 'quote', qualityFlags: [],
    });

    channel.record('call-expired', 'expired market value', [{ toolType: 'ledger' }], 'get_market_data', {
      completedAt: '2026-08-13T07:02:00.000Z', evidence: [expired],
    });

    expect(channel.getRecord('call-expired').status).toBe('DEGRADED');
    expect(channel.getRecord('call-expired').evidence[0]).toMatchObject({
      status: 'STALE', reason: 'EVIDENCE_EXPIRED',
    });
    expect(channel.getPendingActions()).toEqual([]);
  });

  it('downgrades READY market evidence at the exact staleAfter boundary', () => {
    const channel = new ToolResultChannel();
    const staleAt = '2026-08-13T07:01:00.000Z';
    const expired = createStructuredEvidence({
      status: 'READY', source: 'test market source', provenance: 'TEST',
      fetchedAt: '2026-08-13T07:00:00.000Z', observedAt: '2026-08-13T06:59:00.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z', staleAfter: staleAt,
      rawOrDerived: 'RAW', reason: null, data: { value: 1 },
      evidenceType: 'MARKET_OBSERVATION', unit: 'point', grain: 'quote', qualityFlags: [],
    });

    channel.record('call-stale-at-boundary', 'stale market value', [{ toolType: 'ledger' }], 'get_market_data', {
      completedAt: staleAt, evidence: [expired],
    });

    expect(channel.getRecord('call-stale-at-boundary')).toMatchObject({ status: 'DEGRADED' });
    expect(channel.getRecord('call-stale-at-boundary').evidence[0]).toMatchObject({
      status: 'STALE', reason: 'EVIDENCE_EXPIRED',
    });
    expect(channel.getPendingActions()).toEqual([]);
  });

  it('returns a valid error envelope for an unavailable tool', async () => {
    const registry = new ToolRegistry({}, { provider: 'openai', useWebSearch: false });
    const channel = new ToolResultChannel();

    await registry.executeOne('not_registered', { apiKey: 'do-not-leak' }, 'call-unknown', {}, channel);

    const payload = JSON.parse(channel.getModelPayload('call-unknown'));
    expect(payload).toMatchObject({ status: 'ERROR', error: 'UNKNOWN_TOOL' });
    expect(payload.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'UNKNOWN_TOOL' });
    expect(JSON.stringify(payload)).not.toContain('do-not-leak');
  });
});
