// AI 操作卡片处理器：按 toolType 分发处理用户确认的 AI 操作（数据入库、备忘录更新、交易记录写入等），将 handleConfirmAction 拆分为独立函数
import { doc, setDoc, getDoc, getDocs, collection, query, where, orderBy, limit, updateDoc } from 'firebase/firestore';

// ---
import { db, appId } from '../../config/firebase';
import { chatWithPortfolioAI } from '../../utils/ai';
import { buildMarketReviewDigest, classifySnapshotForArchive, getDailyMarketReviewId, NO_PREVIOUS_PERMISSION, normalizeMarketReview } from '../../utils/ai/market-policy';
import { buildConversationPatch } from '../../utils/conversationMeta';
import { buildOcrEvidenceContext } from '../../utils/ai/context-manager';

// ---- 工具函数：更新消息列表中指定 action 的状态 ----
function markActionStatus(messages, cardId, status) {
  return messages.map(m => {
    if (m.isAction && m.actions) {
      return { ...m, actions: m.actions.map(a => a.cardId === cardId ? { ...a, status } : a) };
    }
    return m;
  });
}

function appendAiReply(prevMessages, reply) {
  const finalMessages = [...prevMessages];
  if (typeof reply === 'object' && reply.type === 'ACTION_REQUIRED') {
    const actionsWithStatus = reply.payload.map((act, idx) => ({
      ...act, cardId: `act_${Date.now()}_${idx}`, status: 'pending'
    }));
    finalMessages.push({ role: 'assistant', content: reply.text, isAction: true, actions: actionsWithStatus });
  } else {
    finalMessages.push({ role: 'assistant', content: reply });
  }
  return finalMessages;
}

async function syncChatToCloud(user, messages, activeConvId) {
  if (!user || !db) return;
  const convId = activeConvId || 'default';
  // 写入 chat_convs/{convId}（新版多对话路径）
  const ref = doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId);
  const currentSnapshot = await getDoc(ref).catch(err => {
    console.warn('读取对话元数据失败', err);
    return null;
  });
  const metadata = currentSnapshot?.exists() ? currentSnapshot.data() : {};
  const payload = buildConversationPatch(messages, metadata);
  await setDoc(ref, payload, { merge: true }).catch(err => console.warn('同步对话到云端失败:', err));
}

