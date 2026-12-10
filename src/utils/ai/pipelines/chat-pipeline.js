// 聊天对话管道 — 使用 Adapter + ToolRegistry 驱动工具循环
import { ToolResultChannel } from '../tools/channel';
import { estimateTokens } from '../providers/shared';
import { debugLog } from '../../debugLog';
import { createToolBudget, getEffectiveToolLoopLimit } from '../tool-budget';
import { createSystemEvidence } from '../evidence/tool-result';
import { emitEvidenceTelemetry, sanitizeTelemetryReason } from '../evidence/telemetry';
import {
  bindAnswerContractEvidence,
  parseAnswerContract,
  repairAnswerContractOnce,
} from '../answer-contract';
import {
  assessMarketDecisionCompleteness,
  buildMarketDecisionCompletionPrompt,
  MARKET_DECISION_ANALYSIS,
  buildMarketReviewSnapshotCompletionPrompt,
} from '../market-decision-mode';

const TOOL_LABELS_MAP = {
  'get_archive_market_history': '🗂️ 读取只读归档历史',
  'get_realtime_fund_data': '📊 读取最新确认净值',
  'get_batch_fund_data': '📊 批量拉取基金数据',
  'get_fund_history_data': '📈 回溯历史走势',
  'get_fund_comparison': '⚖️ 多维度对比分析',
  'get_financial_news': '📰 速览财经快讯',
  'search_fund_products': '🔎 检索候选基金',
  'get_market_opportunities': '🧭 读取市场机会池',
  'upsert_market_opportunities': '🧭 更新市场机会池',
  'google_macro_search': '🌐 检索宏观政策',
  'tavily_news_search': '🔍 搜索相关资讯',
  'exa_research': '📚 研读深度研报',
  'get_fund_transaction_history': '🧾 查阅交易流水',
  'get_market_historical_intraday': '📉 加载 K 线数据',
  'generate_trend_chart': '🎨 渲染走势图表',
  'execute_javascript': '⚡ 执行量化演算',
  'update_ledger': '📝 记录交易明细',
  'manage_plan_todo': '✅ 同步交易计划',
  'update_decision_memo': '🗂️ 更新战略备忘',
  'get_index_valuation': '📊 评估指数估值',
  'get_cross_asset_data': '🌍 加载跨资产全景',
  'get_bond_market_data': '🏦 解析债市数据',
  'get_macro_data': '📡 采集宏观指标',
  'get_recent_scores': '📋 读取历史市场复核',
  'store_scoring_snapshot': '💾 保存市场复核快照',
};

function _truncate(s, maxLen) {
  if (!s) return '(空)';
  if (s.length <= maxLen) return s;
  return s.substring(0, maxLen) + '…';
}

const WRITE_ACTION_TOOL_NAMES = new Set([
  'update_ledger',
  'manage_plan_todo',
  'update_decision_memo',
  'store_scoring_snapshot',
  'upsert_market_opportunities',
]);

const OPTIONAL_CONTEXT_TOOL_NAMES = new Set([
  'get_batch_fund_data',
  'get_bond_market_data',
  'get_cross_asset_data',
  'get_financial_news',
  'get_macro_data',
  'google_macro_search',
  'tavily_news_search',
  'exa_research',
]);

OPTIONAL_CONTEXT_TOOL_NAMES.add('get_archive_market_history');

const REQUIRED_EVIDENCE_USES = new Set(['MARKET_PERMISSION', 'PRECISION_TRADE']);
const OPTIONAL_EVIDENCE_USES = new Set(['OPTIONAL', 'OPTIONAL_CONTEXT']);

const isExplicitOptionalContextEvidence = item => {
  const requiredFor = Array.isArray(item?.requiredFor) ? item.requiredFor : [];
  return requiredFor.length > 0
    && requiredFor.every(use => OPTIONAL_EVIDENCE_USES.has(String(use).trim().toUpperCase()));
};

const EXPECTED_NON_BLOCKING_EVIDENCE_REASONS = new Set([
  'DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE',
  'NEWS_CONTEXT_ONLY',
]);

const getTelemetryDurationMs = record => {
  const started = record?.startedAt ? new Date(record.startedAt).getTime() : NaN;
  const completed = record?.completedAt ? new Date(record.completedAt).getTime() : NaN;
  if (Number.isFinite(started) && Number.isFinite(completed)) return Math.max(0, completed - started);
  const attempts = Array.isArray(record?.recovery?.attempts) ? record.recovery.attempts : [];
  const summed = attempts.reduce((total, attempt) => total + (Number.isFinite(attempt?.durationMs) ? attempt.durationMs : 0), 0);
  return Number.isFinite(summed) ? summed : 0;
};

const buildToolTelemetryEvent = (toolCall, record) => {
  const evidence = Array.isArray(record?.evidence) ? record.evidence[0] : null;
  const recovery = record?.recovery || {};
  return {
    route: 'full_review',
    toolName: record?.toolName || toolCall?.name || 'unknown_tool',
    domain: OPTIONAL_CONTEXT_TOOL_NAMES.has(record?.toolName || toolCall?.name) ? 'optional' : 'core',
    finalStatus: record?.status || 'ERROR',
    reasonCode: sanitizeTelemetryReason(record?.safeError || recovery.reasonCode || evidence?.reason),
    source: evidence?.source || recovery.source || 'tool_runtime',
    durationMs: getTelemetryDurationMs(record),
    attemptCount: Number.isInteger(recovery.attemptCount) && recovery.attemptCount > 0 ? recovery.attemptCount : 1,
    retried: Boolean(recovery.retried),
    fallbackUsed: Boolean(recovery.fallbackUsed),
    recovered: Boolean(recovery.recovered),
    cancelled: Boolean(recovery.cancelled),
    createdAt: record?.completedAt || new Date().toISOString(),
  };
};

const buildCancelledToolRecord = (toolCall, completedAt) => ({
  toolName: toolCall?.name || 'unknown_tool',
  status: 'CANCELLED',
  safeError: 'USER_CANCELLED',
  completedAt,
  recovery: {
    status: 'CANCELLED',
    reasonCode: 'USER_CANCELLED',
    source: 'tool_runtime',
    recovered: false,
    retried: false,
    fallbackUsed: false,
    cancelled: true,
    attemptCount: 1,
    attempts: [],
  },
});

