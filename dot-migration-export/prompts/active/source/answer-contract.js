// AI 回答合同：保留原文，并以结构化主张与证据引用决定动作是否可落地

export const ANSWER_CONTRACT_SCHEMA_VERSION = 'answer.v1';

export const COMPLETION_STATUSES = Object.freeze([
  'COMPLETE', 'PARTIAL', 'EMPTY', 'TOOL_LIMIT', 'PROVIDER_ERROR',
]);
export const EVIDENCE_STATUSES = Object.freeze([
  'READY', 'MIXED', 'DEGRADED', 'MISSING', 'UNSUPPORTED', 'UNASSESSED',
]);
export const ANSWER_MODES = Object.freeze(['GENERIC', 'PERSONALIZED', 'SCENARIO_ONLY']);
export const ACTION_STATUSES = Object.freeze(['NONE', 'PROPOSED', 'BLOCKED', 'CONFIRMATION_REQUIRED']);
export const CLAIM_KINDS = Object.freeze(['FACT', 'INFERENCE', 'SCENARIO', 'RECOMMENDATION']);
export const SUPPORT_STATUSES = Object.freeze(['SUPPORTED', 'PARTIALLY_SUPPORTED', 'UNSUPPORTED']);
export const UNCERTAINTY_LEVELS = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'UNKNOWN']);
export const ACTION_TYPES = Object.freeze(['MEMO', 'TODO', 'LEDGER', 'REVIEW']);

const hasValue = value => value !== null && value !== undefined && value !== '';
const unique = values => [...new Set(values)];
const asString = value => (typeof value === 'string' ? value : '');
const isContentOnlyContract = value => value && typeof value === 'object' && !Array.isArray(value)
  && typeof value.content === 'string'
  && (!Array.isArray(value.claims) || !Array.isArray(value.proposedActions)
    || (value.claims.length === 0 && value.proposedActions.length === 0));
const normalizeScopeRefs = value => (Array.isArray(value)
  ? unique(value.map(asString).map(item => item.trim()).filter(Boolean))
  : []);

const normalizeEvidenceRef = input => {
  if (typeof input === 'string') {
    return {
      callId: input.trim(),
      domain: 'unknown',
      status: 'READY',
      required: true,
      requiredFor: [],
      source: null,
      observedAt: null,
      reason: null,
    };
  }
  if (!input || typeof input !== 'object') {
    return {
      callId: '',
      domain: 'unknown',
      status: 'MISSING',
      required: true,
      requiredFor: [],
      source: null,
      observedAt: null,
      reason: null,
    };
  }
  return {
    callId: asString(input.callId).trim(),
    domain: asString(input.domain).trim() || 'unknown',
    status: asString(input.status).trim().toUpperCase() || 'MISSING',
    required: input.required !== false,
    requiredFor: Array.isArray(input.requiredFor) ? unique(input.requiredFor.map(asString).filter(Boolean)) : [],
    ...(Array.isArray(input.entityRefs) ? { entityRefs: normalizeScopeRefs(input.entityRefs) } : {}),
    ...(Array.isArray(input.fieldRefs) ? { fieldRefs: normalizeScopeRefs(input.fieldRefs) } : {}),
    source: hasValue(input.source) ? input.source : null,
    observedAt: hasValue(input.observedAt) ? input.observedAt : null,
    reason: hasValue(input.reason) ? input.reason : null,
  };
};

const isRequiredEvidence = ref => ref.required !== false
  && !ref.requiredFor.some(value => ['OPTIONAL', 'OPTIONAL_CONTEXT'].includes(value));

