// Orchestrator - unified AI entry point
// Supports: chat mode (full pipeline) and analysis mode (single-shot)
import { resolveProvider } from './providers';
import {
  createDisabledQuantitativeSnapshot,
  createMissingQuantitativeSnapshot,
  fetchQuantitativeSnapshot,
  persistQuantitativeSnapshot,
} from './market-snapshot';
import { getDataCache } from './precompute';
import { getAdapter } from './adapters/index';
import { isSubstantiveMarketRequest, resolveContextMode } from './context-router';
import { MARKET_DECISION_ALLOWED_TOOL_NAMES, MARKET_DECISION_ANALYSIS } from './market-decision-mode';
import { ContextManager } from './context-manager';
import { downsampleHistory } from './context/history';
import { ToolRegistry } from './tools/registry';
import { runChatPipeline } from './pipelines/chat-pipeline';
import { runAnalysisPipeline } from './pipelines/analysis-pipeline';
import { normalizeAIError } from './adapters/base';
import {
  buildLatestStateWrapper,
  buildMarketDecisionSystemPrompt,
  buildProviderSystemPrompt,
  fullDateTimeStr,
} from './prompts/index';
import { assertAiAnalysisEnabled } from '../../config/featureFlags';
import { createStructuredEvidence } from './evidence/tool-result';
import { fetchTextWithProxyFallback } from './proxy';
import { parseStrictMarketNumber } from './market-data';

const OVERNIGHT_SOURCE_URL = 'https://qt.gtimg.cn/q=us.IXIC,us.INX,us.DJI';
export const CBOE_VIX_HISTORY_URL = 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv';

const DEFAULT_RADAR_TIMEOUTS = Object.freeze({
  quantitativeMs: 45_000,
  persistenceMs: 5_000,
  overnightMs: 15_000,
});

const CBOE_VIX_HEADERS = ['DATE', 'OPEN', 'HIGH', 'LOW', 'CLOSE'];

const parseCsvLine = line => {
  const cells = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      cells.push(value.trim());
      value = '';
    } else {
      value += character;
    }
  }
  if (quoted) return null;
  cells.push(value.trim());
  return cells;
};

const parseCboeDate = value => {
  const date = String(value ?? '').trim();
  let year;
  let month;
  let day;
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    [year, month, day] = date.split('-').map(Number);
  } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(date)) {
    [month, day, year] = date.split('/').map(Number);
  } else {
    return null;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(parsed.getTime())
    || parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) return null;
  return parsed.toISOString().slice(0, 10);
};

const buildMissingVixDailyCloseEvidence = (fetchedAt, sourceUrl, reason) => ({
  lines: [],
  evidence: [createStructuredEvidence({
    status: 'MISSING', source: 'Cboe VIX daily close history', sourceKind: 'EXTERNAL', sourceUrl,
    provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: null, rawOrDerived: 'RAW', reason,
    data: {
      metric: 'VIX_DAILY_CLOSE', symbol: 'VIX', observationDate: null, asOfDate: null,
      close: null, licenseReview: 'PENDING',
    },
    evidenceType: 'NUMERIC', unit: 'VIX_INDEX_POINTS', grain: 'vix_daily_close',
    qualityFlags: [reason, 'LICENSE_REVIEW_PENDING'],
  })],
});

const chooseVixParseReason = qualityFlags => {
  const reasonByFlag = [
    ['FUTURE_DATE_REJECTED', 'CBOE_VIX_FUTURE_DATE_REJECTED'],
    ['NUMERIC_INVALID', 'CBOE_VIX_NUMERIC_INVALID'],
    ['NEGATIVE_VALUE', 'CBOE_VIX_NEGATIVE_VALUE'],
    ['OHLC_INVALID', 'CBOE_VIX_OHLC_INVALID'],
    ['DATE_INVALID', 'CBOE_VIX_DATE_INVALID'],
    ['ROW_INVALID', 'CBOE_VIX_ROW_INVALID'],
  ];
  return reasonByFlag.find(([flag]) => qualityFlags.has(flag))?.[1] || 'CBOE_VIX_NO_VALID_RECORD';
};