const queueToolTelemetry = (toolCall, record, ctx) => {
  if (!record) return;
  const writer = ctx.telemetryWriter || emitEvidenceTelemetry;
  try {
    Promise.resolve(writer({
      firestoreContext: ctx.firestoreContext,
      event: buildToolTelemetryEvent(toolCall, record),
      signal: ctx.signal,
    })).catch(error => {
      debugLog(`[Evidence telemetry] skipped: ${String(error?.code || error?.name || 'WRITE_FAILED')}`);
    });
  } catch (error) {
    debugLog(`[Evidence telemetry] skipped: ${String(error?.code || error?.name || 'WRITE_FAILED')}`);
  }
};

const queueCancelledToolTelemetry = (toolCalls, channel, ctx) => {
  const completedAt = new Date().toISOString();
  // Cancellation telemetry is metadata-only and may still be persisted after
  // the request signal is aborted; no tool result or pending action is created.
  const cancellationCtx = { ...ctx, signal: null };
  for (const toolCall of toolCalls) {
    const record = channel.getRecord(toolCall.id)
      || buildCancelledToolRecord(toolCall, completedAt);
    queueToolTelemetry(toolCall, record, cancellationCtx);
  }
};

const createProviderRequestContext = ctx => ctx;

const ENTITY_REF_KEYS = new Set(['fundCode', 'code', 'instrument', 'entityRef', 'entityId', 'entityRefs']);

const collectEvidenceEntityDetails = data => {
  const refs = new Set();
  const labels = new Map();
  const visit = (value, key = '') => {
    if (value == null) return;
    if (Array.isArray(value)) {
      value.forEach(item => visit(item, key));
      return;
    }
    if (typeof value !== 'object') {
      if (ENTITY_REF_KEYS.has(key)) refs.add(String(value).trim());
      return;
    }
    const refEntry = Object.entries(value).find(([childKey, childValue]) => (
      ENTITY_REF_KEYS.has(childKey) && typeof childValue !== 'object' && childValue != null
    ));
    const nameEntry = Object.entries(value).find(([childKey, childValue]) => (
      ['name', 'fundName', 'instrumentName', 'entityName'].includes(childKey)
      && typeof childValue === 'string'
      && childValue.trim()
    ));
    if (refEntry) {
      const ref = String(refEntry[1]).trim();
      refs.add(ref);
      if (nameEntry) labels.set(ref, `${nameEntry[1].trim()} (${ref})`);
    }
    Object.entries(value).forEach(([childKey, childValue]) => visit(childValue, childKey));
  };
  visit(data);
  return {
    refs: [...refs].filter(Boolean),
    labels: [...labels.values()],
  };
};

const aggregateEvidenceIssues = issues => {
  const grouped = new Map();
  for (const issue of issues || []) {
    const canonicalKey = JSON.stringify([
      issue.toolName || '',
      issue.status || '',
      issue.reason || '',
      issue.source || '',
    ]);
    const collectUniqueStrings = values => [...new Set(values
      .filter(value => value != null && String(value).trim())
      .map(value => String(value).trim()))];
    const callIds = collectUniqueStrings([
      ...(Array.isArray(issue.callIds) ? issue.callIds : []),
      issue.callId,
    ]);
    const observedAts = collectUniqueStrings([
      ...(Array.isArray(issue.observedAts) ? issue.observedAts : []),
      issue.observedAt,
    ]);
    const fetchedAts = collectUniqueStrings([
      ...(Array.isArray(issue.fetchedAts) ? issue.fetchedAts : []),
      issue.fetchedAt,
    ]);
    const timestamps = collectUniqueStrings([
      ...(Array.isArray(issue.timestamps) ? issue.timestamps : []),
      ...observedAts,
      ...fetchedAts,
    ]);
    const entityRefs = Array.isArray(issue.entityRefs)
      ? issue.entityRefs.map(value => String(value).trim()).filter(Boolean)
      : [];
    const entityLabels = Array.isArray(issue.entityLabels)
      ? issue.entityLabels.map(value => String(value).trim()).filter(Boolean)
      : [];
    const existing = grouped.get(canonicalKey);
    if (!existing) {
      grouped.set(canonicalKey, {
        ...issue,
        callIds,
        observedAts,
        fetchedAts,
        timestamps,
        entityRefs: [...new Set(entityRefs)],
        entityLabels: [...new Set(entityLabels)],
        requiredFor: Array.isArray(issue.requiredFor) ? [...new Set(issue.requiredFor)] : [],
      });
      continue;
    }
    existing.callIds = [...new Set([...(existing.callIds || []), ...callIds])];
    existing.observedAts = [...new Set([...(existing.observedAts || []), ...observedAts])];
    existing.fetchedAts = [...new Set([...(existing.fetchedAts || []), ...fetchedAts])];
    existing.timestamps = [...new Set([...(existing.timestamps || []), ...timestamps])];
    existing.entityRefs = [...new Set([...(existing.entityRefs || []), ...entityRefs])];
    existing.entityLabels = [...new Set([...(existing.entityLabels || []), ...entityLabels])];
    existing.requiredFor = [...new Set([...(existing.requiredFor || []), ...(issue.requiredFor || [])])];
  }
  return [...grouped.values()];
};

const summarizeEvidenceIssues = issues => {
  const consolidatedIssues = aggregateEvidenceIssues(issues);
  const actionableIssues = consolidatedIssues.filter(issue => (
    !EXPECTED_NON_BLOCKING_EVIDENCE_REASONS.has(issue.reason)
  ));
  const expectedBoundaryReasons = consolidatedIssues
    .filter(issue => EXPECTED_NON_BLOCKING_EVIDENCE_REASONS.has(issue.reason))
    .reduce((counts, issue) => {
      const reason = issue.reason || 'UNKNOWN_REASON';
      counts[reason] = (counts[reason] || 0) + 1;
      return counts;
    }, {});
  const issueSummaries = actionableIssues.map(issue => ({
    toolName: issue.toolName || 'unknown_tool',
    status: issue.status || 'UNKNOWN',
    reason: issue.reason || 'UNKNOWN_REASON',
    source: issue.source || 'UNKNOWN_SOURCE',
    callCount: Array.isArray(issue.callIds) ? issue.callIds.length : 0,
    entityCount: Array.isArray(issue.entityRefs) ? issue.entityRefs.length : 0,
  }));
  return {
    semanticIssueCount: consolidatedIssues.length,
    expectedBoundaryCount: consolidatedIssues.length - actionableIssues.length,
    actionableIssueCount: actionableIssues.length,
    expectedBoundaryReasons,
    errorCount: consolidatedIssues.filter(issue => issue.status === 'ERROR').length,
    dataBoundaryCount: consolidatedIssues.filter(issue => ['DEGRADED', 'DISABLED'].includes(issue.status)).length,
    issueSummaries,
  };
};

