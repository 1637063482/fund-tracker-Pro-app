// AI 操作卡片处理器：按 toolType 分发处理用户确认的 AI 操作（数据入库、备忘录更新、交易记录写入等），将 handleConfirmAction 拆分为独立函数
import { doc, setDoc, getDoc, getDocs, collection, query, where, orderBy, limit, updateDoc } from 'firebase/firestore';

// ---
import { db, appId } from '../../config/firebase';
import { chatWithPortfolioAI } from '../../utils/ai';
import {
  buildMarketReviewDigest,
  classifySnapshotForArchive,
  getDailyMarketReviewId,
  NO_PREVIOUS_PERMISSION,
  normalizeMarketAssessment,
  normalizeMarketReview,
  normalizeMarketReviewTiming,
} from '../../utils/ai/market-policy';
import { buildConversationPatch } from '../../utils/conversationMeta';
import { buildOcrEvidenceContext } from '../../utils/ai/context-manager';
import { evaluateActionGate } from '../../utils/ai/answer-contract';

const createAbortError = reason => {
  if (reason?.name === 'AbortError') return reason;
  const error = new Error('Action cancelled');
  error.name = 'AbortError';
  error.code = 'AI_REQUEST_CANCELLED';
  return error;
};

const throwIfAborted = signal => {
  if (signal?.aborted) throw createAbortError(signal.reason);
};

const sanitizeEvidenceTrace = trace => Array.isArray(trace) ? trace.map(item => ({
  callId: item.callId || null,
  toolName: item.toolName || null,
  status: item.status || 'MISSING',
  reason: item.reason || null,
  source: item.source || 'UNKNOWN_SOURCE',
  observedAt: item.observedAt || null,
  fetchedAt: item.fetchedAt || null,
})) : [];

const buildActionEvidenceAudit = action => ({
  evidenceMode: action.evidenceMode || null,
  evidenceStatus: action.evidenceStatus || null,
  evidenceRefs: Array.isArray(action.evidenceRefs) ? action.evidenceRefs : [],
  evidenceTrace: sanitizeEvidenceTrace(action.evidenceTrace),
});

const assertActionEvidenceAllowed = action => {
  const gate = evaluateActionGate(action);
  if (gate.allowed) return;
  const error = new Error(`ACTION_EVIDENCE_BLOCKED:${gate.reason}`);
  error.code = 'ACTION_EVIDENCE_BLOCKED';
  error.reason = gate.reason;
  throw error;
};

// ---- 工具函数：更新消息列表中指定 action 的状态 ----
function markActionStatus(messages, cardId, status) {
  return messages.map(m => {
    if (m.isAction && m.actions) {
      return { ...m, actions: m.actions.map(a => a.cardId === cardId ? { ...a, status } : a) };
    }
    return m;
  });
}

const getReplyText = reply => (
  typeof reply === 'string' ? reply : (reply?.content || reply?.text || '')
);

const getReplyAnswerContract = reply => (
  typeof reply === 'object' && reply !== null ? (reply.answerContract || null) : null
);

const getReplyReasoning = reply => (
  typeof reply === 'object' && reply !== null && typeof reply.reasoning === 'string'
    ? (reply.reasoning.trim() || null)
    : null
);

function appendAiReply(prevMessages, reply) {
  const finalMessages = [...prevMessages];
  const createdAt = new Date().toISOString();
  if (typeof reply === 'object' && reply.type === 'ACTION_REQUIRED') {
    const pendingActions = reply.pendingActions || reply.payload || [];
    const actionsWithStatus = pendingActions.map((act, idx) => ({
      ...act, cardId: `act_${Date.now()}_${idx}`, status: 'pending'
    }));
    finalMessages.push({
      role: 'assistant',
      content: getReplyText(reply),
      reasoning: getReplyReasoning(reply),
      answerContract: reply.answerContract || null,
      pendingActions,
      createdAt,
      timestamp: createdAt,
      isAction: true,
      actions: actionsWithStatus,
    });
  } else {
    finalMessages.push({
      role: 'assistant',
      content: getReplyText(reply),
      reasoning: getReplyReasoning(reply),
      pendingActions: [],
      createdAt,
      timestamp: createdAt,
      ...(getReplyAnswerContract(reply) ? { answerContract: getReplyAnswerContract(reply) } : {}),
    });
  }
  return finalMessages;
}