export const buildVixDailyCloseEvidence = (
  text,
  fetchedAt,
  sourceUrl = CBOE_VIX_HISTORY_URL,
  now = new Date(),
) => {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length === 0) return buildMissingVixDailyCloseEvidence(fetchedAt, sourceUrl, 'CBOE_VIX_EMPTY_SOURCE');

  const header = parseCsvLine(lines[0])?.map((cell, index) => (
    index === 0 ? cell.replace(/^\uFEFF/, '').toUpperCase() : cell.toUpperCase()
  ));
  if (!header || header.length !== CBOE_VIX_HEADERS.length || header.some((cell, index) => cell !== CBOE_VIX_HEADERS[index])) {
    return buildMissingVixDailyCloseEvidence(fetchedAt, sourceUrl, 'CBOE_VIX_HEADER_INVALID');
  }

  const referenceDate = new Date(now);
  const today = Number.isNaN(referenceDate.getTime()) ? null : referenceDate.toISOString().slice(0, 10);
  if (!today) return buildMissingVixDailyCloseEvidence(fetchedAt, sourceUrl, 'CBOE_VIX_REFERENCE_DATE_INVALID');

  const records = [];
  const seenDates = new Set();
  const qualityFlags = new Set();
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    if (!cells || cells.length !== CBOE_VIX_HEADERS.length) {
      qualityFlags.add('ROW_INVALID');
      continue;
    }
    const date = parseCboeDate(cells[0]);
    if (!date) {
      qualityFlags.add('DATE_INVALID');
      continue;
    }
    if (seenDates.has(date)) return buildMissingVixDailyCloseEvidence(fetchedAt, sourceUrl, 'CBOE_VIX_DUPLICATE_DATE');
    seenDates.add(date);
    const [open, high, low, close] = cells.slice(1).map(parseStrictMarketNumber);
    if ([open, high, low, close].some(value => value == null)) {
      qualityFlags.add('NUMERIC_INVALID');
      continue;
    }
    if ([open, high, low, close].some(value => value < 0)) {
      qualityFlags.add('NEGATIVE_VALUE');
      continue;
    }
    if (high < low || open < low || open > high || close < low || close > high) {
      qualityFlags.add('OHLC_INVALID');
      continue;
    }
    if (date > today) {
      qualityFlags.add('FUTURE_DATE_REJECTED');
      continue;
    }
    records.push({ date, open, high, low, close });
  }

  if (records.length === 0) {
    return buildMissingVixDailyCloseEvidence(fetchedAt, sourceUrl, chooseVixParseReason(qualityFlags));
  }

  records.sort((left, right) => left.date.localeCompare(right.date));
  const latest = records.at(-1);
  const parseReason = chooseVixParseReason(qualityFlags);
  const reason = qualityFlags.size > 0 ? parseReason : 'MISSING_OBSERVATION_TIME';
  const status = 'DEGRADED';
  const evidenceQualityFlags = [
    'VIX_DAILY_CLOSE', 'MISSING_OBSERVATION_TIME', 'LICENSE_REVIEW_PENDING', ...qualityFlags,
  ];
  const evidence = createStructuredEvidence({
    status, source: 'Cboe VIX daily close history', sourceKind: 'EXTERNAL', sourceUrl,
    provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: null, rawOrDerived: 'RAW', reason,
    data: {
      metric: 'VIX_DAILY_CLOSE', symbol: 'VIX', observationDate: latest.date, asOfDate: latest.date,
      open: latest.open, high: latest.high, low: latest.low, close: latest.close,
      licenseReview: 'PENDING',
    },
    evidenceType: 'NUMERIC', unit: 'VIX_INDEX_POINTS', grain: 'vix_daily_close',
    qualityFlags: evidenceQualityFlags,
  });
  return {
    lines: [`Cboe VIX_DAILY_CLOSE: close=${latest.close} (observationDate=${latest.date}; asOfDate=${latest.date}; status=${status}; observedAt=MISSING; source=${sourceUrl}; fetchedAt=${fetchedAt}; qualityFlags=${evidenceQualityFlags.join(',')}; licenseReview=PENDING; 非实时日收盘背景；不触发交易许可)`],
    evidence: [evidence],
  };
};