const EVIDENCE_REASON_LABELS = {
  DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE: '日线 OHLCV 无法还原价量分布',
  PARTIAL_INDICATOR_WINDOWS: '指标计算窗口不完整',
  MISSING_VALUATION_OBSERVED_AT: '估值缺少观测时间',
  MISSING_PREVIOUS_CLOSE: '缺少前收盘价',
  QUOTE_STALE: '行情已过期',
  MISSING_SOURCE_OBSERVED_AT: '数据源缺少观测时间',
  NEWS_CONTEXT_ONLY: '新闻仅作背景参考',
};

const hasBlockingEvidence = (toolCall, record) => {
  if (!record) return false;
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  if (evidence.length === 0) return !OPTIONAL_CONTEXT_TOOL_NAMES.has(record.toolName || toolCall?.name);
  const nonReady = evidence.filter(item => item.status !== 'READY');
  if (nonReady.length === 0) return false;
  if (nonReady.some(item => Array.isArray(item.requiredFor)
    && item.requiredFor.some(use => REQUIRED_EVIDENCE_USES.has(use)))) return true;
  if (OPTIONAL_CONTEXT_TOOL_NAMES.has(record.toolName || toolCall?.name)) return false;
  return evidence.every(item => item.status !== 'READY');
};

const collectEvidenceIssues = (toolCalls, channel) => toolCalls.flatMap(toolCall => {
  const record = channel.getRecord(toolCall.id);
  if (!record || record.status === 'READY') return [];
  const nonReadyEvidence = (record.evidence || []).filter(item => item.status !== 'READY');
  const evidence = nonReadyEvidence.length > 0 ? nonReadyEvidence : [{
    status: record.status,
    reason: record.safeError || 'NON_READY_TOOL_RESULT',
    source: 'TOOL_RUNTIME',
    fetchedAt: record.completedAt,
  }];
  return evidence.map(item => {
    const entityDetails = collectEvidenceEntityDetails(item.data);
    return {
      callId: record.callIdentity,
      toolName: record.toolName || toolCall.name,
      toolStatus: record.status,
      status: item.status || record.status,
      reason: item.reason || record.safeError || 'NON_READY_TOOL_RESULT',
      source: item.source || 'UNKNOWN_SOURCE',
      observedAt: item.observedAt || null,
      fetchedAt: item.fetchedAt || record.completedAt || null,
      requiredFor: Array.isArray(item.requiredFor) ? item.requiredFor : [],
      entityRefs: entityDetails.refs,
      entityLabels: entityDetails.labels,
    };
  });
});

const formatEvidenceIssues = issues => {
  const consolidatedIssues = aggregateEvidenceIssues(issues);
  const actionableIssues = consolidatedIssues.filter(issue => (
    !EXPECTED_NON_BLOCKING_EVIDENCE_REASONS.has(issue.reason)
  ));
  if (actionableIssues.length === 0) return '';
  const rows = actionableIssues.map(issue => {
    const reason = EVIDENCE_REASON_LABELS[issue.reason] || issue.reason || '未知原因';
    return `- \`${issue.toolName}\` · ${issue.status} · ${reason} · ${issue.source}`;
  });
  const rowsWithEntities = rows.map((row, index) => {
    const issue = actionableIssues[index];
    const entityRefs = issue.entityRefs || [];
    const entityLabels = issue.entityLabels || [];
    const displayedEntities = [
      ...entityLabels,
      ...entityRefs.filter(ref => !entityLabels.some(label => label.endsWith(`(${ref})`))),
    ];
    return displayedEntities.length > 0
      ? `${row} · 影响 ${entityRefs.length || displayedEntities.length} 个实体（${displayedEntities.join('、')}）`
      : row;
  });
  return [
    `### ℹ️ 数据边界（${actionableIssues.length}）`,
    '以下数据尚未达到 READY；正文保留，列表仅展示需要补齐的可行动证据：',
    ...rowsWithEntities,
  ].join('\n');
};

const getEvidenceRefs = action => Array.isArray(action?.evidenceRefs)
  ? [...new Set(action.evidenceRefs.filter(ref => typeof ref === 'string' && ref.trim()))]
  : [];

const hasUsableEvidenceWithOnlyExpectedBoundaries = record => {
  if (!record || record.status === 'ERROR') return false;
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  const readyEvidence = evidence.filter(item => item?.status === 'READY');
  const nonReadyEvidence = evidence.filter(item => item?.status !== 'READY');
  if (nonReadyEvidence.length === 0) return false;
  return nonReadyEvidence.every(item => (
    isExplicitOptionalContextEvidence(item)
    || (readyEvidence.length > 0
      && EXPECTED_NON_BLOCKING_EVIDENCE_REASONS.has(item?.reason)
      && !(Array.isArray(item?.requiredFor)
        && item.requiredFor.some(use => REQUIRED_EVIDENCE_USES.has(use))))
  ));
};

const isSafeDataGapAction = action => {
  if (action?.evidenceMode !== 'DATA_GAP') return false;
  if (action?.toolType === 'memo') return true;
  if (action?.toolType !== 'todo') return false;
  return action.tradeDirection === 'observe'
    && action.amount == null
    && action.tradeAmount == null
    && action.targetAmount == null;
};

const EXECUTION_GRADE_LEDGER_TOOLS = new Set([
  'get_realtime_fund_data',
  'get_batch_fund_data',
  'get_fund_transaction_history',
]);

const isDeclaredEvidenceReady = record => {
  if (!record || record.status !== 'READY') return false;
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  if (evidence.length === 0 || evidence.some(item => item?.status !== 'READY')) return false;
  return true;
};

const isExecutionGradeLedgerEvidenceReady = record => {
  if (!EXECUTION_GRADE_LEDGER_TOOLS.has(record?.toolName) || !isDeclaredEvidenceReady(record)) {
    return false;
  }
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  const qualityFlags = new Set(evidence.flatMap(item => (
    Array.isArray(item?.qualityFlags) ? item.qualityFlags : []
  )));
  return !qualityFlags.has('NOT_FACT_EVIDENCE') && !qualityFlags.has('NOT_MARKET_EVIDENCE');
};