const auditClaim = (claim, index) => {
  const id = asString(claim?.id).trim() || `claim-${index + 1}`;
  const evidenceRefs = (Array.isArray(claim?.evidenceRefs) ? claim.evidenceRefs : [])
    .map(normalizeEvidenceRef);
  const auditErrors = [];
  const requiredRefs = evidenceRefs.filter(isRequiredEvidence);

  requiredRefs.forEach(ref => {
    if (!ref.callId) auditErrors.push('EVIDENCE_CALL_ID_REQUIRED');
    if (ref.status !== 'READY') auditErrors.push(`EVIDENCE_NOT_READY:${ref.status}`);
  });

  const readyRequired = requiredRefs.length > 0
    && requiredRefs.every(ref => ref.callId && ref.status === 'READY');
  const hasPartial = requiredRefs.some(ref => ref.callId && ref.status === 'READY')
    && requiredRefs.some(ref => !ref.callId || ref.status !== 'READY');
  const supportStatus = requiredRefs.length === 0
    ? 'UNSUPPORTED'
    : (readyRequired ? 'SUPPORTED' : (hasPartial ? 'PARTIALLY_SUPPORTED' : 'UNSUPPORTED'));

  return {
    id,
    text: asString(claim?.text),
    kind: CLAIM_KINDS.includes(claim?.kind) ? claim.kind : 'INFERENCE',
    evidenceRefs,
    supportStatus,
    uncertainty: UNCERTAINTY_LEVELS.includes(claim?.uncertainty) ? claim.uncertainty : 'UNKNOWN',
    conditions: Array.isArray(claim?.conditions) ? claim.conditions.map(asString).filter(Boolean) : [],
    invalidators: Array.isArray(claim?.invalidators) ? claim.invalidators.map(asString).filter(Boolean) : [],
    auditErrors: unique(auditErrors),
  };
};

const normalizeAction = action => ({
  ...action,
  type: ACTION_TYPES.includes(action?.type) ? action.type : 'REVIEW',
  sourceClaimIds: Array.isArray(action?.sourceClaimIds)
    ? unique(action.sourceClaimIds.map(asString).map(value => value.trim()).filter(Boolean))
    : [],
  requiresConfirmation: true,
});

export const normalizeAnswerContract = (input = {}, fallbackContent = '') => {
  const content = typeof input.content === 'string' ? input.content : fallbackContent;
  const claims = (Array.isArray(input.claims) ? input.claims : []).map(auditClaim);
  const proposedActions = (Array.isArray(input.proposedActions) ? input.proposedActions : [])
    .map(normalizeAction);
  return {
    schemaVersion: ANSWER_CONTRACT_SCHEMA_VERSION,
    content,
    claims,
    proposedActions,
    completionStatus: COMPLETION_STATUSES.includes(input.completionStatus) ? input.completionStatus : 'COMPLETE',
    evidenceStatus: EVIDENCE_STATUSES.includes(input.evidenceStatus) ? input.evidenceStatus : null,
    answerMode: ANSWER_MODES.includes(input.answerMode) ? input.answerMode : 'GENERIC',
    actionStatus: ACTION_STATUSES.includes(input.actionStatus) ? input.actionStatus : null,
  };
};

