// 工具结果通道 — 隔离工具执行结果，替代 body.messages 全局副作用
// 每个工具调用的结果按 toolCallId 存储，Adapters 按各自协议格式取用
import { validateEvidenceEnvelope } from '../evidence/normalize';
import {
  createLegacyEvidence,
  createSystemEvidence,
  deriveToolResultStatus,
  redactToolValue,
} from '../evidence/tool-result';

const redactRecovery = recovery => {
  if (!recovery || typeof recovery !== 'object') return null;
  const attempts = Array.isArray(recovery.attempts)
    ? recovery.attempts.map(attempt => ({
      source: attempt.source || 'UNKNOWN_SOURCE',
      phase: attempt.phase || null,
      attempt: attempt.attempt || null,
      status: attempt.status || 'ERROR',
      reasonCode: attempt.reasonCode || null,
      durationMs: Number.isFinite(attempt.durationMs) ? attempt.durationMs : null,
    }))
    : [];
  return {
    status: recovery.status || null,
    reasonCode: recovery.reasonCode || null,
    source: recovery.source || null,
    recovered: Boolean(recovery.recovered),
    retried: Boolean(recovery.retried),
    fallbackUsed: Boolean(recovery.fallbackUsed),
    cancelled: Boolean(recovery.cancelled),
    attemptCount: Number.isFinite(recovery.attemptCount) ? recovery.attemptCount : attempts.length,
    attempts,
  };
};

const EVIDENCE_METADATA_KEYS = [
  'schemaVersion', 'contractState', 'status', 'source', 'sourceKind', 'sourceUrl',
  'provenance', 'publishedAt', 'observedAt', 'effectiveAvailableAt', 'fetchedAt',
  'staleAfter', 'expiresAt', 'reason', 'rawOrDerived', 'evidenceType', 'unit',
  'grain', 'entityRefs', 'fieldRefs', 'requiredFor', 'methodVersion', 'inputRefs',
  'qualityFlags', 'valueState', 'usage', 'lineage',
];

const compactEvidenceEnvelope = evidence => EVIDENCE_METADATA_KEYS.reduce((summary, key) => {
  if (Object.prototype.hasOwnProperty.call(evidence, key)) summary[key] = evidence[key];
  return summary;
}, {});

export class ToolResultChannel {
  constructor({ signal = null } = {}) {
    this._results = new Map();
    this._pendingActions = [];
    this._signal = signal;
    this._onAbort = () => { this._pendingActions = []; };
    this._signal?.addEventListener('abort', this._onAbort, { once: true });
  }

  setSignal(signal) {
    if (this._signal === signal) return;
    this._signal?.removeEventListener('abort', this._onAbort);
    this._signal = signal || null;
    this._signal?.addEventListener('abort', this._onAbort, { once: true });
  }

  _throwIfCancelled(signal = this._signal) {
    if (!signal?.aborted) return;
    const error = signal.reason?.name === 'AbortError'
      ? signal.reason
      : Object.assign(new Error('Tool result cancelled'), { name: 'AbortError' });
    throw error;
  }

