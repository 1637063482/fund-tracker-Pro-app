// 绔ㄥ悎绠￠亾鐨勭湡瀹炶瘉鎹悎鍚岀粨缁戞祴璇�
import { describe, expect, it, vi } from 'vitest';

// ---
import { bindAnswerContractEvidence } from '../utils/ai/answer-contract';
import { runChatPipeline } from '../utils/ai/pipelines/chat-pipeline';
import { createStructuredEvidence } from '../utils/ai/evidence/tool-result';

const createAdapter = responses => ({
  provider: 'test',
  buildRequest: () => ({ body: { messages: [] } }),
  executeOnce: vi.fn(async () => responses.shift()),
  hasToolCalls: data => data?.kind === 'tool',
  extractToolCalls: data => data?.kind === 'tool'
    ? [{ id: data.id, name: 'get_market_data', args: {} }]
    : [],
  parseText: data => data?.text || '',
  parseReasoning: () => '',
  applyToolResults: (body, channel, data) => {
    body.messages.push({ role: 'tool', content: channel.get(data.id) });
  },
});

const createContext = executeAll => ({
  settings: { maxToolLoops: 2 },
  portfolioStats: {},
  systemPrompt: '',
  stateWrapper: '',
  history: [],
  toolRegistry: {
    getDefinitions: () => [],
    executeAll,
  },
});

