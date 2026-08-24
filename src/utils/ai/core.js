// AI 核心对话与单次分析入口，统一委托给编排器
import { fetchQuantitativeSnapshot, persistQuantitativeSnapshot } from './market-snapshot';
import { buildFundAnalysisPrompt, buildPortfolioAnalysisPrompt } from './prompts/index';
import { orchestratorChat } from './orchestrator';
import { debugLog } from '../debugLog';
import { auth, appId, db } from '../../config/firebase';
import { assertAiAnalysisEnabled } from '../../config/featureFlags';
import { getEffectiveToolLoopLimit } from './tool-budget';

const getFirestoreContext = () => auth.currentUser?.uid
  ? { db, appId, userId: auth.currentUser.uid }
  : null;

const createAbortError = reason => {
  if (reason?.name === 'AbortError') return reason;
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  if (reason !== undefined) error.cause = reason;
  return error;
};

const throwIfAborted = signal => {
  if (signal?.aborted) throw createAbortError(signal.reason);
};

const createMarketDataUnavailableError = dataset => {
  const status = dataset?.status || 'MISSING';
  const error = new Error(`前置行情 ${status}：${dataset?.reason || '行情快照不可用于单次分析'}`);
  error.code = 'AI_MARKET_DATA_UNAVAILABLE';
  error.status = status;
  error.reason = dataset?.reason || null;
  return error;
};

const getQuantitativeMarketText = async (settings, depth = 'full', signal) => {
  const firestoreContext = getFirestoreContext();
  const snapshot = await fetchQuantitativeSnapshot(settings, {
    depth,
    marketEnabled: true,
    firestoreContext,
    signal,
  });
  throwIfAborted(signal);
  if (snapshot.datasets?.market?.status !== 'READY') {
    throw createMarketDataUnavailableError(snapshot.datasets?.market);
  }
  if (!signal) {
    try {
      await persistQuantitativeSnapshot(snapshot, firestoreContext);
    } catch (error) {
      console.warn('[量化快照] 分析模式历史持久化失败:', error.message);
    }
  }
  return snapshot.text || snapshot.marketText || '';
};

// ============================================================================
// 1. Single fund analysis - delegates to orchestrator
// ============================================================================
export const analyzeFundWithAI = async (settings, fund, profile, _marketData, options = {}) => {
  assertAiAnalysisEnabled();
  const marketEnv = await getQuantitativeMarketText(settings, 'full', options.signal);
  const analysisPrompt = buildFundAnalysisPrompt(fund, profile, settings, marketEnv, '');
  const analysisSystem = '你是基于证据的单基分析助手。只使用注入的固定快照，区分 VERIFIED、DERIVED、STALE、MISSING；缺证时只能给出数据缺口和条件式建议。';

  return await orchestratorChat({
    settings,
    analysisMode: true,
    analysisPrompt,
    analysisSystem,
    portfolioStats: {},
    newMessage: analysisPrompt,
    firestoreContext: getFirestoreContext(),
    useWebSearch: false,
    signal: options.signal,
  });
};

// ============================================================================
// 2. Full portfolio analysis - delegates to orchestrator
// ============================================================================
export const analyzePortfolioWithAI = async (settings, portfolioStats, _marketData, options = {}) => {
  assertAiAnalysisEnabled();
  const injectedMarket = await getQuantitativeMarketText(settings, 'full', options.signal);
  const analysisPrompt = buildPortfolioAnalysisPrompt(portfolioStats, settings, injectedMarket, '');
  const analysisSystem = '你是基于证据的组合分析助手。只使用注入的固定快照，区分 VERIFIED、DERIVED、STALE、MISSING；缺证时只能给出数据缺口和条件式建议。';

  return await orchestratorChat({
    settings,
    analysisMode: true,
    analysisPrompt,
    analysisSystem,
    portfolioStats,
    newMessage: analysisPrompt,
    firestoreContext: getFirestoreContext(),
    useWebSearch: false,
    signal: options.signal,
  });
};

// ============================================================================
// 3. Chat dialog - delegates to Orchestrator
// ============================================================================
export const chatWithPortfolioAI = async (
  settings, portfolioStats, chatHistory, newMessage, marketData,
  useWebSearch = true, todos = [], memos = [], onStatus = null, firestoreContext = null, options = {}
) => {
  const pipelineResult = await orchestratorChat({
    settings, portfolioStats, chatHistory, newMessage, marketData,
    todos, memos, onStatus, firestoreContext, useWebSearch, signal: options.signal,
    testRuntimeDeps: import.meta.env.MODE === 'test' ? options.testRuntimeDeps : undefined,
  });

  let {
    text: accumulatedContent,
    reasoning,
    pendingActions,
    roundNum,
    answerContract,
  } = pipelineResult;

  if (!accumulatedContent) {
    accumulatedContent = pipelineResult.data?.choices?.[0]?.message?.content || '';
    if (!accumulatedContent && pipelineResult.data?.candidates?.[0]?.content?.parts) {
      accumulatedContent = pipelineResult.data.candidates[0].content.parts
        .filter(p => p.text).map(p => p.text).join('\n');
    }
  }

  if (!accumulatedContent) {
    const configuredMax = getEffectiveToolLoopLimit(settings.maxToolLoops);
    if (pipelineResult.terminationReason === 'MAX_TOOL_ROUNDS') {
      accumulatedContent = '【MAX_TOOL_ROUNDS】AI 已达到 ' + configuredMax + ' 轮工具调用上限，响应被安全终止，不能视为完整分析。';
    } else if (reasoning) {
      accumulatedContent = '*(系统提示：AI 思考过程过长导致正文被截断，请直接阅读深度思考过程，或让 AI 精简总结)*';
    }
  }

  const thinkMatch = accumulatedContent.match(/<think>([\s\S]*?)<\/think>/);
  if (thinkMatch) {
    accumulatedContent = accumulatedContent.replace(/<think>[\s\S]*?<\/think>/, '').trim();
  }

  if (reasoning && reasoning.trim()) {
    const thinkingBoxClass = 'text-slate-400 dark:text-slate-500 text-xs opacity-90 border-l-4 border-slate-300 dark:border-slate-600 pl-3 py-2 mb-4 bg-slate-50 dark:bg-slate-900/50 max-h-[300px] overflow-y-auto custom-scrollbar rounded-r-lg';
    const thinkProcess = reasoning
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\n/g, '<br/>');
    accumulatedContent = '### 🧠 AI 深度多轮思考过程\n<div class="' + thinkingBoxClass + '">' + thinkProcess + '</div>\n\n' + accumulatedContent;
  }

  debugLog(
    '%c[完成] 工具轮次: ' + roundNum + ' | 思考: ' + (reasoning || '').length + ' chars | 输出: ' + accumulatedContent.length + ' chars | 待确认: ' + pendingActions.length,
    'color: #10b981; font-weight: bold;'
  );

  if (pendingActions.length > 0) {
    return {
      type: 'ACTION_REQUIRED',
      payload: pendingActions,
      text: accumulatedContent,
      answerContract,
      evidenceIssues: pipelineResult.evidenceIssues,
      terminationReason: pipelineResult.terminationReason,
    };
  }
  if (answerContract?.claims?.length > 0 || answerContract?.proposedActions?.length > 0) {
    return {
      type: 'ANSWER',
      text: accumulatedContent,
      answerContract,
      evidenceIssues: pipelineResult.evidenceIssues,
      terminationReason: pipelineResult.terminationReason,
    };
  }
  return accumulatedContent;
};