async function syncChatToCloud(user, messages, activeConvId, signal) {
  if (!user || !db) return;
  throwIfAborted(signal);
  const convId = activeConvId || 'default';
  // 写入 chat_convs/{convId}（新版多对话路径）
  const ref = doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId);
  const currentSnapshot = await getDoc(ref).catch(err => {
    throwIfAborted(signal);
    console.warn('读取对话元数据失败', err);
    return null;
  });
  throwIfAborted(signal);
  const metadata = currentSnapshot?.exists() ? currentSnapshot.data() : {};
  const payload = buildConversationPatch(messages, metadata);
  throwIfAborted(signal);
  await setDoc(ref, payload, { merge: true }).catch(err => console.warn('同步对话到云端失败:', err));
}

// ---- 1. 数据确认处理器 ----
export async function handleDataConfirmation({ action, formData, setMessages, settings, portfolioStats, useWebSearch, enableMacroRadar, messages, todos, memos, user, activeConvId, signal }) {
  throwIfAborted(signal);
  // 防御：extractedText 为空时不发 AI 请求
  if (!formData?.extractedText?.trim()) {
    setMessages(prev => signal?.aborted ? prev : markActionStatus(prev, action.cardId, 'completed'));
    setMessages(prev => {
      if (signal?.aborted) return prev;
      const finalMessages = [...prev, { role: 'assistant', content: '❌ 数据解析失败或内容为空，请重新上传文件。', timestamp: new Date().toISOString() }];
      syncChatToCloud(user, finalMessages, activeConvId, signal);
      return finalMessages;
    });
    return;
  }

  const activeMarketData = enableMacroRadar ? "FETCH_NOW" : "【纯净模式】";
  const ocrEvidence = buildOcrEvidenceContext({
    text: formData.extractedText,
    fileName: action.fileName,
    pageOrImageIndex: action.pageOrImageIndex,
    extractedAt: action.extractedAt,
    conversationId: action.conversationId,
    activeConversationId: activeConvId,
  });
  throwIfAborted(signal);
  const stitchedPrompt = `${ocrEvidence}\n\n【用户的原始指令】：${action.originalMessage || '请分析上述用户证据，并清楚区分可核验事实、推断和缺失数据。'}`;

  const chatHistory = messages.filter(m => !m.isAction && m.role !== 'system');
  const reply = await chatWithPortfolioAI(settings, portfolioStats, chatHistory, stitchedPrompt, activeMarketData, useWebSearch, todos, memos, null, null, { signal });

  throwIfAborted(signal);
  setMessages(prev => {
    throwIfAborted(signal);
    const finalMessages = appendAiReply(markActionStatus(prev, action.cardId, 'completed'), reply);
    syncChatToCloud(user, finalMessages, activeConvId, signal);
    return finalMessages;
  });
}

// ---- 2. 备忘录写入处理器 ----
export async function handleMemoWrite({ action, user, signal }) {
  throwIfAborted(signal);
  assertActionEvidenceAllowed(action);
  const memoRef = doc(db, 'artifacts', appId, 'users', user.uid, 'ai_memos', action.target);
  throwIfAborted(signal);
  await setDoc(memoRef, {
    target: action.target,
    targetName: action.targetName,
    decisionType: action.decisionType,
    coreLogic: action.coreLogic,
    ...buildActionEvidenceAudit(action),
    updatedAt: new Date().toISOString()
  }, { merge: true });
  throwIfAborted(signal);
}