describe('answer contract evidence binding', () => {
  it('binds scoped claims to matching evidence within a degraded batch call', () => {
    const result = bindAnswerContractEvidence({
      content: '保留批量结果正文。',
      claims: [
        {
          id: 'claim-entity-a',
          text: '实体 A 的收盘价可靠。',
          kind: 'FACT',
          evidenceRefs: [{
            callId: 'batch-call',
            domain: 'market',
            status: 'DEGRADED',
            entityRefs: ['entity-a'],
            fieldRefs: ['close'],
          }],
        },
        {
          id: 'claim-entity-b',
          text: '实体 B 的收盘价不可确认。',
          kind: 'FACT',
          evidenceRefs: [{
            callId: 'batch-call',
            domain: 'market',
            status: 'READY',
            entityRefs: ['entity-b'],
            fieldRefs: ['close'],
          }],
        },
        {
          id: 'claim-whole-call',
          text: '批量调用整体状态降级。',
          kind: 'FACT',
          evidenceRefs: [{ callId: 'batch-call', domain: 'market', status: 'READY' }],
        },
        {
          id: 'claim-batch-both',
          text: '批量结果同时覆盖两个实体。',
          kind: 'FACT',
          evidenceRefs: [{
            callId: 'batch-call',
            domain: 'market',
            status: 'READY',
            entityRefs: ['entity-a', 'entity-b'],
            fieldRefs: ['close'],
          }],
        },
      ],
      proposedActions: [],
    }, new Map([
      ['batch-call', {
        callIdentity: 'batch-call',
        toolName: 'get_batch_fund_data',
        status: 'DEGRADED',
        evidence: [
          {
            status: 'READY',
            source: 'batch fixture',
            observedAt: '2026-08-29T06:59:00.000Z',
            reason: null,
            entityRefs: ['entity-a'],
            fieldRefs: ['close'],
          },
          {
            status: 'DEGRADED',
            source: 'batch fixture',
            observedAt: '2026-08-29T06:59:00.000Z',
            reason: 'ENTITY_B_SOURCE_UNAVAILABLE',
            entityRefs: ['entity-b'],
            fieldRefs: ['close'],
          },
        ],
      }],
    ]));

    expect(result.claims).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'claim-entity-a',
        supportStatus: 'SUPPORTED',
        evidenceRefs: [expect.objectContaining({
          status: 'READY', entityRefs: ['entity-a'], fieldRefs: ['close'],
        })],
      }),
      expect.objectContaining({
        id: 'claim-entity-b',
        supportStatus: 'UNSUPPORTED',
        evidenceRefs: [expect.objectContaining({
          status: 'DEGRADED', reason: 'ENTITY_B_SOURCE_UNAVAILABLE',
        })],
      }),
      expect.objectContaining({
        id: 'claim-whole-call',
        supportStatus: 'UNSUPPORTED',
        evidenceRefs: [expect.objectContaining({ status: 'DEGRADED' })],
      }),
      expect.objectContaining({
        id: 'claim-batch-both',
        supportStatus: 'UNSUPPORTED',
        evidenceRefs: [expect.objectContaining({ status: 'DEGRADED' })],
      }),
    ]));
  });

  it('overwrites a model READY ref with the actual DEGRADED tool record', async () => {
    const content = '保留原始正文。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'market-call' },
      {
        kind: 'final',
        text: content,
        answerContract: {
          content,
          claims: [{
            id: 'claim-1',
            text: '市场事实',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'market-call',
              domain: 'market',
              status: 'READY',
              required: true,
              requiredFor: ['MARKET_PERMISSION'],
            }],
          }],
          proposedActions: [],
          evidenceStatus: 'READY',
        },
      },
    ]);
    const executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'market unavailable', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING',
          source: 'fixture market',
          provenance: 'TEST',
          fetchedAt: '2026-08-29T07:00:00.000Z',
          observedAt: '2026-08-29T06:59:00.000Z',
          rawOrDerived: 'RAW',
          reason: 'SOURCE_UNAVAILABLE',
          data: null,
          evidenceType: 'TEXT',
          qualityFlags: ['SOURCE_UNAVAILABLE'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, createContext(executeAll));

    expect(result.answerContract.claims[0]).toMatchObject({
      supportStatus: 'UNSUPPORTED',
      evidenceRefs: [{
        callId: 'market-call',
        domain: 'market',
        status: 'DEGRADED',
        required: true,
        requiredFor: ['MARKET_PERMISSION'],
        source: 'fixture market',
        observedAt: '2026-08-29T06:59:00.000Z',
        reason: 'SOURCE_UNAVAILABLE',
      }],
    });
    expect(result.answerContract.evidenceStatus).not.toBe('READY');
    expect(result.answerContract.content).toBe(content);
  });

  it('marks a model ref from outside this pipeline run as missing', async () => {
    const content = '保留非本轮引用的原始正文。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'current-call' },
      {
        kind: 'final',
        text: content,
        answerContract: {
          content,
          claims: [{
            id: 'claim-missing',
            text: '非本轮事实',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'old-call',
              domain: 'market',
              status: 'READY',
              required: true,
            }],
          }],
          proposedActions: [],
          evidenceStatus: 'READY',
        },
      },
    ]);
    const executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'current result', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY',
          source: 'current fixture',
          provenance: 'TEST',
          fetchedAt: '2026-08-29T07:00:00.000Z',
          rawOrDerived: 'RAW',
          reason: null,
          data: { value: 1 },
          evidenceType: 'TEXT',
          qualityFlags: [],
        })],
      });
    };

    const result = await runChatPipeline(adapter, createContext(executeAll));

    expect(result.answerContract.claims[0]).toMatchObject({
      supportStatus: 'UNSUPPORTED',
      evidenceRefs: [{
        callId: 'old-call',
        status: 'MISSING',
        reason: 'EVIDENCE_CALL_NOT_FOUND',
      }],
    });
    expect(result.answerContract.evidenceStatus).not.toBe('READY');
    expect(result.answerContract.content).toBe(content);
  });

  it('uses the actual READY record when the model reports DEGRADED', async () => {
    const content = '真实记录支持这条正文。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'ready-call' },
      {
        kind: 'final',
        text: content,
        answerContract: {
          content,
          claims: [{
            id: 'claim-ready',
            text: '已确认事实',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'ready-call',
              domain: 'market',
              status: 'DEGRADED',
              required: true,
              requiredFor: ['PRECISION_TRADE'],
            }],
          }],
          proposedActions: [],
          evidenceStatus: 'DEGRADED',
        },
      },
    ]);
    const executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'ready result', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY',
          source: 'ready fixture',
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
    };

    const result = await runChatPipeline(adapter, createContext(executeAll));

    expect(result.answerContract.claims[0]).toMatchObject({
      supportStatus: 'SUPPORTED',
      evidenceRefs: [{
        callId: 'ready-call',
        domain: 'market',
        status: 'READY',
        required: true,
        requiredFor: ['PRECISION_TRADE'],
        source: 'ready fixture',
        observedAt: '2026-08-29T06:59:00.000Z',
      }],
    });
    expect(result.answerContract.evidenceStatus).toBe('READY');
    expect(result.answerContract.content).toBe(content);
  });

  it('binds string evidenceRefs to the real record instead of defaulting to READY', async () => {
    const content = '字符串引用也必须经过真实记录审计。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'string-call' },
      {
        kind: 'final',
        text: content,
        answerContract: {
          content,
          claims: [{
            id: 'claim-string',
            text: '字符串引用事实',
            kind: 'FACT',
            evidenceRefs: ['string-call'],
          }],
          proposedActions: [],
          evidenceStatus: 'READY',
        },
      },
    ]);
    const executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'string evidence unavailable', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING',
          source: 'string fixture',
          provenance: 'TEST',
          fetchedAt: '2026-08-29T07:00:00.000Z',
          rawOrDerived: 'RAW',
          reason: 'STRING_REF_SOURCE_UNAVAILABLE',
          data: null,
          evidenceType: 'TEXT',
          qualityFlags: ['STRING_REF_SOURCE_UNAVAILABLE'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, createContext(executeAll));

    expect(result.answerContract.claims[0]).toMatchObject({
      supportStatus: 'UNSUPPORTED',
      evidenceRefs: [{
        callId: 'string-call',
        status: 'DEGRADED',
        source: 'string fixture',
        reason: 'STRING_REF_SOURCE_UNAVAILABLE',
      }],
    });
    expect(result.answerContract.evidenceStatus).not.toBe('READY');
  });

  it('keeps an ordinary non-tool answer unsupported when no evidence records exist', async () => {
    const content = '普通回答没有工具证据。';
    const adapter = createAdapter([{
      kind: 'final',
      text: content,
      answerContract: {
        content,
        claims: [],
        proposedActions: [],
        evidenceStatus: 'READY',
      },
    }]);

    const result = await runChatPipeline(adapter, createContext(vi.fn()));

    expect(result.answerContract).toMatchObject({
      content,
      claims: [],
      evidenceStatus: 'UNSUPPORTED',
      proposedActions: [],
    });
  });
});
