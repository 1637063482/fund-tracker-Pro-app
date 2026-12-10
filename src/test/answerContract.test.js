// 回答合同与证据动作门的公共边界测试
import { describe, expect, it } from 'vitest';

// ---
import {
  auditAnswerContract,
  buildAnswerContractSchema,
  evaluateActionGate,
  parseAnswerContract,
  repairAnswerContractOnce,
} from '../utils/ai/answer-contract';

const supportedEvidence = {
  callId: 'market-call-1',
  domain: 'market',
  status: 'READY',
  requiredFor: ['PRECISION_TRADE'],
};

describe('answer contract', () => {
  it('allows a degraded amount todo only when it is explicitly confirmation-gated', () => {
    expect(evaluateActionGate({
      toolType: 'todo',
      tradeDirection: 'buy',
      amount: 3000,
      evidenceMode: 'DATA_GAP',
      evidenceStatus: 'DEGRADED',
      requiresConfirmation: true,
    })).toEqual({ allowed: true, reason: null });

    expect(evaluateActionGate({
      toolType: 'todo',
      tradeDirection: 'buy',
      amount: 3000,
      evidenceMode: 'DATA_GAP',
      evidenceStatus: 'DEGRADED',
    })).toEqual({ allowed: false, reason: 'DATA_GAP_TODO_CONFIRMATION_REQUIRED' });
  });

  it('never extends the degraded confirmation exception to ledger actions', () => {
    expect(evaluateActionGate({
      toolType: 'ledger',
      actionType: 'buy',
      amount: 3000,
      evidenceMode: 'DATA_GAP',
      evidenceStatus: 'DEGRADED',
      requiresConfirmation: true,
    })).toEqual({ allowed: false, reason: 'DATA_GAP_LEDGER_REQUIRES_USER_FACT' });
  });

  it('accepts supported factual claim', () => {
    const result = auditAnswerContract({
      content: '市场处于可观察区间。',
      claims: [{
        id: 'claim-market-1',
        text: '市场处于可观察区间。',
        kind: 'FACT',
        evidenceRefs: [supportedEvidence],
      }],
    });

    expect(result.claims[0].supportStatus).toBe('SUPPORTED');
    expect(result.evidenceStatus).toBe('READY');
  });

  it('marks missing callId as unsupported', () => {
    const result = auditAnswerContract({
      content: '缺少可追溯来源。',
      claims: [{
        id: 'claim-missing-call',
        text: '缺少可追溯来源。',
        kind: 'FACT',
        evidenceRefs: [{ ...supportedEvidence, callId: '' }],
      }],
    });

    expect(result.claims[0].supportStatus).toBe('UNSUPPORTED');
    expect(result.claims[0].auditErrors).toContain('EVIDENCE_CALL_ID_REQUIRED');
  });

  it('does not downgrade unrelated optional evidence', () => {
    const result = auditAnswerContract({
      content: '核心行情已确认，新闻源暂缺。',
      claims: [{
        id: 'claim-market-2',
        text: '核心行情已确认，新闻源暂缺。',
        kind: 'INFERENCE',
        evidenceRefs: [
          supportedEvidence,
          {
            callId: 'news-call-1',
            domain: 'news',
            status: 'MISSING',
            required: false,
          },
        ],
      }],
    });

    expect(result.claims[0].supportStatus).toBe('SUPPORTED');
    expect(result.claims[0].auditErrors).not.toContain('EVIDENCE_NOT_READY');
  });

  it('rejects action without source claim ids', () => {
    const result = auditAnswerContract({
      content: '请等待条件确认。',
      claims: [{
        id: 'claim-condition',
        text: '请等待条件确认。',
        kind: 'RECOMMENDATION',
        evidenceRefs: [supportedEvidence],
      }],
      proposedActions: [{
        type: 'TODO',
        requiresConfirmation: true,
        sourceClaimIds: [],
      }],
    });

    expect(result.proposedActions).toEqual([]);
    expect(result.actionAudit[0].status).toBe('REJECTED');
    expect(result.actionAudit[0].reason).toBe('ACTION_SOURCE_CLAIMS_REQUIRED');
  });

  it('preserves original content byte for byte', () => {
    const content = '不建议买入1000元。\n这只是条件式观察，不是执行指令。';
    const result = auditAnswerContract({ content });

    expect(result.content).toBe(content);
  });

  it('keeps ordinary Markdown unassessed and blocks actions until claims are audited', () => {
    const result = parseAnswerContract('普通 Markdown 正文，尚未逐条声明主张。');

    expect(result.evidenceStatus).toBe('UNASSESSED');
    expect(evaluateActionGate({
      toolType: 'todo',
      evidenceStatus: result.evidenceStatus,
    })).toEqual({ allowed: false, reason: 'UNASSESSED_EVIDENCE' });
  });

  it('keeps content-only object contracts unassessed and drops incomplete claims', () => {
    const content = '## 内容优先\n\n合同字段不完整时正文仍可见。';
    const result = parseAnswerContract({
      content,
      claims: [{ id: 'incomplete-claim', text: '不应被审计' }],
    });

    expect(result).toMatchObject({
      content,
      claims: [],
      proposedActions: [],
      evidenceStatus: 'UNASSESSED',
      actionStatus: 'NONE',
    });
  });

  it('builds provider-compatible schemas without Gemini additionalProperties', () => {
    const gemini = buildAnswerContractSchema('gemini');
    const openAi = buildAnswerContractSchema('openai');

    expect(gemini).not.toHaveProperty('additionalProperties');
    expect(openAi).toHaveProperty('additionalProperties', false);
    expect(gemini.properties.claims.items.properties.kind.enum.every(value => typeof value === 'string')).toBe(true);
  });

  it('allows one schema-only repair without changing content or adding claims', () => {
    const content = '条件式分析原文。';
    const originalContract = {
      content,
      claims: [{ id: 'claim-1', text: '条件式分析原文。', kind: 'INFERENCE', evidenceRefs: [supportedEvidence] }],
    };
    const result = repairAnswerContractOnce({
      candidate: {
        ...originalContract,
        claims: [...originalContract.claims, { id: 'claim-added', text: '新增结论', kind: 'FACT', evidenceRefs: [] }],
      },
      originalContract,
      originalContent: content,
      attempt: 1,
    });

    expect(result.repairStatus).toBe('REJECTED_CLAIMS_ADDED');
    expect(result.content).toBe(content);
    expect(result.proposedActions).toEqual([]);
  });

  it('falls back to original content and clears actions after a second repair failure', () => {
    const content = '格式修复失败也必须保留这段正文。';
    const result = repairAnswerContractOnce({
      candidate: { content: '被改写的正文', claims: [], proposedActions: [{ type: 'LEDGER', sourceClaimIds: ['x'] }] },
      originalContent: content,
      attempt: 2,
    });

    expect(result.repairStatus).toBe('REJECTED_RETRY_LIMIT');
    expect(result.content).toBe(content);
    expect(result.evidenceStatus).toBe('UNSUPPORTED');
    expect(result.proposedActions).toEqual([]);
  });
});
