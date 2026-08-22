// 聊天对话管道 — 使用 Adapter + ToolRegistry 驱动工具循环
import { ToolResultChannel } from '../tools/channel';
import { estimateTokens } from '../providers/shared';
import { debugLog } from '../../debugLog';
import { createToolBudget, getEffectiveToolLoopLimit } from '../tool-budget';
import { createSystemEvidence } from '../evidence/tool-result';

const TOOL_LABELS_MAP = {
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

const UNSAFE_TRADE_CONCLUSION_PATTERNS = [
  /(?:市场风险许可|风险许可|许可结论)\s*[:：]?\s*(?:BLOCK|DEFENSIVE|NEUTRAL|OPPORTUNISTIC|TREND_ALLOWED)\b/i,
  /许可结论[\s\S]{0,40}(?:允许|建议|可以)[\s\S]{0,24}(?:买入|卖出|申购|赎回|加仓|减仓)/i,
  /(?:建议|允许|可以|计划|执行)?[\s\S]{0,12}(?:买入|卖出|申购|赎回|加仓|减仓)[\s\S]{0,24}(?:\d[\d,.]*\s*元|\d+(?:\.\d+)?\s*%)/i,
  /(?:立即|直接|现在)[\s\S]{0,16}(?:买入|卖出|申购|赎回|加仓|减仓)[\s\S]{0,24}(?:\d[\d,.]*\s*元|\d+(?:\.\d+)?\s*%)/i,
  /(?:买入|卖出|申购|赎回|加仓|减仓)[\s\S]{0,24}(?:\d[\d,.]*\s*元|仓位\s*\d+(?:\.\d+)?\s*%)[\s\S]{0,24}(?:立即|执行|确定)/i,
];

const containsUnsafeTradeConclusion = text => UNSAFE_TRADE_CONCLUSION_PATTERNS
  .some(pattern => pattern.test(String(text || '')));

const WRITE_ACTION_TOOL_NAMES = new Set([
  'update_ledger',
  'manage_plan_todo',
  'update_decision_memo',
  'store_scoring_snapshot',
  'upsert_market_opportunities',
]);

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
  return evidence.map(item => ({
    callId: record.callIdentity,
    toolName: record.toolName || toolCall.name,
    toolStatus: record.status,
    status: item.status || record.status,
    reason: item.reason || record.safeError || 'NON_READY_TOOL_RESULT',
    source: item.source || 'UNKNOWN_SOURCE',
    observedAt: item.observedAt || null,
    fetchedAt: item.fetchedAt || record.completedAt || null,
  }));
});

const formatEvidenceIssues = issues => {
  if (issues.length === 0) return '';
  const rows = issues.map(issue => {
    const time = issue.observedAt || issue.fetchedAt || '未知时间';
    return `- \`${issue.toolName}\` · ${issue.status} · ${issue.reason} · ${issue.source} · ${time} · call=${issue.callId}`;
  });
  return [
    `### ⚠️ 证据缺口（${issues.length}）`,
    '以下工具未达到 READY；相关结论已降级，详情默认折叠显示：',
    ...rows,
  ].join('\n');
};

const getEvidenceRefs = action => Array.isArray(action?.evidenceRefs)
  ? [...new Set(action.evidenceRefs.filter(ref => typeof ref === 'string' && ref.trim()))]
  : [];

const isSafeDataGapAction = action => {
  if (action?.evidenceMode !== 'DATA_GAP') return false;
  if (action?.toolType === 'memo') return true;
  if (action?.toolType !== 'todo') return false;
  return action.tradeDirection === 'observe'
    && action.amount == null
    && action.tradeAmount == null
    && action.targetAmount == null;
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
  }));
});

const createDegradedReviewAttempt = (action, evidenceRefs, evidenceRecords) => ({
  toolType: 'score_record',
  date: action.date,
  createdAt: action.createdAt,
  reviewType: 'DEGRADED_ATTEMPT',
  requestedReviewType: action.reviewType || null,
  changeReason: action.changeReason || '依赖证据未达到 READY',
  evidenceRefs,
  evidenceStatus: 'DEGRADED',
  evidenceIssues: collectReferencedEvidenceIssues(evidenceRefs, evidenceRecords),
  evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
  assessmentContext: {
    dataAsOf: action.marketAssessment?.dataAsOf || null,
    evidence: action.marketAssessment?.evidence || null,
    counterEvidence: action.marketAssessment?.counterEvidence || null,
    dataGaps: action.marketAssessment?.dataGaps || null,
    recommendedPace: action.marketAssessment?.recommendedPace || null,
    changeTriggers: action.marketAssessment?.changeTriggers || null,
  },
});