export const buildOvernightMarketEvidence = (text, fetchedAt, sourceUrl) => {
  const lines = [];
  const evidence = [];
  (text || '').split(';').filter(line => line.includes('v_')).forEach(line => {
    const fields = line.substring(line.indexOf('="') + 2).split('~');
    if (fields.length < 5) return;
    const name = fields[1];
    const code = fields[2] || null;
    const price = parseStrictMarketNumber(fields[3]);
    const changePct = parseStrictMarketNumber(fields[32]);
    if (!name || price == null) return;
    const safeChangePct = changePct;
    lines.push(`${name}: ${price.toFixed(2)} (${safeChangePct == null ? 'MISSING' : `${safeChangePct > 0 ? '+' : ''}${safeChangePct.toFixed(2)}%`})`);
    const sourceTimestampRaw = fields[30] || null;
    evidence.push(createStructuredEvidence({
      status: 'DEGRADED', source: 'Tencent US index quote',
      sourceKind: 'EXTERNAL', sourceUrl, provenance: 'EXTERNAL_API_RESPONSE',
      fetchedAt, observedAt: null, rawOrDerived: 'RAW',
      reason: 'MISSING_VERIFIED_TIMESTAMP_SEMANTICS',
      data: {
        code, name, price, changePct: safeChangePct, currency: 'USD',
        instrumentTimeZone: 'America/New_York', tradingCalendar: 'US_EQUITY',
        sourceTimestampRaw, sourceTimestampSemantics: 'UNVERIFIED',
      },
      evidenceType: 'NUMERIC',
      unit: 'USD_INDEX_POINT_AND_PERCENT', grain: 'us_index_quote',
      qualityFlags: ['MISSING_VERIFIED_TIMESTAMP_SEMANTICS'],
    }));
  });
  if (lines.length === 0) {
    return { lines, evidence: [buildMissingOvernightEvidence(fetchedAt, sourceUrl, 'MISSING_SOURCE_PAYLOAD')] };
  }
  return { lines, evidence };
};

// Only market-prefixed evidence can establish radar readiness; activity and main-flow
// context remain separate qualitative inputs and must not upgrade the market gate.
export const isMarketReadinessEvidence = (item) => (
  String(item?.data?.dataset || '').startsWith('market')
);

export const buildMissingOvernightEvidence = (fetchedAt, sourceUrl, reason = 'SOURCE_FETCH_ERROR') => (
  createStructuredEvidence({
    status: 'MISSING', source: 'Tencent US index quote', sourceKind: 'EXTERNAL', sourceUrl,
    provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, rawOrDerived: 'RAW', reason,
    data: { instruments: ['IXIC', 'INX', 'DJI'] }, evidenceType: 'NUMERIC',
    unit: 'USD_INDEX_POINT_AND_PERCENT', grain: 'us_index_quote', qualityFlags: [reason],
  })
);

export const fetchOvernightMarketEvidence = async (settings, signal, fetchImpl = fetch, now = new Date()) => {
  const fetchedAt = new Date().toISOString();
  const fetchTencentEvidence = async () => {
    try {
      const response = await fetchTextWithProxyFallback(settings, OVERNIGHT_SOURCE_URL, {
        signal, encoding: 'gbk', fetchImpl,
      });
      return buildOvernightMarketEvidence(response.text, fetchedAt, OVERNIGHT_SOURCE_URL);
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      console.warn('[外盘] 获取失败:', error.message);
      return {
        lines: [],
        evidence: [buildMissingOvernightEvidence(fetchedAt, OVERNIGHT_SOURCE_URL)],
      };
    }
  };
  const fetchVixEvidence = async () => {
    try {
      const response = await fetchTextWithProxyFallback(settings, CBOE_VIX_HISTORY_URL, {
        signal, fetchImpl,
      });
      const parsed = buildVixDailyCloseEvidence(response.text, fetchedAt, CBOE_VIX_HISTORY_URL, now);
      return {
        lines: parsed.lines.map(line => `${line}; fetchSource=${response.source}`),
        evidence: parsed.evidence.map(item => ({
          ...item,
          data: { ...item.data, fetchSource: response.source },
        })),
      };
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      console.warn('[Cboe VIX] 获取失败:', error.message);
      return buildMissingVixDailyCloseEvidence(fetchedAt, CBOE_VIX_HISTORY_URL, 'CBOE_VIX_SOURCE_FETCH_ERROR');
    }
  };

  const [tencent, vix] = await Promise.all([
    fetchTencentEvidence(), fetchVixEvidence(),
  ]);
  return {
    lines: [...tencent.lines, ...vix.lines],
    evidence: [...tencent.evidence, ...vix.evidence],
  };
};