// [FOF字典处理器已删除]
// ---- 4. 待办事项 CRUD 处理器 ----
export async function handleFofDictWrite({ action, user, formData, signal }) {
  throwIfAborted(signal);
  const dictRef = doc(db, 'artifacts', appId, 'users', user.uid, 'fof_dict', action.fundCode);
  const payload = {
    fundCode: action.fundCode,
    fundName: action.fundName,
    sectors: action.sectors,
    updatedAt: new Date().toISOString(),
  };
  const allocationFields = ['stockPct', 'bondPct', 'fundPct', 'cashPct', 'otherPct'];
  let userStockPct = null;
  let userFundPct = null;
  for (const field of allocationFields) {
    const rawValue = formData?.[field] ?? action[field];
    if (rawValue !== undefined && rawValue !== null && rawValue !== '') {
      const numericValue = parseFloat(rawValue);
      if (!Number.isNaN(numericValue) && numericValue >= 0 && numericValue <= 100) {
        payload[field] = numericValue / 100;
        if (field === 'stockPct') userStockPct = numericValue / 100;
        if (field === 'fundPct') userFundPct = numericValue / 100;
      }
    }
  }
  payload.equityRatio = userStockPct !== null || userFundPct !== null
    ? (userStockPct || 0) + (userFundPct || 0)
    : action.equityRatio;
  throwIfAborted(signal);
  await setDoc(dictRef, payload, { merge: true });
  throwIfAborted(signal);
}

export async function handleTodoCRUD({ action, onAddTodo, onUpdateTodo, onDeleteTodo, signal }) {
  throwIfAborted(signal);
  assertActionEvidenceAllowed(action);
  let mType = 'add';
  const cleanId = action.id ? String(action.id).replace(/[^a-zA-Z0-9_-]/g, '') : null;

  if (action.manageType === 'delete' || action.actionType === 'delete') {
    mType = 'delete';
  } else if (action.manageType === 'update' || action.actionType === 'update') {
    mType = 'update';
  } else if (cleanId && !action.fundCode) {
    mType = 'update';
  }

  if (mType === 'add') {
    if (!action.fundCode || !action.fundName) {
      throw new Error("大模型生成了无效的新增卡片 (丢失核心参数)，已安全拦截，请驳回修改。");
    }
    throwIfAborted(signal);
    await onAddTodo({
      type: 'ai_plan',
      fundCode: action.fundCode,
      fundName: action.fundName,
      actionType: action.tradeDirection || action.actionType || 'observe',
      amount: action.amount || 0,
      condition: action.condition || '',
      priority: action.priority || 'medium',
      marketOpportunity: action.marketOpportunity === true,
      ...buildActionEvidenceAudit(action),
      isCompleted: false,
      createdAt: new Date().toISOString()
    });
    throwIfAborted(signal);
  } else if (mType === 'update') {
    if (!cleanId) throw new Error("大模型未返回有效的待办ID，无法顺延/更新。");
    const updatePayload = { updatedAt: new Date().toISOString() };
    if (action.condition) updatePayload.condition = action.condition;
    if (action.amount !== undefined) updatePayload.amount = action.amount;
    if (action.priority) updatePayload.priority = action.priority;
    if (action.actionType) updatePayload.actionType = action.actionType;
    if (action.fundName) updatePayload.fundName = action.fundName;
    if (action.fundCode) updatePayload.fundCode = action.fundCode;
    if (typeof action.marketOpportunity === 'boolean') updatePayload.marketOpportunity = action.marketOpportunity;
    Object.assign(updatePayload, buildActionEvidenceAudit(action));
    throwIfAborted(signal);
    await onUpdateTodo(cleanId, updatePayload);
    throwIfAborted(signal);
  } else if (mType === 'delete') {
    if (!cleanId) throw new Error("大模型未返回有效的待办ID，无法删除。");
    throwIfAborted(signal);
    await onDeleteTodo(cleanId);
    throwIfAborted(signal);
  }
}