const resolvePendingActions = (actions, terminationReason, evidenceRecords) => actions.flatMap(action => {
  const evidenceRefs = getEvidenceRefs(action);
  const evidence = evidenceRefs.map(ref => evidenceRecords.get(ref));
  const refsAreKnown = evidenceRefs.length > 0 && evidence.every(Boolean);
  const refsAreReadEvidence = refsAreKnown
    && evidence.every(record => !WRITE_ACTION_TOOL_NAMES.has(record.toolName));
  const refsAreReady = refsAreReadEvidence && evidence.every(record => record.status === 'READY');

  if (action?.toolType === 'score_record') {
    if (refsAreReady) return [{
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
      }];
    }
    if (refsAreReadEvidence && isSafeDataGapAction(action)) {
      return [{
        ...action,
        evidenceRefs,
        evidenceStatus: refsAreReady ? 'READY' : 'DEGRADED',
        evidenceTrace: collectReferencedEvidenceTrace(evidenceRefs, evidenceRecords),
      }];
    }
    return [];
  }

  return terminationReason === 'NORMAL_COMPLETION' ? [action] : [];
});

export async function runChatPipeline(adapter, ctx, onStatus) {
  const request = adapter.buildRequest(ctx);
  const maxLoops = getEffectiveToolLoopLimit(ctx.settings.maxToolLoops);
  const toolBudget = createToolBudget();
  const allPendingActions = [];
  let accumulatedReasoning = '';
  let accumulatedContent = '';
  let roundNum = 0;
  let toolErrorSeen = false;
  let incompleteEvidenceSeen = false;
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

  debugLog('%c🚀 [Pipeline] 启动 | adapter=' + adapter.provider + ' | maxLoops=' + maxLoops + ' | tools=' + ctx.toolRegistry.getDefinitions().length, 'color: #6366f1; font-weight: bold;');
  const estInput = estimateTokens(request.body);
  debugLog('%c📊 [Pipeline] 初始输入 ≈' + estInput + ' tok | sys=' + ctx.systemPrompt.length + ' chars | wrapper=' + ctx.stateWrapper.length + ' chars | history=' + ctx.history.length + ' msgs', 'color: #6366f1;');

  onStatus && onStatus({ type: 'thinking', label: '🧠 深度思考中…' });

  const executeProvider = async () => {
    try {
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

  // 主工具循环
  while (adapter.hasToolCalls(data) && roundNum < maxLoops) {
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

    const budgetResult = toolBudget.filter(rawToolCalls);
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
    const channel = new ToolResultChannel();
    try {
      await ctx.toolRegistry.executeAll(toolCalls, handlerCtx, channel);
    } catch (error) {
      if (error?.name === 'AbortError' || ctx.signal?.aborted) {
        onStatus && onStatus({ type: 'termination', reason: 'CANCELLED', errorCode: 'AI_REQUEST_CANCELLED' });
      }
      throw error;
    }
    if (channel.hasErrors()) toolErrorSeen = true;
    if (channel.hasIncompleteEvidence()) incompleteEvidenceSeen = true;
    for (const blockedCall of budgetResult.blocked) {
      const completedAt = new Date().toISOString();
      channel.record(blockedCall.id, `【工具预算拦截】${blockedCall.reason}`, [], blockedCall.name, {
        status: 'DISABLED', completedAt, safeError: 'TOOL_BUDGET_BLOCKED',
        evidence: [createSystemEvidence({
          status: 'DISABLED', reason: 'TOOL_BUDGET_BLOCKED', fetchedAt: completedAt,
          data: { reason: blockedCall.reason },
        })],
      });
    }
    // 预算拦截是在初次 executeAll 之后记录的，必须重新聚合状态，避免
    // DISABLED 结果被误报为正常完成。
    if (channel.hasErrors()) toolErrorSeen = true;
    if (channel.hasIncompleteEvidence()) incompleteEvidenceSeen = true;
    const roundEvidenceIssues = collectEvidenceIssues(rawToolCalls, channel);
    evidenceIssues.push(...roundEvidenceIssues);
    if (roundEvidenceIssues.length > 0) {
      debugLog(`⚠️ [Evidence][R${roundNum}] ${JSON.stringify(roundEvidenceIssues)}`);
    }
    for (const toolCall of rawToolCalls) {
      const record = channel.getRecord(toolCall.id);
      if (record) evidenceRecords.set(toolCall.id, record);
    }

    if (roundNum >= maxLoops) {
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

    allPendingActions.push(...channel.getPendingActions());

    // 将工具结果写入请求 body 供下一轮
    adapter.applyToolResults(request.body, channel, data);

    // Token 预估日志
    const estTokens = estimateTokens(request.body);
    debugLog('%c📊 [R' + roundNum + '] Token ≈' + estTokens + ' | 累积文本=' + accumulatedContent.length + ' chars | 累积推理=' + accumulatedReasoning.length + ' chars', 'color: #10b981; font-weight: bold;');

    // 下一轮
    if (roundNum < maxLoops) {
      onStatus && onStatus({ type: 'thinking', label: `🧠 综合研判 · R${roundNum + 1}…`, round: roundNum + 1 });
      data = await executeProvider();
    }
  }

  // 只有无工具的 provider 终局才再累计；达上限时 data 已在循环中记录过。
  const stoppedOnToolCall = adapter.hasToolCalls(data) && roundNum >= maxLoops;
  const finalText = stoppedOnToolCall ? '' : adapter.parseText(data);
  const finalReasoning = stoppedOnToolCall ? '' : adapter.parseReasoning(data);
  if (finalText) accumulatedContent += finalText;
  if (finalReasoning) accumulatedReasoning += finalReasoning;

  let terminationReason = 'NORMAL_COMPLETION';
  if (stoppedOnToolCall) {
    terminationReason = 'MAX_TOOL_ROUNDS';
    accumulatedContent = [
      accumulatedContent.trim(),
      `【MAX_TOOL_ROUNDS】已达到 ${maxLoops} 轮工具调用上限，响应被安全终止，不能视为完整分析。`,
    ].filter(Boolean).join('\n\n');
  } else if (toolErrorSeen) {
    terminationReason = 'TOOL_ERROR';
    accumulatedContent = [
      accumulatedContent.trim(),
      '【TOOL_ERROR】至少一个工具执行失败；现有正文仅为部分结果，不能视为完整分析。',
    ].filter(Boolean).join('\n\n');
  } else if (incompleteEvidenceSeen) {
    terminationReason = 'EVIDENCE_INCOMPLETE';
    accumulatedContent = [
      accumulatedContent.trim(),
      '【EVIDENCE_INCOMPLETE】至少一个工具证据为 DEGRADED、STALE、MISSING 或 DISABLED；只能作条件式参考，不能视为完整分析或据此给出精确交易金额。',
    ].filter(Boolean).join('\n\n');
  } else if (!accumulatedContent.trim() && !accumulatedReasoning.trim()) {
    terminationReason = 'EMPTY_RESPONSE';
    accumulatedContent = '【EMPTY_RESPONSE】Provider 未返回正文、推理或工具调用。';
  }

  if (['TOOL_ERROR', 'EVIDENCE_INCOMPLETE'].includes(terminationReason)) {
    if (containsUnsafeTradeConclusion(accumulatedContent)) {
      accumulatedContent = [
        `${terminationReason}: required evidence is not READY; no precise trade amount or permission conclusion is available.`,
        formatEvidenceIssues(evidenceIssues),
      ].filter(Boolean).join('\n\n');
      accumulatedReasoning = '';
    } else {
      accumulatedContent = [
        accumulatedContent.trim(),
        formatEvidenceIssues(evidenceIssues),
      ].filter(Boolean).join('\n\n');
    }
  }

  onStatus && onStatus({
    type: 'termination',
    reason: terminationReason,
    round: roundNum,
    maxRounds: maxLoops,
    evidenceIssues,
  });

  const safePendingActions = resolvePendingActions(
    allPendingActions,
    terminationReason,
    evidenceRecords,
  );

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
    evidenceIssues,
    roundNum,
    terminationReason,
    request,
  };
}