const createRadarTimeoutError = (stage, timeoutMs) => {
  const error = new Error(`雷达${stage}阶段超时（${timeoutMs}ms）`);
  error.name = 'RadarStageTimeoutError';
  error.code = 'RADAR_STAGE_TIMEOUT';
  error.stage = stage;
  error.timeoutMs = timeoutMs;
  return error;
};

const createAbortError = reason => {
  if (reason?.name === 'AbortError') return reason;
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  if (reason !== undefined) error.cause = reason;
  return error;
};

const throwIfCallerAborted = signal => {
  if (signal?.aborted) throw createAbortError(signal.reason);
};

const isCallerCancellation = (error, signal) => (
  signal?.aborted
  || error?.code === 'AI_REQUEST_CANCELLED'
  || (error?.name === 'AbortError' && error?.code !== 'RADAR_STAGE_TIMEOUT')
);

export const runBoundedRadarStage = async (stage, operation, { signal, timeoutMs } = {}) => {
  throwIfCallerAborted(signal);
  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : DEFAULT_RADAR_TIMEOUTS.quantitativeMs;
  const stageController = new AbortController();
  let callerAbortHandler;
  let timer;
  let timedOut = false;
  const timeoutError = createRadarTimeoutError(stage, effectiveTimeoutMs);

  if (signal) {
    callerAbortHandler = () => stageController.abort(signal.reason);
    signal.addEventListener('abort', callerAbortHandler, { once: true });
    if (signal.aborted) callerAbortHandler();
  }

  const operationPromise = Promise.resolve().then(() => operation(stageController.signal));
  let stageAbortHandler;
  const stageAbortPromise = new Promise((_, reject) => {
    stageAbortHandler = () => reject(timedOut
      ? timeoutError
      : createAbortError(signal?.reason || stageController.signal.reason));
    stageController.signal.addEventListener('abort', stageAbortHandler, { once: true });
  });
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      stageController.abort(timeoutError);
      reject(timeoutError);
    }, effectiveTimeoutMs);
  });

  try {
    return await Promise.race([operationPromise, timeoutPromise, stageAbortPromise]);
  } catch (error) {
    if (signal?.aborted || error?.code === 'AI_REQUEST_CANCELLED') {
      throw createAbortError(signal?.reason || error);
    }
    if (timedOut) throw timeoutError;
    if (error?.name === 'AbortError') throw createAbortError(error);
    throw error;
  } finally {
    clearTimeout(timer);
    if (callerAbortHandler) signal.removeEventListener('abort', callerAbortHandler);
    stageController.signal.removeEventListener('abort', stageAbortHandler);
  }
};

const runNonCriticalRadarStage = async ({ stage, stageKey, operation, signal, timeoutMs, onStatus }) => {
  try {
    return { value: await runBoundedRadarStage(stage, operation, { signal, timeoutMs }) };
  } catch (error) {
    if (isCallerCancellation(error, signal)) throw createAbortError(signal?.reason || error);
    const normalizedStageKey = stageKey || stage.toUpperCase().replace(/\s+/g, '_');
    const reason = error?.code === 'RADAR_STAGE_TIMEOUT'
      ? `RADAR_${normalizedStageKey}_TIMEOUT`
      : `RADAR_${normalizedStageKey}_ERROR`;
    onStatus?.({ type: 'thinking', label: `大盘雷达：${stage}阶段降级（${reason}），继续进入 AI 分析...` });
    console.warn(`[大盘雷达] ${stage}阶段降级: ${reason}`);
    return { value: null, reason };
  }
};