// ---- 1. 数据确认处理器 ----
export async function handleDataConfirmation({ action, formData, setMessages, settings, portfolioStats, useWebSearch, enableMacroRadar, messages, todos, memos, user, activeConvId, signal }) {
  // 防御：extractedText 为空时不发 AI 请求
  if (!formData?.extractedText?.trim()) {
    setMessages(prev => markActionStatus(prev, action.cardId, 'completed'));
    setMessages(prev => {
      const finalMessages = [...prev, { role: 'assistant', content: '❌ 数据解析失败或内容为空，请重新上传文件。', timestamp: new Date().toISOString() }];
      syncChatToCloud(user, finalMessages, activeConvId);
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
  setMessages(prev => markActionStatus(prev, action.cardId, 'completed'));
  const stitchedPrompt = `${ocrEvidence}\n\n【用户的原始指令】：${action.originalMessage || '请分析上述用户证据，并清楚区分可核验事实、推断和缺失数据。'}`;

  const chatHistory = messages.filter(m => !m.isAction && m.role !== 'system');
  const reply = await chatWithPortfolioAI(settings, portfolioStats, chatHistory, stitchedPrompt, activeMarketData, useWebSearch, todos, memos, null, null, { signal });

  setMessages(prev => {
    const finalMessages = appendAiReply(prev, reply);
    syncChatToCloud(user, finalMessages, activeConvId);
    return finalMessages;
  });
}

// ---- 2. 备忘录写入处理器 ----
export async function handleMemoWrite({ action, user }) {
  const memoRef = doc(db, 'artifacts', appId, 'users', user.uid, 'ai_memos', action.target);
  await setDoc(memoRef, {
    target: action.target,
    targetName: action.targetName,
    decisionType: action.decisionType,
    coreLogic: action.coreLogic,
    updatedAt: new Date().toISOString()
  }, { merge: true });
}

// [FOF字典处理器已删除]
// ---- 4. 待办事项 CRUD 处理器 ----
export async function handleTodoCRUD({ action, onAddTodo, onUpdateTodo, onDeleteTodo }) {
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
    await onAddTodo({
      type: 'ai_plan',
      fundCode: action.fundCode,
      fundName: action.fundName,
      actionType: action.tradeDirection || action.actionType || 'observe',
      amount: action.amount || 0,
      condition: action.condition || '',
      priority: action.priority || 'medium',
      marketOpportunity: action.marketOpportunity === true,
      isCompleted: false,
      createdAt: new Date().toISOString()
    });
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
    await onUpdateTodo(cleanId, updatePayload);
  } else if (mType === 'delete') {
    if (!cleanId) throw new Error("大模型未返回有效的待办ID，无法删除。");
    await onDeleteTodo(cleanId);
  }
}

// ---- 5. 记账/调仓处理器 ----
export async function handleLedgerTransaction({ action, formData, user, settings }) {
  const parsedAmount = Number(action.amount);
  const fundsRef = collection(db, 'artifacts', appId, 'users', user.uid, 'funds');
  const q = query(fundsRef, where('fundCode', '==', action.fundCode));
  const querySnapshot = await getDocs(q);
  const todayStr = new Date().toISOString().split('T')[0];

  if (action.actionType === 'delete') {
    if (querySnapshot.empty) throw new Error("未找到该基金的持仓记录。");
    const fundDoc = querySnapshot.docs[0];
    const fundData = fundDoc.data();
    const transactions = fundData.transactions || [];
    const targetIndex = transactions.slice().reverse().findIndex(t => Number(t.amountRaw) === parsedAmount);
    if (targetIndex === -1) throw new Error(`未找到金额为 ${parsedAmount} 的记录。`);

    const realIndex = transactions.length - 1 - targetIndex;
    const targetTx = transactions[realIndex];
    transactions.splice(realIndex, 1);

    const fallbackNav = fundData.lastNav || 1;
    const sharesToRevert = Number((parsedAmount / fallbackNav).toFixed(2));
    let newShares = Number(fundData.shares || 0);
    if (targetTx.type === 'buy') newShares = Math.max(0, newShares - sharesToRevert);
    if (targetTx.type === 'sell') newShares += sharesToRevert;

    await updateDoc(fundDoc.ref, { transactions, shares: Number(newShares.toFixed(2)) });

    if (settings.idleFunds !== undefined) {
      let newIdle = Number(settings.idleFunds);
      if (targetTx.type === 'buy') newIdle += parsedAmount;
      if (targetTx.type === 'sell') newIdle = Math.max(0, newIdle - parsedAmount);
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'general'), { idleFunds: newIdle }, { merge: true });
    }
  } else {
    let currentNav = 1;
    try {
      const targetUrl = `https://danjuanfunds.com/djapi/fund/${action.fundCode}`;
      const fetchUrl = settings.proxyMode === 'custom' && settings.customProxyUrl
        ? (settings.customProxyUrl.includes('{{url}}') ? settings.customProxyUrl.replace('{{url}}', encodeURIComponent(targetUrl)) : settings.customProxyUrl + targetUrl)
        : `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`;
      const res = await fetch(fetchUrl);
      const data = await res.json();
      const actualData = settings.proxyMode === 'custom' ? data : JSON.parse(data.contents);
      const fetchedNav = parseFloat(actualData?.data?.fund_derived?.unit_nav);
      if (!isNaN(fetchedNav) && fetchedNav > 0) currentNav = fetchedNav;
    } catch (e) { console.warn("净值抓取失败"); }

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

    const newTx = { id: Date.now().toString(), date: txDate, amountRaw: parsedAmount.toString(), type: action.actionType };

    if (!querySnapshot.empty) {
      const fundDoc = querySnapshot.docs[0];
      const fundData = fundDoc.data();
      const updatedTransactions = [...(fundData.transactions || []), newTx];
      let currentShares = Number(fundData.shares || 0);
      if (action.actionType === 'buy') currentShares += sharesDelta;
      else if (action.actionType === 'sell') currentShares = Math.max(0, currentShares - sharesDelta);

      await updateDoc(fundDoc.ref, { transactions: updatedTransactions, shares: Number(currentShares.toFixed(2)), lastNav: currentNav, lastNavDate: todayStr });
    } else {
      const newFundRef = doc(fundsRef, Date.now().toString());
      await setDoc(newFundRef, {
        name: action.fundName || action.fundCode, fundCode: action.fundCode, mode: 'auto',
        shares: action.actionType === 'buy' ? sharesDelta : 0, currentValueRaw: '0', currentValue: 0, isArchived: false,
        lastNav: currentNav, lastNavDate: txDate, transactions: [newTx], updatedAt: new Date().toISOString()
      });
    }

    if (settings.idleFunds !== undefined) {
      let newIdle = Number(settings.idleFunds);
      if (action.actionType === 'buy') newIdle = Math.max(0, newIdle - parsedAmount);
      else if (action.actionType === 'sell') newIdle += parsedAmount;
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'general'), { idleFunds: newIdle }, { merge: true });
    }
  }
}