export const auditAnswerContract = (input = {}, fallbackContent = '') => {
  const normalized = normalizeAnswerContract(input, fallbackContent);
  const claimIds = new Set(normalized.claims.map(claim => claim.id));
  const claimAudit = normalized.claims.map(claim => ({
    claimId: claim.id,
    supportStatus: claim.supportStatus,
    evidenceRefs: claim.evidenceRefs,
    uncertainty: claim.uncertainty,
    invalidators: claim.invalidators,
    errors: claim.auditErrors,
  }));
  const actionAudit = [];
  const acceptedActions = [];

  normalized.proposedActions.forEach((action, index) => {
    const missingIds = action.sourceClaimIds.filter(id => !claimIds.has(id));
    if (action.sourceClaimIds.length === 0) {
      actionAudit.push({ index, type: action.type, status: 'REJECTED', reason: 'ACTION_SOURCE_CLAIMS_REQUIRED' });
      return;
    }
    if (missingIds.length > 0) {
      actionAudit.push({ index, type: action.type, status: 'REJECTED', reason: 'ACTION_SOURCE_CLAIM_NOT_FOUND', missingIds });
      return;
    }
    acceptedActions.push(action);
    actionAudit.push({ index, type: action.type, status: 'ACCEPTED', sourceClaimIds: action.sourceClaimIds });
  });

  const statuses = normalized.claims.map(claim => claim.supportStatus);
  const evidenceStatus = normalized.evidenceStatus || (
    statuses.length === 0
      ? 'UNSUPPORTED'
      : (statuses.every(status => status === 'SUPPORTED')
        ? 'READY'
        : (statuses.some(status => status === 'SUPPORTED') ? 'MIXED' : 'UNSUPPORTED'))
  );
  const rejectedActions = actionAudit.some(item => item.status === 'REJECTED');
  const actionStatus = acceptedActions.length === 0
    ? (rejectedActions ? 'BLOCKED' : 'NONE')
    : (acceptedActions.some(action => action.requiresConfirmation) ? 'CONFIRMATION_REQUIRED' : 'PROPOSED');

  return {
    ...normalized,
    evidenceStatus,
    actionStatus,
    proposedActions: acceptedActions,
    claimAudit,
    actionAudit,
    audit: { claimAudit, actionAudit },
  };
};

export const createUnassessedFallback = content => auditAnswerContract({
  content,
  claims: [],
  proposedActions: [],
  evidenceStatus: 'UNASSESSED',
  actionStatus: 'NONE',
});

export const parseAnswerContract = (input, fallbackContent = '') => {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (isContentOnlyContract(input)) return createUnassessedFallback(input.content);
    return auditAnswerContract(input, fallbackContent);
  }
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (isContentOnlyContract(parsed)) return createUnassessedFallback(parsed.content);
        return auditAnswerContract(parsed, fallbackContent);
      }
    } catch {
      // Provider 普通文本不是合同 JSON，必须按原文返回。
    }
    return createUnassessedFallback(input);
  }
  return createUnassessedFallback(fallbackContent);
};

const scopeValues = (value, key) => normalizeScopeRefs(value?.[key]);
const scopeValueMatches = (available, requested) => {
  const normalized = new Set(available.map(value => value.toLowerCase()));
  return requested.every(value => normalized.has(value.toLowerCase()));
};
const scopeValueIntersects = (available, requested) => {
  const normalized = new Set(available.map(value => value.toLowerCase()));
  return requested.some(value => normalized.has(value.toLowerCase()));
};

// 这些工具可以提供解释上下文，但其结果本身不是可执行交易所需的硬证据。
// 具体行情/NAV 工具仍可通过 READY + 原生证据支持 PRECISION_TRADE。
const CONTEXT_ONLY_PRECISION_TOOLS = new Set([
  'get_financial_news',
  'search_fund_products',
  'google_macro_search',
  'tavily_news_search',
  'exa_research',
  'get_fund_history_data',
  'get_fund_comparison',
  'get_fund_risk_metrics',
  'get_market_historical_intraday',
  'get_index_valuation',
  'get_cross_asset_data',
  'get_bond_market_data',
  'get_macro_data',
  'get_market_opportunities',
  'get_recent_scores',
  'get_archive_market_history',
  'get_market_microstructure',
  'generate_trend_chart',
  'execute_javascript',
]);

const getExecutionEvidenceBoundary = (record, evidence, ref, claimKind = '') => {
  const requiredFor = Array.isArray(ref?.requiredFor) ? ref.requiredFor : [];
  const qualityFlags = new Set((evidence || []).flatMap(item => (
    Array.isArray(item?.qualityFlags) ? item.qualityFlags : []
  )));
  const isFactClaim = String(claimKind || '').toUpperCase() === 'FACT';
  if (isFactClaim && qualityFlags.has('NOT_FACT_EVIDENCE')) return 'NOT_FACT_EVIDENCE';
  if ((requiredFor.includes('MARKET_PERMISSION') || requiredFor.includes('PRECISION_TRADE'))
    && qualityFlags.has('NOT_MARKET_EVIDENCE')) return 'NOT_MARKET_EVIDENCE';
  if (requiredFor.includes('PRECISION_TRADE')
    && CONTEXT_ONLY_PRECISION_TOOLS.has(record?.toolName)) {
    return 'CONTEXT_ONLY_NOT_PRECISION_TRADE_EVIDENCE';
  }
  return null;
};