export async function orchestratorChat(input) {
  const {
    settings,
    portfolioStats,
    chatHistory,
    newMessage,
    marketData,
    todos,
    memos,
    onStatus,
    firestoreContext,
    useWebSearch = true,
    radarTimeouts = {},
  } = input;
  const runtimeDeps = import.meta.env.MODE === 'test' ? input.testRuntimeDeps || {} : {};

  // === Analysis Mode (single-shot, no tool loops) ===
  if (input.analysisMode) {
    assertAiAnalysisEnabled();
    const providerId = settings?.aiProvider || 'gemini';
    let provider;
    try {
      provider = resolveProvider(settings);
    } catch (error) {
      throw normalizeAIError(error, {
        provider: providerId.startsWith('custom_') ? 'openai' : providerId,
        stage: 'config',
        code: 'AI_CONFIGURATION_ERROR',
      });
    }
    const analysisPrompt = input.analysisPrompt || newMessage;
    const analysisSystem = buildProviderSystemPrompt(provider.provider, input.analysisSystem);
    const adapter = getAdapter(provider.provider);
    return runAnalysisPipeline(adapter, {
      provider,
      settings,
      systemPrompt: analysisSystem,
      stateWrapper: analysisPrompt,
      history: [],
      toolRegistry: null,
      // single-shot 分析只消费前置固定快照，联网能力仅属于普通聊天管道。
      useWebSearch: false,
      portfolioStats: portfolioStats || {},
      firestoreContext,
      fullDateTimeStr: fullDateTimeStr(),
      signal: input.signal,
    });
  }

  // === Normal Chat Mode ===
  const provider = resolveProvider(settings);
  const toolRegistry = new ToolRegistry(settings, {
    provider: provider.provider,
    targetModel: provider.targetModel,
    useWebSearch,
  });
  const requestMode = resolveContextMode(newMessage);
  const isMarketDecision = requestMode === MARKET_DECISION_ANALYSIS;
  const requiresMarketReviewSnapshot = requestMode === 'FULL_REVIEW'
    && isSubstantiveMarketRequest(newMessage);
  const capabilityNotice = isMarketDecision
    ? toolRegistry.getPromptCapabilityNotice(MARKET_DECISION_ALLOWED_TOOL_NAMES)
    : toolRegistry.getPromptCapabilityNotice();
  const marketDecisionPrompt = isMarketDecision ? `\n\n${buildMarketDecisionSystemPrompt()}` : '';
  const systemPrompt = `${buildProviderSystemPrompt(provider.provider)}\n\n${capabilityNotice}${marketDecisionPrompt}`;
  const cache = getDataCache(portfolioStats, settings);
  const radarEnabled = marketData === 'FETCH_NOW';
  let marketStr = '';
  let radarOverride = '';

  if (radarEnabled) {
    const effectiveRadarTimeouts = { ...DEFAULT_RADAR_TIMEOUTS, ...radarTimeouts };
    onStatus?.({ type: 'thinking', label: '大盘雷达：正在获取量化快照...' });
    const quantitativeStage = await runNonCriticalRadarStage({
      stage: '量化快照',
      stageKey: 'QUANTITATIVE_SNAPSHOT',
      timeoutMs: effectiveRadarTimeouts.quantitativeMs,
      signal: input.signal,
      onStatus,
      operation: stageSignal => (runtimeDeps.fetchQuantitativeSnapshot || fetchQuantitativeSnapshot)(settings, {
        depth: 'full',
        marketEnabled: true,
        firestoreContext,
        signal: stageSignal,
      }),
    });
    const quantitativeSnapshot = quantitativeStage.value
      || createMissingQuantitativeSnapshot(quantitativeStage.reason || 'RADAR_QUANTITATIVE_SNAPSHOT_MISSING');
    if (quantitativeStage.reason) {
      onStatus?.({ type: 'thinking', label: '大盘雷达：量化快照降级，继续准备可用上下文...' });
    } else {
      onStatus?.({ type: 'thinking', label: '大盘雷达：量化快照完成，正在处理后续证据...' });
    }
    const datasetMarketStatus = String(quantitativeSnapshot?.datasets?.market?.status || 'MISSING').toUpperCase();
    const hasStructuredEvidence = Array.isArray(quantitativeSnapshot?.evidence);
    const marketEvidenceStatuses = hasStructuredEvidence
      ? quantitativeSnapshot.evidence
        .filter(isMarketReadinessEvidence)
        .map(item => String(item?.status || 'MISSING').toUpperCase())
      : [];
    const evidenceMarketStatus = marketEvidenceStatuses.length === 0
      ? 'MISSING'
      : (marketEvidenceStatuses.some(status => status === 'ERROR')
        ? 'ERROR'
        : (marketEvidenceStatuses.every(status => status === 'READY') ? 'READY' : 'DEGRADED'));
    const prefetchMarketStatus = datasetMarketStatus === 'READY'
      ? evidenceMarketStatus
      : datasetMarketStatus;
    marketStr = quantitativeSnapshot.text || quantitativeSnapshot.marketText || '';
    if (isMarketDecision) {
      marketStr += '\nmarket_quant_snapshot_persistence: DISABLED | DECISION_ANALYSIS_NON_PERSISTENT';
    } else {
      onStatus?.({ type: 'thinking', label: '大盘雷达：正在保存量化快照历史...' });
      const persistenceStage = await runNonCriticalRadarStage({
        stage: '量化快照持久化',
        stageKey: 'QUANTITATIVE_PERSISTENCE',
        timeoutMs: effectiveRadarTimeouts.persistenceMs,
        signal: input.signal,
        onStatus,
        operation: stageSignal => (runtimeDeps.persistQuantitativeSnapshot || persistQuantitativeSnapshot)(quantitativeSnapshot, firestoreContext, stageSignal),
      });
      if (persistenceStage.reason) {
        marketStr += `\nmarket_quant_snapshot_persistence: MISSING | DATA_GAP=${persistenceStage.reason}`;
      }
    }
    onStatus?.({ type: 'thinking', label: '大盘雷达：正在获取隔夜外盘证据...' });
    const overnightStage = await runNonCriticalRadarStage({
      stage: '隔夜证据',
      stageKey: 'OVERNIGHT_EVIDENCE',
      timeoutMs: effectiveRadarTimeouts.overnightMs,
      signal: input.signal,
      onStatus,
      operation: stageSignal => (runtimeDeps.fetchOvernightMarketEvidence || fetchOvernightMarketEvidence)(settings, stageSignal),
    });
    const overnight = overnightStage.value || {
      lines: [],
      evidence: [buildMissingOvernightEvidence(
        new Date().toISOString(),
        OVERNIGHT_SOURCE_URL,
        overnightStage.reason || 'RADAR_OVERNIGHT_EVIDENCE_MISSING',
      )],
    };
    const overnightStr = overnight.lines.length > 0
      ? '\n【隔夜外盘参考】\n' + overnight.lines.join('\n')
        + `\n【STRUCTURED_EVIDENCE_ENVELOPES】${JSON.stringify(overnight.evidence)}\n`
      : `\n【隔夜外盘参考：MISSING】\n【STRUCTURED_EVIDENCE_ENVELOPES】${JSON.stringify(overnight.evidence)}\n`;
    radarOverride = prefetchMarketStatus === 'READY'
      ? 'RADAR_PREFETCH_STATUS=READY；RADAR_EVIDENCE_STATUS=READY；RADAR_READY_INJECTION=READY；雷达已开启：本轮已注入按数据域标注 READY/DEGRADED/MISSING 的市场快照；仅可使用结构化证据中 READY 且时效有效的数据进行市场复核。\n\n'
      : `RADAR_PREFETCH_STATUS=${prefetchMarketStatus}；RADAR_EVIDENCE_STATUS=${evidenceMarketStatus}；雷达预取已执行，但本轮没有可用于确定性市场结论的 READY 行情证据；仅可在结构化证据明确 READY 且时效有效时引用。\n\n`;
    marketStr = marketStr + overnightStr;
    onStatus?.({ type: 'thinking', label: '大盘雷达：准备完成，正在进入 AI 分析...' });
  } else {
    const disabledSnapshot = createDisabledQuantitativeSnapshot();
    radarOverride = 'RADAR_PREFETCH_STATUS=DISABLED；RADAR_EVIDENCE_STATUS=MISSING；雷达预取已关闭，本轮没有可用于确定性市场结论的 READY 行情证据；若用户询问市场，必须主动调用工具并仅引用 READY 证据。\n\n';
    marketStr = [marketData, disabledSnapshot.text].filter(Boolean).join('\n');
  }

  const ctxManager = new ContextManager({
    memos, todos, portfolioStats, settings, marketStr,
    cache, radarEnabled,
  });
  const { marketStr: mktOut, memosText, todosContext, activeFundsDetail, alertsText } = ctxManager.build();

  const stateWrapper = buildLatestStateWrapper(
    radarOverride + mktOut, memosText, portfolioStats, settings,
    activeFundsDetail, todosContext, alertsText, newMessage
  );

  const history = downsampleHistory(chatHistory, settings);

  const ctx = {
    provider, settings, systemPrompt, history, stateWrapper,
    toolRegistry,
    portfolioStats, firestoreContext, useWebSearch,
    fullDateTimeStr: fullDateTimeStr(),
    signal: input.signal,
    requestMode,
    requiresMarketReviewSnapshot,
  };

  const adapter = getAdapter(provider.provider);
  const result = await runChatPipeline(adapter, ctx, onStatus);
  return result;
}