// ---- 5. 记账/调仓处理器 ----
export async function handleLedgerTransaction({ action, formData, user, settings, signal }) {
  throwIfAborted(signal);
  assertActionEvidenceAllowed(action);
  const parsedAmount = Number(action.amount);
  const fundsRef = collection(db, 'artifacts', appId, 'users', user.uid, 'funds');
  const q = query(fundsRef, where('fundCode', '==', action.fundCode));
  throwIfAborted(signal);
  const querySnapshot = await getDocs(q);
  throwIfAborted(signal);
  const todayStr = new Date().toISOString().split('T')[0];

  if (action.actionType === 'delete') {
    const transactionId = typeof action.transactionId === 'string' ? action.transactionId.trim() : '';
    if (!transactionId) {
      const error = new Error('撤销交易必须提供原账本记录的 transactionId；真实账本写入已阻断。');
      error.code = 'MISSING_TRANSACTION_ID';
      throw error;
    }
    if (querySnapshot.empty) throw new Error("未找到该基金的持仓记录。");
    const fundDoc = querySnapshot.docs[0];
    const fundData = fundDoc.data();
    const transactions = Array.isArray(fundData.transactions) ? fundData.transactions : [];
    const targetIndex = transactions.findIndex(t => String(t?.id || '').trim() === transactionId);
    if (targetIndex === -1) {
      const error = new Error(`未找到 transactionId 为 ${transactionId} 的记录；真实账本写入已阻断。`);
      error.code = 'TRANSACTION_NOT_FOUND';
      throw error;
    }

    const targetTx = transactions[targetIndex];
    if (!['buy', 'sell'].includes(targetTx.type)) {
      const error = new Error('目标交易类型无法核验；真实账本写入已阻断。');
      error.code = 'INVALID_TRANSACTION_TYPE';
      throw error;
    }

    const targetAmount = Number(targetTx.amountRaw);
    const targetUnitNav = Number(targetTx.unitNav);
    const targetFee = targetTx.fee === undefined || targetTx.fee === null || targetTx.fee === ''
      ? 0
      : Number(targetTx.fee);
    let sharesToRevert = Number(targetTx.sharesDelta);
    if (!Number.isFinite(sharesToRevert) || sharesToRevert <= 0) {
      if (!Number.isFinite(targetAmount) || targetAmount <= 0
        || !Number.isFinite(targetUnitNav) || targetUnitNav <= 0
        || !Number.isFinite(targetFee) || targetFee < 0) {
        const error = new Error('无法核验删除交易所需的历史净值或份额；真实账本写入已阻断。');
        error.code = 'MISSING_TRANSACTION_NAV';
        throw error;
      }
      let netAmount = targetAmount;
      if (targetTx.type === 'buy') netAmount -= targetFee;
      if (targetTx.type === 'sell') netAmount += targetFee;
      sharesToRevert = Number((netAmount / targetUnitNav).toFixed(2));
    }
    if (!Number.isFinite(targetAmount) || targetAmount <= 0
      || !Number.isFinite(sharesToRevert) || sharesToRevert <= 0) {
      const error = new Error('无法核验删除交易所需的历史净值或份额；真实账本写入已阻断。');
      error.code = 'MISSING_TRANSACTION_NAV';
      throw error;
    }

    const updatedTransactions = transactions.filter((_, index) => index !== targetIndex);
    let newShares = Number(fundData.shares || 0);
    if (targetTx.type === 'buy') newShares = Math.max(0, newShares - sharesToRevert);
    if (targetTx.type === 'sell') newShares += sharesToRevert;

    throwIfAborted(signal);
    await updateDoc(fundDoc.ref, { transactions: updatedTransactions, shares: Number(newShares.toFixed(2)) });

    if (settings.idleFunds !== undefined) {
      let newIdle = Number(settings.idleFunds);
      if (targetTx.type === 'buy') newIdle += targetAmount;
      if (targetTx.type === 'sell') newIdle = Math.max(0, newIdle - targetAmount);
      throwIfAborted(signal);
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'general'), { idleFunds: newIdle }, { merge: true });
    }
  } else {
    let currentNav = null;
    let navFetchError = null;
    try {
      const targetUrl = `https://danjuanfunds.com/djapi/fund/${action.fundCode}`;
      const fetchUrl = settings.proxyMode === 'custom' && settings.customProxyUrl
        ? (settings.customProxyUrl.includes('{{url}}') ? settings.customProxyUrl.replace('{{url}}', encodeURIComponent(targetUrl)) : settings.customProxyUrl + targetUrl)
        : `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`;
      throwIfAborted(signal);
      const res = await fetch(fetchUrl, { signal });
      throwIfAborted(signal);
      const data = await res.json();
      const actualData = settings.proxyMode === 'custom' ? data : JSON.parse(data.contents);
      const fetchedNav = parseFloat(actualData?.data?.fund_derived?.unit_nav);
      if (!isNaN(fetchedNav) && fetchedNav > 0) currentNav = fetchedNav;
    } catch (error) {
      navFetchError = error;
      console.warn("净值抓取失败");
    }

    if (!Number.isFinite(currentNav) || currentNav <= 0) {
      const error = new Error('无法核验交易所需的最新净值；真实账本写入已阻断。');
      error.code = 'MISSING_TRANSACTION_NAV';
      if (navFetchError) error.cause = navFetchError;
      throw error;
    }

    throwIfAborted(signal);
    const txDate = formData.date || todayStr;
    const feeAmount = Number(formData.fee) || 0;
    let sharesDelta = 0;

    if (formData.shares && Number(formData.shares) > 0) {
      sharesDelta = Number(formData.shares);
    } else {
      let netAmount = parsedAmount;
      if (action.actionType === 'buy') netAmount -= feeAmount;
      if (action.actionType === 'sell') netAmount += feeAmount;
      sharesDelta = Number((netAmount / currentNav).toFixed(2));
    }
    sharesDelta = Number(sharesDelta.toFixed(2));

    const newTx = {
      id: Date.now().toString(), date: txDate, amountRaw: parsedAmount.toString(), type: action.actionType,
      unitNav: currentNav, sharesDelta, fee: feeAmount,
    };

    if (!querySnapshot.empty) {
      const fundDoc = querySnapshot.docs[0];
      const fundData = fundDoc.data();
      const updatedTransactions = [...(fundData.transactions || []), newTx];
      let currentShares = Number(fundData.shares || 0);
      if (action.actionType === 'buy') currentShares += sharesDelta;
      else if (action.actionType === 'sell') currentShares = Math.max(0, currentShares - sharesDelta);
      const nextShares = Number(currentShares.toFixed(2));
      const nextCurrentValue = Math.round(nextShares * currentNav * 100) / 100;

      throwIfAborted(signal);
      await updateDoc(fundDoc.ref, {
        transactions: updatedTransactions,
        shares: nextShares,
        lastNav: currentNav,
        lastNavDate: todayStr,
        ...(fundData.mode !== 'manual' ? { currentValue: nextCurrentValue, currentValueRaw: String(nextCurrentValue) } : {}),
        updatedAt: new Date().toISOString(),
      });
    } else {
      const newFundRef = doc(fundsRef, Date.now().toString());
      const initialShares = action.actionType === 'buy' ? sharesDelta : 0;
      const initialCurrentValue = Math.round(initialShares * currentNav * 100) / 100;
      throwIfAborted(signal);
      await setDoc(newFundRef, {
        name: action.fundName || action.fundCode, fundCode: action.fundCode, mode: 'auto',
        shares: initialShares, currentValueRaw: String(initialCurrentValue), currentValue: initialCurrentValue, isArchived: false,
        lastNav: currentNav, lastNavDate: txDate, transactions: [newTx], updatedAt: new Date().toISOString()
      });
    }

    if (settings.idleFunds !== undefined) {
      let newIdle = Number(settings.idleFunds);
      if (action.actionType === 'buy') newIdle = Math.max(0, newIdle - parsedAmount);
      else if (action.actionType === 'sell') newIdle += parsedAmount;
      throwIfAborted(signal);
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'general'), { idleFunds: newIdle }, { merge: true });
    }
  }
}