const collectReferencedEvidenceIssues = (evidenceRefs, evidenceRecords) => evidenceRefs.flatMap(ref => {
  const record = evidenceRecords.get(ref);
  if (!record || record.status === 'READY') return [];
  const nonReadyEvidence = (record.evidence || []).filter(item => item.status !== 'READY');
  const evidence = nonReadyEvidence.length > 0 ? nonReadyEvidence : [{
    status: record.status,
    reason: record.safeError || 'NON_READY_TOOL_RESULT',
    source: 'TOOL_RUNTIME',
    fetchedAt: record.completedAt,
  }];
  return evidence.map(item => ({
    callId: record.callIdentity,
    toolName: record.toolName || 'unknown_tool',
    toolStatus: record.status,
    status: item.status || record.status,
    reason: item.reason || record.safeError || 'NON_READY_TOOL_RESULT',
    source: item.source || 'UNKNOWN_SOURCE',
    observedAt: item.observedAt || null,
    fetchedAt: item.fetchedAt || record.completedAt || null,
  }));
});

const collectReferencedEvidenceTrace = (evidenceRefs, evidenceRecords) => evidenceRefs.flatMap(ref => {
  const record = evidenceRecords.get(ref);
  if (!record) return [];
  const evidence = Array.isArray(record.evidence) && record.evidence.length > 0
    ? record.evidence
    : [{ status: record.status, source: 'TOOL_RUNTIME', fetchedAt: record.completedAt }];
  return evidence.map(item => ({
    callId: record.callIdentity,
    toolName: record.toolName || 'unknown_tool',
    status: item.status || record.status,
    reason: item.reason || null,
    source: item.source || 'UNKNOWN_SOURCE',
    observedAt: item.observedAt || null,
    fetchedAt: item.fetchedAt || record.completedAt || null,
    requiredFor: Array.isArray(item.requiredFor) ? item.requiredFor : [],
  }));
});

const createDegradedReviewAttempt = (action, evidenceRefs, evidenceRecords) => ({
  toolType: 'score_record',
  date: action.date,
  createdAt: action.createdAt,
  reviewType: 'DEGRADED_ATTEMPT',
  requestedReviewType: action.reviewType || null,
  evidenceMode: 'DATA_GAP',
  changeReason: action.changeReason || '依赖证据未达到 READY',
  evidenceRefs,
  evidenceStatus: 'DEGRADED',
  evidenceIssues: collectReferencedEvidenceIssues(evidenceRefs, evidenceRecords),
  evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
  assessmentContext: {
    previousPermission: action.previousPermission || action.assessmentContext?.previousPermission || null,
    permission: action.marketAssessment?.permission || action.assessmentContext?.permission || null,
    outlook7d: action.marketAssessment?.outlook7d || action.assessmentContext?.outlook7d || null,
    outlook20d: action.marketAssessment?.outlook20d || action.assessmentContext?.outlook20d || null,
    entryPlaybook: action.marketAssessment?.entryPlaybook || action.assessmentContext?.entryPlaybook || null,
    dataAsOf: action.marketAssessment?.dataAsOf || action.assessmentContext?.dataAsOf || null,
    evidence: action.marketAssessment?.evidence || action.assessmentContext?.evidence || null,
    counterEvidence: action.marketAssessment?.counterEvidence || action.assessmentContext?.counterEvidence || null,
    dataGaps: action.marketAssessment?.dataGaps || action.assessmentContext?.dataGaps || null,
    recommendedPace: action.marketAssessment?.recommendedPace || action.assessmentContext?.recommendedPace || null,
    changeTriggers: action.marketAssessment?.changeTriggers || action.assessmentContext?.changeTriggers || null,
  },
});

const resolvePendingActions = (actions, terminationReason, evidenceRecords) => actions.flatMap(action => {
  const evidenceRefs = getEvidenceRefs(action);
  const evidence = evidenceRefs.map(ref => evidenceRecords.get(ref));
  const refsAreKnown = evidenceRefs.length > 0 && evidence.every(Boolean);
  const refsAreReadEvidence = refsAreKnown
    && evidence.every(record => !WRITE_ACTION_TOOL_NAMES.has(record.toolName));
  const refsAreReady = refsAreReadEvidence && evidence.every(record => record.status === 'READY');
  const refsAreReadyForScoreRecord = refsAreReadEvidence && evidence.every(record => (
    record.status === 'READY' || hasUsableEvidenceWithOnlyExpectedBoundaries(record)
  ));

  if (action?.toolType === 'market_opportunity_record') {
    // 机会池是独立研究记录，不依赖整篇正文是否因为其它工具缺口而降级。
    // 优先校验写入工具自己的 action receipt，避免 unrelated evidence gap 把路径静默丢弃。
    const receiptId = typeof action.actionReceipt === 'string' ? action.actionReceipt.trim() : '';
    const receipt = receiptId ? evidenceRecords.get(receiptId) : null;
    if (receipt?.status === 'READY') {
      return [{
        ...action,
        evidenceStatus: action.evidenceStatus || 'READY',
        evidenceTrace: collectReferencedEvidenceTrace([receiptId], evidenceRecords),
      }];
    }
    if (!receiptId && terminationReason === 'NORMAL_COMPLETION') {
      return [{ ...action, evidenceStatus: action.evidenceStatus || 'READY' }];
    }
    return [];
  }

  if (action?.toolType === 'score_record') {
    // Preserve the model's explicit DATA_GAP declaration.  A complete set of
    // referenced reads does not turn an intentionally non-official review into
    // an official permission record; keep it as an auditable degraded attempt.
    if (action.evidenceMode === 'DATA_GAP'
      && action.reviewType !== 'DEGRADED_ATTEMPT'
      && refsAreReadEvidence) {
      return [createDegradedReviewAttempt(action, evidenceRefs, evidenceRecords)];
    }
    if (refsAreReadyForScoreRecord) return [{
      ...action,
      evidenceRefs,
      evidenceStatus: 'READY',
      evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
    }];
    if (refsAreReadEvidence) return [createDegradedReviewAttempt(action, evidenceRefs, evidenceRecords)];
    return [];
  }

  if (action?.toolType === 'todo' || action?.toolType === 'memo') {
    if (action.evidenceMode === 'READY_BACKED' && refsAreReady) {
      return [{
        ...action,
        evidenceRefs,
        evidenceStatus: 'READY',
        evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
        requiresConfirmation: true,
      }];
    }
    if (refsAreReadEvidence && isSafeDataGapAction(action)) {
      const evidenceStatus = refsAreReady ? 'READY' : 'DEGRADED';
      return [{
        ...action,
        evidenceRefs,
        evidenceStatus,
        evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
        requiresConfirmation: true,
        ...(evidenceStatus === 'DEGRADED' ? {
          evidenceIssues: collectReferencedEvidenceIssues(evidenceRefs, evidenceRecords),
          requiresConfirmation: true,
        } : {}),
      }];
    }
    if (refsAreReadEvidence && !refsAreReady) {
      return [{
        ...action,
        evidenceRefs,
        evidenceMode: 'DATA_GAP',
        evidenceStatus: 'DEGRADED',
        evidenceIssues: collectReferencedEvidenceIssues(evidenceRefs, evidenceRecords),
        evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
        requiresConfirmation: true,
      }];
    }
    return [];
  }

  const requiresDeclaredEvidence = ['ledger', 'score_record'].includes(action?.toolType);
  const ledgerEvidenceIsReady = action?.toolType !== 'ledger'
    || (refsAreReadEvidence
      && evidence.every(isDeclaredEvidenceReady)
      && evidence.some(isExecutionGradeLedgerEvidenceReady));
  if (action?.toolType === 'ledger' && terminationReason === 'NORMAL_COMPLETION'
    && refsAreKnown && ledgerEvidenceIsReady) {
    return [{
      ...action,
      evidenceRefs,
      evidenceStatus: 'READY',
      evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
      requiresConfirmation: true,
    }];
  }
  return terminationReason === 'NORMAL_COMPLETION' && (!requiresDeclaredEvidence || (refsAreKnown && ledgerEvidenceIsReady))
    ? [action]
    : [];
});