// ---- 5. 市场复核快照自动存储（无需用户确认） ----
async function getLatestOfficialPermission(user) {
  const reviewsRef = collection(db, 'artifacts', appId, 'users', user.uid, 'market_assessments');
  const reviewSnapshot = await getDocs(query(reviewsRef, orderBy('createdAt', 'desc'), limit(60)));
  const latestOfficial = reviewSnapshot.docs.find(item => item.data().reviewType === 'CLOSE_OFFICIAL');
  const data = latestOfficial?.data();
  return data?.decisionSummary?.permission
    || data?.marketAssessment?.permission
    || data?.audit?.marketAssessment?.permission
    || NO_PREVIOUS_PERMISSION;
}

export async function handleScoreRecord({ action, user }) {
  if (!user || !db) return;
  const safeDate = getDailyMarketReviewId(action.date || new Date().toISOString().split('T')[0]);
  const previousPermission = await getLatestOfficialPermission(user);
  const permissionChanged = previousPermission !== NO_PREVIOUS_PERMISSION
    && previousPermission !== action.marketAssessment?.permission;
  const review = normalizeMarketReview({
    ...action,
    previousPermission,
    permissionChanged,
  }, previousPermission);
  if (!review) throw new Error('市场复核快照不完整，或盘中预警试图提高风险许可。');
  const createdAt = action.createdAt || new Date().toISOString();
  const snapRef = doc(db, 'artifacts', appId, 'users', user.uid, 'market_assessments', safeDate);
  const record = {
    date: safeDate,
    createdAt,
    reviewType: review.reviewType,
    previousPermission: review.previousPermission,
    permissionChanged: review.permissionChanged,
    changeReason: review.changeReason,
    decisionSummary: buildMarketReviewDigest({ ...review, date: safeDate, createdAt }),
    audit: {
      ...review,
      date: safeDate,
      createdAt,
      verdict: action.verdict || null,
      totalValue: action.totalValue ?? null,
      totalProfit: action.totalProfit ?? null,
      overallXirr: action.overallXirr ?? null,
    },
  };
  await setDoc(snapRef, record);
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
  const { setMessages, user } = ctx;

  if (action.toolType === 'data_confirmation') {
    await handleDataConfirmation({ action, formData, ...ctx });
    return; // 已自行管理 loading 和 messages
  }

  // memo / fof_dict / todo / ledger / score_record：写入后统一标记完成
  if (action.toolType === 'memo') {
    await handleMemoWrite({ action, user });
  } else if (action.toolType === 'score_record') {
    await handleScoreRecord({ action, user });
  } else if (action.toolType === 'fof_dict') {
    await handleFofDictWrite({ action, user, formData });
  } else if (action.toolType === 'todo') {
    await handleTodoCRUD({ action, onAddTodo: ctx.onAddTodo, onUpdateTodo: ctx.onUpdateTodo, onDeleteTodo: ctx.onDeleteTodo });
  } else {
    await handleLedgerTransaction({ action, formData, user, settings: ctx.settings });
  }

  // 统一标记 action 为 completed 并同步云端
  const activeConvId = ctx.activeConvId || 'default';
  setMessages(prev => {
    const newMsgs = markActionStatus(prev, action.cardId, 'completed');
    syncChatToCloud(user, newMsgs, activeConvId);
    return newMsgs;
  });
}