// ---- 5. 市场复核快照自动存储（无需用户确认） ----
async function getLatestOfficialPermission(user, signal) {
  throwIfAborted(signal);
  const reviewsRef = collection(db, 'artifacts', appId, 'users', user.uid, 'market_assessments');
  throwIfAborted(signal);
  const reviewSnapshot = await getDocs(query(reviewsRef, orderBy('createdAt', 'desc'), limit(60)));
  throwIfAborted(signal);
  const latestOfficial = reviewSnapshot.docs.find(item => item.data().reviewType === 'CLOSE_OFFICIAL');
  const data = latestOfficial?.data();
  return data?.decisionSummary?.permission
    || data?.marketAssessment?.permission
    || data?.audit?.marketAssessment?.permission
    || NO_PREVIOUS_PERMISSION;
}

export async function handleScoreRecord({ action, user, signal }) {
  throwIfAborted(signal);
  assertActionEvidenceAllowed(action);
  if (!user || !db) {
    const error = new Error('市场复核历史存储上下文缺失；本次记录未写入。');
    error.code = 'MISSING_MARKET_REVIEW_STORE_CONTEXT';
    throw error;
  }
  const normalizedAction = normalizeMarketAssessment(action.marketAssessment)
    ? normalizeMarketReviewTiming(action)
    : action;
  const safeDate = getDailyMarketReviewId(normalizedAction.date || new Date().toISOString().split('T')[0]);
  if (normalizedAction.reviewType === 'DEGRADED_ATTEMPT') {
    const createdAt = normalizedAction.createdAt || new Date().toISOString();
    const attemptId = `${safeDate}__degraded__${createdAt.replace(/[^0-9A-Za-z]/g, '')}`;
    const evidenceIssues = Array.isArray(normalizedAction.evidenceIssues) ? normalizedAction.evidenceIssues.map(issue => ({
      callId: issue.callId || null,
      toolName: issue.toolName || null,
      status: issue.status || issue.toolStatus || 'DEGRADED',
      reason: issue.reason || 'NON_READY_EVIDENCE',
      source: issue.source || 'UNKNOWN_SOURCE',
      observedAt: issue.observedAt || null,
      fetchedAt: issue.fetchedAt || null,
    })) : [];
    const record = {
      date: safeDate,
      createdAt,
      reviewType: 'DEGRADED_ATTEMPT',
      requestedReviewType: normalizedAction.requestedReviewType || null,
      previousPermission: null,
      permissionChanged: false,
      changeReason: normalizedAction.changeReason || '依赖证据未达到 READY',
      evidenceMode: 'DATA_GAP',
      evidenceStatus: 'DEGRADED',
      evidenceRefs: Array.isArray(normalizedAction.evidenceRefs) ? normalizedAction.evidenceRefs : [],
      evidenceIssues,
      evidenceTrace: sanitizeEvidenceTrace(normalizedAction.evidenceTrace),
      assessmentContext: {
        previousPermission: normalizedAction.assessmentContext?.previousPermission || normalizedAction.previousPermission || null,
        permission: normalizedAction.assessmentContext?.permission || normalizedAction.marketAssessment?.permission || null,
        outlook7d: normalizedAction.assessmentContext?.outlook7d || normalizedAction.marketAssessment?.outlook7d || null,
        outlook20d: normalizedAction.assessmentContext?.outlook20d || normalizedAction.marketAssessment?.outlook20d || null,
        entryPlaybook: normalizedAction.assessmentContext?.entryPlaybook || normalizedAction.marketAssessment?.entryPlaybook || null,
        dataAsOf: normalizedAction.assessmentContext?.dataAsOf || normalizedAction.marketAssessment?.dataAsOf || null,
        evidence: normalizedAction.assessmentContext?.evidence || normalizedAction.marketAssessment?.evidence || null,
        counterEvidence: normalizedAction.assessmentContext?.counterEvidence || normalizedAction.marketAssessment?.counterEvidence || null,
        dataGaps: normalizedAction.assessmentContext?.dataGaps || normalizedAction.marketAssessment?.dataGaps || null,
        recommendedPace: normalizedAction.assessmentContext?.recommendedPace || normalizedAction.marketAssessment?.recommendedPace || null,
        changeTriggers: normalizedAction.assessmentContext?.changeTriggers || normalizedAction.marketAssessment?.changeTriggers || null,
      },
    };
    throwIfAborted(signal);
    await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'market_assessments', attemptId), record);
    throwIfAborted(signal);
    return;
  }
  const previousPermission = await getLatestOfficialPermission(user, signal);
  const permissionChanged = previousPermission !== NO_PREVIOUS_PERMISSION
    && previousPermission !== normalizedAction.marketAssessment?.permission;
  const review = normalizeMarketReview({
    ...normalizedAction,
    previousPermission,
    permissionChanged,
  }, previousPermission);
  if (!review) {
    const error = new Error('市场复核快照不完整，或盘中预警试图提高风险许可；本次记录未写入。');
    error.code = 'INCOMPLETE_MARKET_REVIEW';
    error.reason = 'MARKET_REVIEW_SCHEMA_INVALID_OR_PERMISSION_TRANSITION';
    throw error;
  }
  const createdAt = action.createdAt || new Date().toISOString();
  const snapRef = doc(db, 'artifacts', appId, 'users', user.uid, 'market_assessments', safeDate);
  const record = {
    date: safeDate,
    createdAt,
    reviewType: review.reviewType,
    previousPermission: review.previousPermission,
    permissionChanged: review.permissionChanged,
    changeReason: review.changeReason,
    ...buildActionEvidenceAudit(normalizedAction),
    decisionSummary: buildMarketReviewDigest({ ...review, date: safeDate, createdAt }),
    audit: {
      ...review,
      ...buildActionEvidenceAudit(normalizedAction),
      date: safeDate,
      createdAt,
      verdict: normalizedAction.verdict || null,
      totalValue: normalizedAction.totalValue ?? null,
      totalProfit: normalizedAction.totalProfit ?? null,
      overallXirr: normalizedAction.overallXirr ?? null,
    },
  };
  throwIfAborted(signal);
  await setDoc(snapRef, record);
  throwIfAborted(signal);
}