const evidenceMatchesScope = (evidence, ref) => {
  const entityRefs = scopeValues(evidence, 'entityRefs');
  const fieldRefs = scopeValues(evidence, 'fieldRefs');
  const requestedEntities = ref.entityRefs || [];
  const requestedFields = ref.fieldRefs || [];
  return (requestedEntities.length === 0 || scopeValueIntersects(entityRefs, requestedEntities))
    && (requestedFields.length === 0 || scopeValueIntersects(fieldRefs, requestedFields));
};

const scopeIsCovered = (evidence, ref) => {
  const requestedEntities = ref.entityRefs || [];
  const requestedFields = ref.fieldRefs || [];
  const entityCovered = requestedEntities.every(requested => evidence.some(item => (
    scopeValueMatches(scopeValues(item, 'entityRefs'), [requested])
  )));
  const fieldCovered = requestedFields.every(requested => evidence.some(item => (
    scopeValueMatches(scopeValues(item, 'fieldRefs'), [requested])
  )));
  return entityCovered && fieldCovered;
};

const getScopedEvidenceStatus = (evidence, fallbackStatus) => {
  const statuses = evidence.map(item => asString(item?.status).trim().toUpperCase() || fallbackStatus);
  if (statuses.length === 0) return 'MISSING';
  if (statuses.length === 1) return statuses[0];
  if (statuses.some(status => status === 'ERROR')) return 'ERROR';
  if (statuses.every(status => status === 'DISABLED')) return 'DISABLED';
  if (statuses.some(status => status !== 'READY')) return 'DEGRADED';
  return 'READY';
};

const bindEvidenceRef = (input, evidenceRecords, claimKind = '') => {
  const ref = normalizeEvidenceRef(input);
  const record = ref.callId ? evidenceRecords.get(ref.callId) : null;
  if (!record) {
    return {
      ...ref,
      status: 'MISSING',
      reason: ref.reason || (ref.callId ? 'EVIDENCE_CALL_NOT_FOUND' : 'EVIDENCE_CALL_ID_REQUIRED'),
    };
  }

  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  const hasScope = (ref.entityRefs || []).length > 0 || (ref.fieldRefs || []).length > 0;
  const selectedEvidence = hasScope ? evidence.filter(item => evidenceMatchesScope(item, ref)) : evidence;
  if (hasScope && (!scopeIsCovered(selectedEvidence, ref) || selectedEvidence.length === 0)) {
    return {
      ...ref,
      status: 'MISSING',
      reason: 'EVIDENCE_SCOPE_NOT_FOUND',
    };
  }

  const source = selectedEvidence.find(item => hasValue(item?.source))?.source ?? null;
  const observedAt = selectedEvidence.find(item => hasValue(item?.observedAt))?.observedAt ?? null;
  const reason = selectedEvidence.find(item => hasValue(item?.reason))?.reason ?? null;
  const executionBoundary = getExecutionEvidenceBoundary(record, selectedEvidence, ref, claimKind);
  return {
    ...ref,
    status: executionBoundary
      ? 'DEGRADED'
      : (hasScope
      ? getScopedEvidenceStatus(selectedEvidence, asString(record.status).trim().toUpperCase() || 'MISSING')
      : (asString(record.status).trim().toUpperCase() || 'MISSING')),
    ...(source !== null ? { source } : {}),
    ...(observedAt !== null ? { observedAt } : {}),
    ...((reason !== null || executionBoundary) ? { reason: reason || executionBoundary } : {}),
  };
};