  // 记录一次工具调用的结果
  record(toolCallId, output, pendingActions = [], toolName = null, metadata = {}) {
    this._throwIfCancelled(metadata.signal || this._signal);
    if (!toolCallId) throw new Error('MISSING_TOOL_RESULT_ID');
    if (this._results.has(toolCallId)) throw new Error(`DUPLICATE_TOOL_RESULT_ID:${toolCallId}`);
    const completedAt = metadata.completedAt || new Date().toISOString();
    const suppliedEvidence = Array.isArray(metadata.evidence) && metadata.evidence.length > 0
      ? metadata.evidence.map(item => (
        item?.status === 'READY'
        && item?.staleAfter
        && new Date(completedAt).getTime() >= new Date(item.staleAfter).getTime()
          ? {
            ...item,
            status: 'STALE',
            reason: 'EVIDENCE_EXPIRED',
            qualityFlags: [...new Set([...(item.qualityFlags || []), 'EVIDENCE_EXPIRED'])],
          }
          : item
      ))
      : null;
    const invalidEvidence = suppliedEvidence?.some(item => !validateEvidenceEnvelope(item).valid);
    const statusOnlyControl = !suppliedEvidence && ['ERROR', 'DISABLED'].includes(metadata.status);
    const evidence = invalidEvidence
      ? [createSystemEvidence({
        status: 'ERROR', reason: 'INVALID_EVIDENCE_ENVELOPE', fetchedAt: completedAt,
        data: { toolName },
      })]
      : statusOnlyControl
        ? [createSystemEvidence({
          status: metadata.status,
          reason: metadata.safeError || `TOOL_RESULT_${metadata.status}`,
          fetchedAt: completedAt,
          data: { toolName },
        })]
      : (suppliedEvidence || [createLegacyEvidence({ toolName, output, fetchedAt: completedAt })]);
    const status = deriveToolResultStatus(evidence);
    const unsafeResult = invalidEvidence || status !== 'READY';
    const safeOutput = invalidEvidence
      ? '工具返回了无效证据，结果与待执行动作已安全阻断。'
      : output;
    const safePendingActions = unsafeResult ? [] : (pendingActions || []);
    const result = {
      schemaVersion: 'tool_result.v1',
      output: safeOutput,
      pendingActions: safePendingActions,
      toolName,
      status,
      callIdentity: toolCallId,
      argsSummary: redactToolValue(metadata.argsSummary || {}),
      startedAt: metadata.startedAt || null,
      completedAt,
      evidence,
      safeError: invalidEvidence ? 'INVALID_EVIDENCE_ENVELOPE' : (metadata.safeError || null),
      recovery: redactRecovery(metadata.recovery),
      timestamp: Date.now(),
    };
    this._throwIfCancelled(metadata.signal || this._signal);
    this._results.set(toolCallId, result);
    if (safePendingActions.length > 0) {
      this._pendingActions.push(...safePendingActions);
    }
  }

  // 获取单条结果文本
  get(toolCallId) {
    return this._results.get(toolCallId)?.output || '';
  }

  getRecord(toolCallId) {
    return this._results.get(toolCallId) || null;
  }

  getModelPayloadObject(toolCallId, { compactEvidence = false } = {}) {
    const result = this._results.get(toolCallId);
    if (!result) throw new Error(`MISSING_TOOL_RESULT:${toolCallId}`);
    return {
      schemaVersion: result.schemaVersion,
      call: {
        id: result.callIdentity,
        name: result.toolName,
        argsSummary: result.argsSummary,
        startedAt: result.startedAt,
        completedAt: result.completedAt,
      },
      status: result.status,
      displayText: result.output,
      evidence: compactEvidence
        ? result.evidence.map(compactEvidenceEnvelope)
        : result.evidence,
      recovery: result.recovery,
      error: result.safeError,
    };
  }

  getModelPayload(toolCallId, options = {}) {
    return JSON.stringify(this.getModelPayloadObject(toolCallId, options));
  }

  append(toolCallId, suffix) {
    const result = this._results.get(toolCallId);
    if (!result) throw new Error(`MISSING_TOOL_RESULT:${toolCallId}`);
    result.output = `${result.output}${suffix}`;
  }

  has(toolCallId) {
    return this._results.has(toolCallId);
  }

  hasErrors() {
    return [...this._results.values()].some(result => result.status === 'ERROR');
  }

  hasIncompleteEvidence() {
    return [...this._results.values()].some(result => result.status !== 'READY');
  }

  // 获取所有未完成的 pendingActions
  getPendingActions() {
    return this._pendingActions;
  }

  // 格式化所有工具结果为 OpenAI 格式的 tool messages
  formatForOpenAI(toolCallIds) {
    const messages = [];
    for (const id of toolCallIds) {
      const result = this._results.get(id);
      if (result) {
        messages.push({
          role: 'tool',
          tool_call_id: id,
          content: this.getModelPayload(id)
        });
      }
    }
    return messages;
  }

  // 格式化所有工具结果为 Gemini 格式的 functionResponse parts
  formatForGemini(toolCalls) {
    const parts = [];
    for (const toolCall of toolCalls) {
      const result = this._results.get(toolCall.id);
      if (!result) throw new Error(`MISSING_TOOL_RESULT:${toolCall.id}`);
      parts.push({
        functionResponse: {
          id: toolCall.id,
          name: toolCall.name,
          response: this.getModelPayloadObject(toolCall.id)
        }
      });
    }
    return parts;
  }

  // 清空（每轮 tool loop 开始时调用）
  clear() {
    this._results.clear();
  }

  get size() {
    return this._results.size;
  }
}