// ---- 6. 独立市场机会自动存储（每日复核产生，不创建待办或交易） ----
export async function handleMarketOpportunityRecord({ action, user }) {
  if (!user || !db || !Array.isArray(action.opportunities)) return;
  const now = new Date().toISOString();
  const verifiedPermission = await getLatestOfficialPermission(user);

  for (const opportunity of action.opportunities) {
    const opportunityKey = String(opportunity.opportunityKey || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!opportunityKey) throw new Error('市场机会缺少有效的稳定标识。');
    if (opportunity.status === 'ENTERABLE') {
      if (['BLOCK', 'DEFENSIVE', NO_PREVIOUS_PERMISSION].includes(verifiedPermission)) {
        throw new Error('当前已验证的市场许可不允许把机会标为可介入。');
      }
      if (opportunity.permissionAtDecision !== verifiedPermission) {
        throw new Error('机会记录的市场许可与最新正式复核不一致。');
      }
    }

    const opportunityRef = doc(db, 'artifacts', appId, 'users', user.uid, 'market_opportunities', opportunityKey);
    const existing = await getDoc(opportunityRef);
    await setDoc(opportunityRef, {
      ...opportunity,
      opportunityKey,
      createdAt: existing.exists() ? existing.data().createdAt || now : now,
      updatedAt: now,
      lastReviewedAt: now,
    }, { merge: true });
  }
}