export const bindAnswerContractEvidence = (input = {}, evidenceRecords = new Map()) => {
  const records = evidenceRecords instanceof Map ? evidenceRecords : new Map();
  const boundClaims = (Array.isArray(input.claims) ? input.claims : []).map(claim => ({
    ...claim,
    evidenceRefs: (Array.isArray(claim?.evidenceRefs) ? claim.evidenceRefs : [])
      .map(ref => bindEvidenceRef(ref, records, claim?.kind)),
  }));
  const audited = auditAnswerContract({
    ...input,
    claims: boundClaims,
    evidenceStatus: input.evidenceStatus === 'UNASSESSED' ? 'UNASSESSED' : null,
  }, typeof input.content === 'string' ? input.content : '');
  return { ...input, ...audited };
};

const enumProperty = values => ({ type: 'string', enum: [...values] });

const strictifyObjectSchema = node => {
  if (Array.isArray(node)) return node.map(strictifyObjectSchema);
  if (!node || typeof node !== 'object') return node;
  const normalized = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, strictifyObjectSchema(value)]),
  );
  if (normalized.type === 'object' && normalized.properties) {
    normalized.additionalProperties = false;
    normalized.required = Object.keys(normalized.properties);
  }
  return normalized;
};

export const buildAnswerContractSchema = provider => {
  const schema = {
    type: 'object',
    ...(provider === 'gemini' ? {} : { additionalProperties: false }),
    required: ['content', 'claims', 'proposedActions'],
    properties: {
      content: { type: 'string' },
      claims: {
        type: 'array',
        items: {
          type: 'object',
          ...(provider === 'gemini' ? {} : { additionalProperties: false }),
          required: ['id', 'text', 'kind', 'evidenceRefs'],
          properties: {
            id: { type: 'string' },
            text: { type: 'string' },
            kind: enumProperty(CLAIM_KINDS),
            evidenceRefs: {
              type: 'array',
              items: {
                type: 'object',
                ...(provider === 'gemini' ? {} : { additionalProperties: false }),
                required: ['callId', 'domain', 'status'],
                properties: {
                  callId: { type: 'string' },
                  domain: { type: 'string' },
                  status: { type: 'string' },
                  required: { type: 'boolean' },
                  requiredFor: { type: 'array', items: { type: 'string' } },
                  entityRefs: { type: 'array', items: { type: 'string' }, description: '可选：该 claim 实际引用的实体标识；仅填写证据明确覆盖的实体' },
                  fieldRefs: { type: 'array', items: { type: 'string' }, description: '可选：该 claim 实际引用的字段标识；仅填写证据明确覆盖的字段' },
                },
              },
            },
            supportStatus: enumProperty(SUPPORT_STATUSES),
            uncertainty: enumProperty(UNCERTAINTY_LEVELS),
            conditions: { type: 'array', items: { type: 'string' } },
            invalidators: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      proposedActions: {
        type: 'array',
        items: {
          type: 'object',
          ...(provider === 'gemini' ? {} : { additionalProperties: false }),
          required: ['type', 'sourceClaimIds', 'requiresConfirmation'],
          properties: {
            type: enumProperty(ACTION_TYPES),
            sourceClaimIds: { type: 'array', items: { type: 'string' } },
            requiresConfirmation: { type: 'boolean' },
          },
        },
      },
      completionStatus: enumProperty(COMPLETION_STATUSES),
      evidenceStatus: enumProperty(EVIDENCE_STATUSES),
      answerMode: enumProperty(ANSWER_MODES),
      actionStatus: enumProperty(ACTION_STATUSES),
    },
  };
  return provider === 'gemini' ? schema : strictifyObjectSchema(schema);
};

export const createUnsupportedFallback = content => auditAnswerContract({
  content,
  claims: [],
  proposedActions: [],
  evidenceStatus: 'UNSUPPORTED',
  actionStatus: 'NONE',
});

const actionTypeOf = action => {
  if (action?.toolType) return String(action.toolType).toUpperCase();
  if (action?.reviewType) return 'SCORE_RECORD';
  if (action?.manageType) return 'TODO';
  if (action?.actionType && action?.fundCode) return 'LEDGER';
  return String(action?.type || '').toUpperCase();
};
const containsTradeAmount = value => /(?:买入|卖出|申购|赎回|加仓|减仓)\s*[\d,.]+\s*(?:元|%)/i.test(String(value || ''));

// 持久化前的确定性动作门：DATA_GAP 的金额待办只能作为明确需要用户确认的候选计划落地，不能放宽账本写入边界。
export const evaluateActionGate = action => {
  const evidenceMode = action?.evidenceMode;
  const evidenceStatus = action?.evidenceStatus;
  if (!evidenceMode && !evidenceStatus) return { allowed: true, reason: null };

  const type = actionTypeOf(action);
  if (['UNSUPPORTED', 'UNASSESSED'].includes(evidenceStatus)) {
    return {
      allowed: false,
      reason: evidenceStatus === 'UNASSESSED' ? 'UNASSESSED_EVIDENCE' : 'UNSUPPORTED_EVIDENCE',
    };
  }
  if (evidenceMode !== 'DATA_GAP') return { allowed: true, reason: null };

  if (type === 'MEMO') {
    const memoText = `${action.coreLogic || ''}\n${action.condition || ''}\n${action.conditions || ''}`;
    if (!memoText.trim() || containsTradeAmount(memoText)) {
      return { allowed: false, reason: 'DATA_GAP_MEMO_REQUIRES_CONDITION_ONLY' };
    }
    return { allowed: true, reason: null };
  }
  if (type === 'TODO') {
    const hasTradeAmount = action.amount != null
      || action.tradeAmount != null
      || action.targetAmount != null;
    if (hasTradeAmount && action.requiresConfirmation === true) {
      return { allowed: true, reason: null };
    }
    const isObserveOnly = action.tradeDirection === 'observe'
      && !hasTradeAmount
      && String(action.condition || '').trim().length > 0;
    return isObserveOnly
      ? { allowed: true, reason: null }
      : { allowed: false, reason: hasTradeAmount
        ? 'DATA_GAP_TODO_CONFIRMATION_REQUIRED'
        : 'DATA_GAP_TODO_OBSERVE_ONLY' };
  }
  if (type === 'LEDGER') {
    const isUserFact = action.userStatedFact === true
      && action.factOrigin === 'USER_MESSAGE'
      && action.requiresConfirmation === true;
    return isUserFact
      ? { allowed: true, reason: null }
      : { allowed: false, reason: 'DATA_GAP_LEDGER_REQUIRES_USER_FACT' };
  }
  if (type === 'SCORE_RECORD' || type === 'REVIEW') {
    return action.reviewType === 'DEGRADED_ATTEMPT'
      ? { allowed: true, reason: null }
      : { allowed: false, reason: 'DATA_GAP_OFFICIAL_REVIEW_BLOCKED' };
  }
  return { allowed: false, reason: 'DATA_GAP_ACTION_TYPE_BLOCKED' };
};

export const repairAnswerContractOnce = ({ candidate, originalContract, originalContent, attempt = 1 }) => {
  const fallback = createUnsupportedFallback(originalContent);
  if (attempt > 1) return { ...fallback, repairStatus: 'REJECTED_RETRY_LIMIT' };
  const repaired = auditAnswerContract(candidate, originalContent);
  if (repaired.content !== originalContent) return { ...fallback, repairStatus: 'REJECTED_CONTENT_CHANGED' };
  const originalClaimCount = Array.isArray(originalContract?.claims)
    ? originalContract.claims.length
    : (Array.isArray(candidate?.claims) ? candidate.claims.length : 0);
  if (repaired.claims.length > originalClaimCount) return { ...fallback, repairStatus: 'REJECTED_CLAIMS_ADDED' };
  return { ...repaired, repairStatus: 'REPAIRED_ONCE' };
};