export async function runChatPipeline(adapter, ctx, onStatus) {
  const providerRequestCtx = createProviderRequestContext(ctx);
  const request = adapter.buildRequest(providerRequestCtx);
  const maxLoops = getEffectiveToolLoopLimit(ctx.settings.maxToolLoops);
  const toolBudget = createToolBudget();
  const allPendingActions = [];
  let accumulatedReasoning = '';
  let accumulatedContent = '';
  let roundNum = 0;
  let toolErrorSeen = false;
  let forcedEvidenceIncompleteSeen = false;
  const isMarketDecisionMode = ctx.requestMode === MARKET_DECISION_ANALYSIS;
  let completionAttempted = false;
  let contentBeforeCompletion = '';
  let marketReviewCompletionAttempted = false;
  let contentBeforeMarketReviewCompletion = '';
  let reasoningBeforeMarketReviewCompletion = '';
  let contractBeforeMarketReviewCompletion = null;
  let marketReviewSnapshotRoundActive = false;
  let marketReviewFinalResponseRequestedAtToolLimit = false;
  let stoppedOnToolCall = false;
  let finalText = '';
  let finalReasoning = '';
  let finalCompleteness = { complete: true, missingSections: [] };
  const evidenceIssues = [];
  const evidenceRecords = new Map();

  const handlerCtx = {
    settings: ctx.settings,
    portfolioStats: ctx.portfolioStats,
    firestoreContext: ctx.firestoreContext,
    signal: ctx.signal,
    fullDateTimeStr: ctx.fullDateTimeStr,
    todayStr: new Date().toISOString().split('T')[0]
  };

  const throwIfCancelled = () => {
    if (!ctx.signal?.aborted) return;
    const error = ctx.signal.reason?.name === 'AbortError'
      ? ctx.signal.reason
      : Object.assign(new Error('AI request cancelled'), { name: 'AbortError' });
    throw error;
  };

  debugLog('%c🚀 [Pipeline] 启动 | adapter=' + adapter.provider + ' | maxLoops=' + maxLoops + ' | tools=' + providerRequestCtx.toolRegistry.getDefinitions().length, 'color: #6366f1; font-weight: bold;');
  const estInput = estimateTokens(request.body);
  debugLog('%c📊 [Pipeline] 初始输入 ≈' + estInput + ' tok | sys=' + ctx.systemPrompt.length + ' chars | wrapper=' + ctx.stateWrapper.length + ' chars | history=' + ctx.history.length + ' msgs', 'color: #6366f1;');

  onStatus && onStatus({ type: 'thinking', label: '🧠 深度思考中…' });

  const executeProvider = async () => {
    try {
      throwIfCancelled();
      return await adapter.executeOnce(request, { signal: ctx.signal });
    } catch (error) {
      const reason = error?.code === 'AI_REQUEST_CANCELLED' || error?.name === 'AbortError'
        ? 'CANCELLED'
        : 'PROVIDER_ERROR';
      onStatus && onStatus({ type: 'termination', reason, errorCode: error?.code || null });
      throw error;
    }
  };

  // 首次执行
  let data = await executeProvider();

  // 主工具循环；市场决策正文不完整时，允许一次受控补全请求。
  while (true) {
    while (adapter.hasToolCalls(data) && (roundNum < maxLoops || marketReviewSnapshotRoundActive)) {
    const dedicatedMarketReviewRound = marketReviewSnapshotRoundActive;
    marketReviewSnapshotRoundActive = false;
    roundNum++;

    // 提取本轮文本和推理
    const text = adapter.parseText(data);
    const reasoning = adapter.parseReasoning(data);
    if (text) accumulatedContent += text + '\n\n';
    if (reasoning) accumulatedReasoning += reasoning + '\n\n';

    // 本轮思考过程 — 完整输出，用于调试审查
    if (reasoning) {
      console.groupCollapsed('%c🧠 [R' + roundNum + '] 思考过程 ' + reasoning.length + ' chars', 'color: #a78bfa; font-weight: bold;');
      console.log(reasoning);
      console.groupEnd();
    }
    if (text) {
      console.groupCollapsed('%c💬 [R' + roundNum + '] 中间文本 ' + text.length + ' chars', 'color: #c4b5fd; font-weight: bold;');
      console.log(text);
      console.groupEnd();
    }

    // 提取工具调用
    const rawToolCalls = adapter.extractToolCalls(data);
    debugLog('%c🔧 [R' + roundNum + '] 触发 ' + rawToolCalls.length + ' 个工具调用:', 'color: #f59e0b; font-weight: bold;');

    for (const tc of rawToolCalls) {
      const label = TOOL_LABELS_MAP[tc.name] || '⚙️ ' + tc.name;
      const argsPreview = _truncate(JSON.stringify(tc.args), 200);
      debugLog('  ' + label + ' | ' + tc.name + '(' + argsPreview + ')');
    }

    const dedicatedRoundBlocked = dedicatedMarketReviewRound
      ? rawToolCalls
        .filter(toolCall => toolCall.name !== 'store_scoring_snapshot')
        .map(toolCall => ({
          ...toolCall,
          reason: 'MARKET_REVIEW_SNAPSHOT_ONLY',
          snapshotOnlyBlocked: true,
        }))
      : [];
    const roundToolCalls = dedicatedMarketReviewRound
      ? rawToolCalls.filter(toolCall => toolCall.name === 'store_scoring_snapshot')
      : rawToolCalls;
    const modeBlocked = [];
    const modeAllowed = roundToolCalls;
    const budgetResult = toolBudget.filter(modeAllowed);
    const blockedCalls = [...budgetResult.blocked, ...modeBlocked, ...dedicatedRoundBlocked];
    const toolCalls = budgetResult.allowed.map(tc => ({
      id: tc.id,
      function: { name: tc.name, arguments: JSON.stringify(tc.args) }
    }));

    // UI 状态通知
    for (const tc of budgetResult.allowed) {
      const label = TOOL_LABELS_MAP[tc.name] || `⚙️ ${tc.name}`;
      onStatus && onStatus({ type: 'tool', label, tool: tc.name, round: roundNum });
    }

    // 并行执行所有工具
    const channel = new ToolResultChannel({ signal: ctx.signal });
    try {
      if (toolCalls.length > 0) await ctx.toolRegistry.executeAll(toolCalls, handlerCtx, channel);
      throwIfCancelled();
    } catch (error) {
      if (error?.name === 'AbortError' || ctx.signal?.aborted) {
        onStatus && onStatus({ type: 'termination', reason: 'CANCELLED', errorCode: 'AI_REQUEST_CANCELLED' });
        queueCancelledToolTelemetry(rawToolCalls, channel, ctx);
      }
      throw error;
    }
    for (const blockedCall of blockedCalls) {
      throwIfCancelled();
      const completedAt = new Date().toISOString();
      const blockedLabel = blockedCall.snapshotOnlyBlocked
        ? '市场复核快照补存轮次拦截'
        : (blockedCall.policyBlocked ? '市场决策分析模式拦截' : '工具预算拦截');
      channel.record(blockedCall.id, `【${blockedLabel}】${blockedCall.reason}`, [], blockedCall.name, {
        status: 'DISABLED', completedAt,
          safeError: blockedCall.policyBlocked || blockedCall.snapshotOnlyBlocked
            ? blockedCall.reason
            : 'TOOL_BUDGET_BLOCKED',
          evidence: [createSystemEvidence({
            status: 'DISABLED',
            reason: blockedCall.policyBlocked || blockedCall.snapshotOnlyBlocked
              ? blockedCall.reason
              : 'TOOL_BUDGET_BLOCKED',
          fetchedAt: completedAt,
          data: { reason: blockedCall.reason },
        })],
      });
    }
    // 预算拦截是在初次 executeAll 之后记录的，必须重新聚合状态，避免
    // DISABLED 结果被误报为正常完成。
    if (budgetResult.blocked.length > 0
      || (isMarketDecisionMode && modeBlocked.length > 0)
      || dedicatedRoundBlocked.length > 0) {
      forcedEvidenceIncompleteSeen = true;
    }
    for (const toolCall of rawToolCalls) {
      const record = channel.getRecord(toolCall.id);
      if (!record) continue;
      const blocking = hasBlockingEvidence(toolCall, record);
      if (blocking && record.status === 'ERROR') toolErrorSeen = true;
    }
    const roundEvidenceIssues = collectEvidenceIssues(rawToolCalls, channel);
    evidenceIssues.push(...roundEvidenceIssues);
    if (roundEvidenceIssues.length > 0) {
      const evidenceSummary = summarizeEvidenceIssues(roundEvidenceIssues);
      debugLog(`⚠️ [Evidence][R${roundNum}] ${JSON.stringify(evidenceSummary)}`);
    }
    for (const toolCall of rawToolCalls) {
      const record = channel.getRecord(toolCall.id);
      if (record) evidenceRecords.set(toolCall.id, record);
    }
    for (const toolCall of rawToolCalls) {
      queueToolTelemetry(toolCall, channel.getRecord(toolCall.id), ctx);
    }

    if (roundNum >= maxLoops && !dedicatedMarketReviewRound) {
      for (const toolCall of rawToolCalls) {
        channel.append(
          toolCall.id,
          `\n【终止状态】MAX_TOOL_ROUNDS：已达到 ${maxLoops} 轮上限，本轮不得声称分析正常完成。`,
        );
      }
    }

    // 记录工具结果 — 过长时折叠
    for (const tc of rawToolCalls) {
      const result = channel.get(tc.id);
      if (result.length > 500) {
        console.groupCollapsed('%c  ✅ ' + tc.name + ' → ' + result.length + ' chars', 'color: #10b981; font-weight: bold;');
        console.log(result);
        console.groupEnd();
      } else {
        debugLog('%c  ✅ ' + tc.name + ' → ' + result.substring(0, 500), 'color: #10b981;');
      }
    }

    throwIfCancelled();
    allPendingActions.push(...channel.getPendingActions());

    // 将工具结果写入请求 body 供下一轮
    throwIfCancelled();
    adapter.applyToolResults(request.body, channel, data);

    // Token 预估日志
    const estTokens = estimateTokens(request.body);
    debugLog('%c📊 [R' + roundNum + '] Token ≈' + estTokens + ' | 累积文本=' + accumulatedContent.length + ' chars | 累积推理=' + accumulatedReasoning.length + ' chars', 'color: #10b981; font-weight: bold;');

    // 下一轮
    if (roundNum < maxLoops || dedicatedMarketReviewRound) {
      onStatus && onStatus({ type: 'thinking', label: `🧠 综合研判 · R${roundNum + 1}…`, round: roundNum + 1 });
      data = await executeProvider();
    }
    }
    // 工具轮循环结束

    const reachedNormalToolLimitWithCall = adapter.hasToolCalls(data) && roundNum >= maxLoops;
    const shouldRequestFinalResponseAtToolLimit = reachedNormalToolLimitWithCall
      && ctx.requestMode === 'FULL_REVIEW'
      && ctx.requiresMarketReviewSnapshot
      && !isMarketDecisionMode
      && !marketReviewFinalResponseRequestedAtToolLimit;
    if (shouldRequestFinalResponseAtToolLimit) {
      marketReviewFinalResponseRequestedAtToolLimit = true;
      onStatus && onStatus({ type: 'thinking', label: '🧠 综合研判 · 最终正文…', round: roundNum });
      data = await executeProvider();
      continue;
    }

    // 只有无工具的 provider 终局才再累计；达上限时 data 已在循环中记录过。
    const finalResponseAfterToolLimit = marketReviewFinalResponseRequestedAtToolLimit
      && !adapter.hasToolCalls(data);
    const hasUsableScoreRecord = resolvePendingActions(
      allPendingActions,
      'NORMAL_COMPLETION',
      evidenceRecords,
    ).some(action => action?.toolType === 'score_record');
    const canRequestMarketReviewSnapshot = ctx.requiresMarketReviewSnapshot
      && !isMarketDecisionMode
      && !marketReviewCompletionAttempted
      && !hasUsableScoreRecord
      && (roundNum < maxLoops || finalResponseAfterToolLimit);
    stoppedOnToolCall = reachedNormalToolLimitWithCall && !canRequestMarketReviewSnapshot;
    finalText = stoppedOnToolCall || reachedNormalToolLimitWithCall ? '' : adapter.parseText(data);
    finalReasoning = stoppedOnToolCall || reachedNormalToolLimitWithCall ? '' : adapter.parseReasoning(data);
    const candidateContent = isMarketDecisionMode
      ? finalText
      : [accumulatedContent, finalText].filter(Boolean).join('\n\n');
    finalCompleteness = isMarketDecisionMode
      ? assessMarketDecisionCompleteness(candidateContent)
      : { complete: true, missingSections: [] };

    if (isMarketDecisionMode
      && !stoppedOnToolCall
      && !completionAttempted
      && roundNum < maxLoops
      && !finalCompleteness.complete) {
      completionAttempted = true;
      contentBeforeCompletion = [accumulatedContent, finalText].filter(Boolean).join('\n\n');
      accumulatedContent = '';
      accumulatedReasoning = '';
      const completionPrompt = buildMarketDecisionCompletionPrompt(finalCompleteness.missingSections);
      if (typeof adapter.appendCompletionRequest === 'function') {
        adapter.appendCompletionRequest(request.body, data, completionPrompt);
      } else if (Array.isArray(request.body?.messages)) {
        const responseMsg = data?.choices?.[0]?.message
          || { role: 'assistant', content: finalText };
        if (responseMsg) request.body.messages.push(responseMsg);
        request.body.messages.push({ role: 'user', content: completionPrompt });
      } else if (Array.isArray(request.body?.contents)) {
        const responseContent = data?.candidates?.[0]?.content
          || { parts: [{ text: finalText }] };
        if (responseContent) {
          request.body.contents.push({ role: 'model', parts: responseContent.parts || [] });
        }
        request.body.contents.push({ role: 'user', parts: [{ text: completionPrompt }] });
      }
      onStatus && onStatus({ type: 'thinking', label: '🧩 补全市场决策分析结构…' });
      data = await executeProvider();
      continue;
    }

    if (canRequestMarketReviewSnapshot
      && !stoppedOnToolCall
      && (reachedNormalToolLimitWithCall || finalText?.trim())) {
      marketReviewCompletionAttempted = true;
      contentBeforeMarketReviewCompletion = [accumulatedContent, finalText]
        .filter(Boolean)
        .join('\n\n');
      reasoningBeforeMarketReviewCompletion = [accumulatedReasoning, finalReasoning]
        .filter(Boolean)
        .join('\n\n');
      if (typeof adapter.parseAnswerContract === 'function') {
        contractBeforeMarketReviewCompletion = adapter.parseAnswerContract(data);
      }
      accumulatedContent = '';
      accumulatedReasoning = '';
      const readableEvidence = [...evidenceRecords.entries()]
        .filter(([, record]) => record && !WRITE_ACTION_TOOL_NAMES.has(record.toolName))
        .map(([callId, record]) => ({
          callId,
          toolName: record.toolName,
          status: record.status,
        }));
      const completionPrompt = buildMarketReviewSnapshotCompletionPrompt(readableEvidence);
      if (typeof adapter.appendCompletionRequest === 'function') {
        adapter.appendCompletionRequest(request.body, data, completionPrompt);
      } else if (Array.isArray(request.body?.messages)) {
        const responseMsg = data?.choices?.[0]?.message
          || { role: 'assistant', content: finalText };
        if (responseMsg) request.body.messages.push(responseMsg);
        request.body.messages.push({ role: 'user', content: completionPrompt });
      } else if (Array.isArray(request.body?.contents)) {
        const responseContent = data?.candidates?.[0]?.content
          || { parts: [{ text: finalText }] };
        if (responseContent) {
          request.body.contents.push({ role: 'model', parts: responseContent.parts || [] });
        }
        request.body.contents.push({ role: 'user', parts: [{ text: completionPrompt }] });
      }
      onStatus && onStatus({ type: 'thinking', label: '🧩 补存市场复核快照…' });
      marketReviewSnapshotRoundActive = true;
      data = await executeProvider();
      continue;
    }

    if (finalText) {
      accumulatedContent = completionAttempted ? finalText : accumulatedContent + finalText;
    }
    if (finalReasoning) {
      accumulatedReasoning = completionAttempted ? finalReasoning : accumulatedReasoning + finalReasoning;
    }
    break;
  }

  if (isMarketDecisionMode && completionAttempted && !finalCompleteness.complete) {
    accumulatedContent = [contentBeforeCompletion, accumulatedContent]
      .filter(Boolean)
      .join('\n\n');
  }
  if (marketReviewCompletionAttempted && contentBeforeMarketReviewCompletion) {
    accumulatedContent = contentBeforeMarketReviewCompletion;
  }
  if (marketReviewCompletionAttempted) {
    accumulatedReasoning = [reasoningBeforeMarketReviewCompletion, accumulatedReasoning]
      .filter(Boolean)
      .join('\n\n');
  }

  // Provider 正文是不可变用户输出；证据审计只能写入结构化合同，不能后置删除或打码。
  const providerContract = typeof adapter.parseAnswerContract === 'function'
    ? adapter.parseAnswerContract(data)
    : data?.answerContract
      || data?.contract
      || data?.choices?.[0]?.message?.answerContract
      || data?.candidates?.[0]?.content?.answerContract
      || null;
  const providerAnswerContract = marketReviewCompletionAttempted
    ? (contractBeforeMarketReviewCompletion || parseAnswerContract(
      contentBeforeMarketReviewCompletion,
      contentBeforeMarketReviewCompletion,
    ))
    : providerContract && typeof providerContract === 'object'
    ? repairAnswerContractOnce({
      candidate: providerContract,
      originalContract: providerContract,
      originalContent: accumulatedContent,
      attempt: Number(providerContract.repairAttempts) || 1,
    })
    : parseAnswerContract(accumulatedContent, accumulatedContent);
  const answerContract = bindAnswerContractEvidence(providerAnswerContract, evidenceRecords);

  let terminationReason = 'NORMAL_COMPLETION';
  if (stoppedOnToolCall) {
    terminationReason = 'MAX_TOOL_ROUNDS';
    accumulatedContent = [
      accumulatedContent.trim(),
      `【MAX_TOOL_ROUNDS】已达到 ${maxLoops} 轮工具调用上限，响应被安全终止，不能视为完整分析。`,
    ].filter(Boolean).join('\n\n');
  } else if (toolErrorSeen && forcedEvidenceIncompleteSeen) {
    terminationReason = 'TOOL_ERROR';
    accumulatedContent = [
      accumulatedContent.trim(),
      '【TOOL_ERROR】至少一个工具执行失败；正文保留，相关主张与动作由结构化证据合同降级。',
    ].filter(Boolean).join('\n\n');
  } else if (forcedEvidenceIncompleteSeen) {
    terminationReason = 'EVIDENCE_INCOMPLETE';
    accumulatedContent = [
      accumulatedContent.trim(),
      '【EVIDENCE_INCOMPLETE】至少一个工具证据为 DEGRADED、STALE、MISSING 或 DISABLED；正文保留，相关主张与动作由结构化证据合同降级。',
    ].filter(Boolean).join('\n\n');
  } else if (!accumulatedContent.trim() && !accumulatedReasoning.trim()) {
    terminationReason = 'EMPTY_RESPONSE';
    accumulatedContent = '【EMPTY_RESPONSE】Provider 未返回正文、推理或工具调用。';
  } else if (isMarketDecisionMode && !finalCompleteness.complete) {
    terminationReason = 'MARKET_DECISION_INCOMPLETE';
    accumulatedContent = [
      accumulatedContent.trim(),
      '【MARKET_DECISION_INCOMPLETE】市场决策分析未完整覆盖规定的五个区块；已保留原文，请重新请求完整分析。',
    ].filter(Boolean).join('\n\n');
  }

  const consolidatedEvidenceIssues = aggregateEvidenceIssues(evidenceIssues);

  if (['TOOL_ERROR', 'EVIDENCE_INCOMPLETE'].includes(terminationReason)) {
    accumulatedContent = [
      accumulatedContent.trim(),
      `${terminationReason}: dependent evidence is not READY; original content remains visible and affected claims/actions are audited separately.`,
      formatEvidenceIssues(consolidatedEvidenceIssues),
    ].filter(Boolean).join('\n\n');
  } else if (consolidatedEvidenceIssues.length > 0) {
    accumulatedContent = [accumulatedContent.trim(), formatEvidenceIssues(consolidatedEvidenceIssues)]
      .filter(Boolean)
      .join('\n\n');
  }

  onStatus && onStatus({
    type: 'termination',
    reason: terminationReason,
    round: roundNum,
    maxRounds: maxLoops,
    evidenceIssues: consolidatedEvidenceIssues,
  });

  const resolvedPendingActions = resolvePendingActions(
    allPendingActions,
    terminationReason,
    evidenceRecords,
  );
  const safePendingActions = resolvedPendingActions.filter(action => {
    const isProposalCard = action?.toolType === 'todo' || action?.toolType === 'memo';
    if (ctx.suppressProposalCards && isProposalCard) return false;
    if (ctx.suppressMarketPersistence
      && (action?.toolType === 'score_record' || action?.toolType === 'market_opportunity_record')) return false;
    return true;
  });

  if (finalReasoning) {
    console.groupCollapsed('%c🧠 [最终] 思考过程 ' + finalReasoning.length + ' chars', 'color: #a78bfa; font-weight: bold;');
    console.log(finalReasoning);
    console.groupEnd();
  }

  debugLog('%c🏁 [Pipeline] 完成 | 总轮次=' + roundNum + ' | 输出=' + accumulatedContent.length + ' chars | 推理=' + accumulatedReasoning.length + ' chars | pendingActions=' + safePendingActions.length, 'color: #06b6d4; font-weight: bold;');

  // 完整输出到 console（不截断）
  if (accumulatedContent.trim()) {
    console.groupCollapsed('%c📝 [Pipeline] 完整输出 ' + accumulatedContent.length + ' chars', 'color: #06b6d4; font-weight: bold;');
    console.log(accumulatedContent);
    console.groupEnd();
  }

  if (safePendingActions.length > 0) {
    debugLog('%c📋 [Pipeline] 待处理操作: ' + safePendingActions.length + ' 条', 'color: #f59e0b;');
    for (const act of safePendingActions) {
      debugLog('  - ' + (act.toolType || '?') + ': ' + _truncate(JSON.stringify({ fundCode: act.fundCode, fundName: act.fundName, actionType: act.actionType, amount: act.amount }), 150));
    }
  }

  return {
    data,
    text: accumulatedContent,
    reasoning: accumulatedReasoning,
    pendingActions: safePendingActions,
    answerContract,
    evidenceIssues: consolidatedEvidenceIssues,
    roundNum,
    terminationReason,
    request,
  };
}