// 旧集合仅归档：复制完成后保留原始 scoring_snapshots，绝不删除。
export async function migrateLegacySnapshots({ user }) {
  if (!user || !db) return { skipped: true, reason: 'missing_user_or_db' };

  const userPath = ['artifacts', appId, 'users', user.uid];
  const markerRef = doc(db, ...userPath, 'system', 'market_assessment_migration_v1');
  const marker = await getDoc(markerRef);
  if (marker.exists()) return { skipped: true, ...marker.data() };

  const sourceSnapshot = await getDocs(collection(db, ...userPath, 'scoring_snapshots'));
  let archivedLegacy = 0;
  let migratedReviews = 0;
  const migratedAt = new Date().toISOString();

  for (const sourceDoc of sourceSnapshot.docs) {
    const source = sourceDoc.data();
    const destination = classifySnapshotForArchive(source);
    if (destination === 'market_assessments') {
      const assessment = source.marketAssessment;
      const previousPermission = source.previousPermission || NO_PREVIOUS_PERMISSION;
      const permissionChanged = typeof source.permissionChanged === 'boolean'
        ? source.permissionChanged
        : previousPermission !== NO_PREVIOUS_PERMISSION && previousPermission !== assessment.permission;
      const migratedReview = {
        date: source.date || sourceDoc.id,
        createdAt: source.createdAt || migratedAt,
        reviewType: source.reviewType || 'CLOSE_OFFICIAL',
        previousPermission,
        permissionChanged,
        changeReason: source.changeReason || '从混合快照集合迁移，原记录未保存变化原因。',
      };
      await setDoc(doc(db, ...userPath, destination, sourceDoc.id), {
        ...migratedReview,
        decisionSummary: buildMarketReviewDigest({ ...source, ...migratedReview }),
        audit: source,
        migratedFrom: 'scoring_snapshots',
        migratedAt,
      });
      migratedReviews += 1;
    } else {
      await setDoc(doc(db, ...userPath, destination, sourceDoc.id), {
        ...source,
        archivedFrom: 'scoring_snapshots',
        archivedAt: migratedAt,
      }, { merge: true });
      archivedLegacy += 1;
    }
  }

  const result = { archivedLegacy, migratedReviews, completedAt: migratedAt };
  await setDoc(markerRef, result);
  return result;
}

// ---- 分发器：根据 action.toolType 路由 ----
export async function dispatchAction(action, formData, ctx) {
  const { setMessages, user, signal } = ctx;
  throwIfAborted(signal);

  if (action.toolType === 'data_confirmation') {
    await handleDataConfirmation({ action, formData, ...ctx });
    return; // 已自行管理 loading 和 messages
  }

  // memo / fof_dict / todo / ledger / score_record：写入后统一标记完成
  if (action.toolType === 'memo') {
    await handleMemoWrite({ action, user, signal });
  } else if (action.toolType === 'score_record') {
    await handleScoreRecord({ action, user, signal });
  } else if (action.toolType === 'market_opportunity_record') {
    await handleMarketOpportunityRecord({ action, user, signal });
  } else if (action.toolType === 'fof_dict') {
    await handleFofDictWrite({ action, user, formData, signal });
  } else if (action.toolType === 'todo') {
    await handleTodoCRUD({ action, onAddTodo: ctx.onAddTodo, onUpdateTodo: ctx.onUpdateTodo, onDeleteTodo: ctx.onDeleteTodo, signal });
  } else {
    await handleLedgerTransaction({ action, formData, user, settings: ctx.settings, signal });
  }

  // 统一标记 action 为 completed 并同步云端
  throwIfAborted(signal);
  const activeConvId = ctx.activeConvId || 'default';
  setMessages(prev => {
    throwIfAborted(signal);
    const newMsgs = markActionStatus(prev, action.cardId, 'completed');
    syncChatToCloud(user, newMsgs, activeConvId, signal);
    return newMsgs;
  });
}
export const buildAutomaticRecordFailureNotice = (error) => (
  `> ⚠️ 市场复核历史写入失败：${error?.message || '未知存储错误'}。本轮分析正文仍然有效，但此次记录未成为可读取的正式历史，请稍后重新执行正式复核。`
);
