// 行情数据抓取模块：腾讯分时图、多周期 K 线数据、东方财富市场情绪指标聚合拉取
import { fetchJsonWithProxyFallback, fetchTextWithProxyFallback } from './proxy';
import { debugLog } from '../debugLog';
import { RESULT_PROVENANCE, formatResultProvenance } from './result-provenance';

const DEFAULT_MARKET_ASSETS = Object.freeze([
  { code: 'sh000001', name: '上证指数' },
  { code: 'sz399001', name: '深证成指' },
  { code: 'sz399006', name: '创业板指' },
  { code: 'sh511260', name: '10年期国债ETF' },
  { code: 'sh511090', name: '30年期国债ETF' },
]);

const EASTMONEY_LIMIT_EVENT_URL = 'https://push2ex.eastmoney.com/getStockCountChanges?type=4,8,16,32,64,128,8193,8194,8201,8202,8203,8204,8207,8208,8209,8210,8211,8212,8213,8214,8215,8216&ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wzchanges';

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

const combineAbortSignals = (callerSignal, timeoutSignal) => {
  if (!timeoutSignal || callerSignal === timeoutSignal) return callerSignal || timeoutSignal;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  const controller = new AbortController();
  const abort = source => {
    if (!controller.signal.aborted) controller.abort(source.reason);
  };
  if (callerSignal.aborted) abort(callerSignal);
  else callerSignal.addEventListener('abort', () => abort(callerSignal), { once: true });
  if (timeoutSignal.aborted) abort(timeoutSignal);
  else timeoutSignal.addEventListener('abort', () => abort(timeoutSignal), { once: true });
  return controller.signal;
};

export const parseStrictMarketNumber = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value ?? '').trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};

export const parseEastmoneyEpochSeconds = value => {
  const text = String(value ?? '').trim();
  if (!/^\d{10}$/.test(text)) return null;
  const seconds = Number(text);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
  const observedAt = new Date(seconds * 1000);
  return Number.isNaN(observedAt.getTime()) ? null : observedAt.toISOString();
};

const createRequestSignal = (signal, timeoutMs = 10000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort(signal.reason);
  if (signal) {
    if (signal.aborted) abortFromCaller();
    else signal.addEventListener('abort', abortFromCaller, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abortFromCaller);
    },
  };
};

export const buildMarketQuoteQuery = (assets = DEFAULT_MARKET_ASSETS) => {
  const selectedAssets = Array.isArray(assets) && assets.length > 0 ? assets : DEFAULT_MARKET_ASSETS;
  return selectedAssets
    .map(asset => typeof asset === 'string' ? asset : asset?.code)
    .filter(Boolean)
    .join(',');
};

const getMarketAssetCode = (asset = {}) => String(typeof asset === 'string' ? asset : asset.code || '')
  .replace(/^(sh|sz|bj)/i, '')
  .toLowerCase();

const isEtfMarketCode = code => {
  const normalized = String(code || '').toLowerCase();
  const prefix = normalized.slice(0, 2);
  const numericCode = normalized.slice(2);
  return ['sh', 'sz'].includes(prefix)
    && /^(?:5\d{5}|15\d{4}|16\d{4}|18\d{4}|56\d{4})$/.test(numericCode);
};

export const selectKlineSeries = (payload, code, period) => {
  const node = payload?.data?.[code] || {};
  const raw = node[period];
  const qfq = node[`qfq${period}`];
  const isEtf = isEtfMarketCode(code);
  if (isEtf && Array.isArray(qfq) && qfq.length > 0) {
    return { rows: qfq, adjustment: 'QFQ', isEtf };
  }
  if (Array.isArray(raw) && raw.length > 0) {
    return { rows: raw, adjustment: isEtf ? 'RAW_UNADJUSTED' : 'RAW', isEtf };
  }
  if (Array.isArray(qfq) && qfq.length > 0) {
    return { rows: qfq, adjustment: 'QFQ', isEtf };
  }
  return { rows: [], adjustment: null, isEtf };
};

export const parseTencentQuoteTimestamp = (value) => {
  const raw = String(value || '').trim();
  const compactMatch = raw.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  const formattedMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  const match = compactMatch || formattedMatch;
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const parts = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const [year, month, day, hour, minute, second] = parts;
  const localCalendarCheck = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    localCalendarCheck.getUTCFullYear() !== year
    || localCalendarCheck.getUTCMonth() !== month - 1
    || localCalendarCheck.getUTCDate() !== day
    || localCalendarCheck.getUTCHours() !== hour
    || localCalendarCheck.getUTCMinutes() !== minute
    || localCalendarCheck.getUTCSeconds() !== second
  ) return null;

  const observedAt = new Date(Date.UTC(year, month - 1, day, hour - 8, minute, second)).toISOString();
  return {
    observedAt,
    tradingDate: `${yearText}-${monthText}-${dayText}`,
  };
};

const parseMarketBarObservedAt = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year
    || calendar.getUTCMonth() !== month - 1
    || calendar.getUTCDate() !== day
  ) return null;
  return new Date(Date.UTC(year, month - 1, day, 15 - 8)).toISOString();
};

export const parseLlmLimitEventCounts = (payload) => {
  const rows = payload?.data?.ydlist || payload?.data?.data?.ydlist || [];
  const byType = new Map(rows.map(row => [Number(row?.t), Number(row?.ct)]));
  const toCount = value => Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  const limitUpCount = toCount(byType.get(4));
  const limitDownCount = toCount(byType.get(8));
  if (limitUpCount === null && limitDownCount === null) {
    throw new Error('涨跌停接口未返回封涨停或封跌停家数');
  }
  return { limitUpCount, limitDownCount };
};

const fetchLlmLimitEventCounts = async (settings = {}, signal) => {
  const sourceUrl = `${EASTMONEY_LIMIT_EVENT_URL}&_=${Date.now()}`;
  throwIfAborted(signal);
  // 涨跌停统计属于行情证据，必须使用统一代理轮换；不得因首个 AllOrigins 失败而静默丢失。
  const { data, source } = await fetchJsonWithProxyFallback(settings, sourceUrl, { signal });
  const counts = parseLlmLimitEventCounts(data);
  return { ...counts, source, sourceUrl: EASTMONEY_LIMIT_EVENT_URL };
};

export const fetchTencentQuoteText = async (settings = {}, targetUrl, signal) => {
  throwIfAborted(signal);
  const requestSignal = createRequestSignal(signal);
  try {
    const result = await fetchTextWithProxyFallback(settings, targetUrl, {
      signal: requestSignal.signal,
      encoding: 'gbk',
    });
    return { text: result.text, source: result.source };
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw createAbortError(signal?.reason || error);
    throw error;
  } finally {
    requestSignal.cleanup();
  }
};

// 格式化现金流数据
export const formatCashFlows = (transactions) => {
  if (!transactions || transactions.length === 0) return "无交易记录";
  const sorted = [...transactions].sort((a, b) => new Date(a.date) - new Date(b.date));
  return sorted.map(t => {
    let action = '操作';
    if (t.type === 'buy') action = '买入建仓/加仓';
    if (t.type === 'sell') action = '卖出提现/减仓';
    if (t.type === 'dividend_cash') action = '现金分红';
    if (t.type === 'dividend_reinvest') action = '红利再投';
    if (t.type === 'fee') action = '扣除手续费';
    return `- ${t.date}：${action} ${t.amountRaw} 元`;
  }).join('\n');
};

// 分时路径压缩器：M15 采样 + 自适应波动阈值
export const fetchIntradayTrend = async (code, settings, options = {}) => {
  const requestSignal = createRequestSignal(options.signal);
  try {
    throwIfAborted(options.signal);
    const url = `https://ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`;
    const { data: resData } = await fetchJsonWithProxyFallback(settings, url, { signal: requestSignal.signal });
    throwIfAborted(options.signal);

    const minuteData = resData?.data?.[code]?.data?.data;
    if (!minuteData || !Array.isArray(minuteData) || minuteData.length === 0) return "分时暂无";

    const points = [];
    let invalidPointCount = 0;
    let lastAddedTime = "";

    minuteData.forEach((item, index) => {
      const [timeStr, priceStr] = String(item).trim().split(/\s+/);
      const price = parseStrictMarketNumber(priceStr);
      const hour = Number(timeStr?.substring(0, 2));
      const minute = Number(timeStr?.substring(2, 4));
      if (!/^\d{4}$/.test(timeStr) || price == null || hour > 23 || minute > 59) {
        invalidPointCount += 1;
        return;
      }

      if (minute % 15 === 0) {
        points.push({ time: `${timeStr.substring(0, 2)}:${timeStr.substring(2)}`, price });
        lastAddedTime = timeStr;
      }
      if (index === minuteData.length - 1 && timeStr !== lastAddedTime) {
        points.push({ time: `${timeStr.substring(0, 2)}:${timeStr.substring(2)}(最新)`, price });
      }
    });

    let trendString = "";
    for (let i = 0; i < points.length; i++) {
      const current = points[i];
      if (i === 0) {
        trendString += `${current.time}[${current.price}]`;
      } else {
        const prev = points[i - 1];
        const diff = current.price - prev.price;
        const threshold = current.price > 1000 ? 0.5 : 0.02;
        let icon = '→';
        if (diff > threshold) icon = '↗';
        else if (diff < -threshold) icon = '↘';
        else icon = '→';
        trendString += ` ${icon} ${current.time}[${current.price}]`;
      }
    }

    const result = {
      text: trendString,
      data: {
        code,
        granularity: 'minute',
        sample: 'M15',
        points,
        invalidPointCount,
        observedAt: options.observedAt || null,
        sourceUrl: url,
      },
      reason: invalidPointCount > 0 ? 'INVALID_INTRADAY_FIELDS' : null,
    };
    return options.includeStructured ? result : result.text;
  } catch (e) {
    console.warn(`[分时探针] 获取 ${code} 分时失败:`, e);
    if (options.signal?.aborted) throw createAbortError(options.signal.reason);
    return options.includeStructured
      ? { text: '分时数据抓取失败', data: null, reason: e.message }
      : "分时数据抓取失败";
  } finally {
    requestSignal.cleanup();
  }
};

// 多周期 K 线轨迹提取器：收盘价序列+极值区间+预计算均线，注入 AI 上下文
// 均线配置: { period: 均线周期, label: 标签 }，如 [{period:20, label:'20MA'}, {period:60, label:'60MA'}]
export const fetchMultiPeriodKLines = async (code, period = 'day', count = 20, settings, maConfig = null, options = {}) => {
  const requestSignal = createRequestSignal(options.signal);
  try {
    throwIfAborted(options.signal);
    const url = `https://ifzq.gtimg.cn/appstock/app/kline/kline?param=${code},${period},,,${count},`;
    const { data: resData } = await fetchJsonWithProxyFallback(settings, url, { signal: requestSignal.signal });
    throwIfAborted(options.signal);

    const { rows: dayData, adjustment } = selectKlineSeries(resData, code, period);

    if (!dayData || !Array.isArray(dayData) || dayData.length === 0) {
      console.warn(`[多周期探针] ${code} 的 ${period} K线数据为空`);
      return "";
    }

    let maxVal = -Infinity;
    let minVal = Infinity;
    const keyPoints = [];
    const closePrices = [];
    const rows = [];
    let invalidRowCount = 0;

    dayData.forEach(day => {
      const open = parseStrictMarketNumber(day[1]);
      const close = parseStrictMarketNumber(day[2]);
      const high = parseStrictMarketNumber(day[3]);
      const low = parseStrictMarketNumber(day[4]);
      const volume = parseStrictMarketNumber(day[5]);
      if ([open, close, high, low, volume].some(value => value == null)) {
        invalidRowCount += 1;
      } else {
        if (high > maxVal) maxVal = high;
        if (low < minVal) minVal = low;
      }

      const observedAt = parseMarketBarObservedAt(day?.[0]);
      if (!observedAt) {
        invalidRowCount += 1;
        return;
      }
      if ([open, close, high, low, volume].some(value => value == null)) return;
      const dateStr = day[0].substring(5);
      const closePrice = close;
      keyPoints.push({ date: dateStr, price: closePrice });
      closePrices.push(closePrice);
      rows.push({ date: day[0], open, close, high, low, volume });
    });

    if (rows.length === 0) {
      const data = {
        code,
        period,
        count,
        rows,
        adjustment,
        isEtf: isEtfMarketCode(code),
        observedAt: null,
        sourceUrl: url,
        invalidRowCount,
      };
      return options.includeStructured
        ? { text: '', data, reason: invalidRowCount > 0 ? 'INVALID_KLINE_FIELDS' : 'MISSING_KLINE_ROWS' }
        : '';
    }

    // 预计算均线
    let maString = "";
    if (maConfig && Array.isArray(maConfig) && closePrices.length > 0) {
      const maParts = [];
      for (const cfg of maConfig) {
        const n = cfg.period;
        if (closePrices.length >= n) {
          const slice = closePrices.slice(-n);
          const sum = slice.reduce((a, b) => a + b, 0);
          const ma = sum / n;
          const lastClose = closePrices[closePrices.length - 1];
          const deviation = lastClose > 0 ? ((lastClose - ma) / ma * 100).toFixed(2) : '?';
          const bias = parseFloat(deviation) > 0 ? `↑+${deviation}%` : parseFloat(deviation) < 0 ? `↓${deviation}%` : '→0%';
          maParts.push(`${cfg.label}: ${ma.toFixed(2)} (现价偏离 ${bias})`);
        } else {
          maParts.push(`${cfg.label}: 数据不足(需${n}根,仅${closePrices.length}根)`);
        }
      }
      if (maParts.length > 0) maString = ` | ${maParts.join(' | ')}`;
    }

    let trendString = "";
    for (let i = 0; i < keyPoints.length; i++) {
      const current = keyPoints[i];
      if (i === 0) {
        trendString += `${current.date}[${current.price}]`;
      } else {
        const prev = keyPoints[i - 1];
        const diff = current.price - prev.price;
        const threshold = current.price > 1000 ? (period === 'day' ? 5 : 20) : 0.1;
        let icon = '→';
        if (diff > threshold) icon = '↗';
        else if (diff < -threshold) icon = '↘';
        else icon = '→';
        trendString += ` ${icon} ${current.date}[${current.price}]`;
      }
    }

    const labelMap = { 'day': '日K线(季波动)', 'week': '周K线(中线中枢)', 'month': '月K线(牛熊大周期)' };
    const adjustmentLabel = adjustment === 'QFQ' ? 'QFQ前复权' : (adjustment === 'RAW_UNADJUSTED' ? 'RAW未复权(ETF证据降级)' : 'RAW原始');
    const text = `\n   📅 ${labelMap[period]} [调整口径=${adjustmentLabel}]: 区间[${minVal.toFixed(2)} ~ ${maxVal.toFixed(2)}]${maString} | 完整走势: ${trendString}`;
    const result = {
      text,
      data: {
        code,
        period,
        count,
        rows,
        adjustment,
        isEtf: isEtfMarketCode(code),
        observedAt: rows.length > 0 ? parseMarketBarObservedAt(rows.at(-1).date) : null,
        sourceUrl: url,
        invalidRowCount,
      },
      reason: invalidRowCount > 0 ? 'INVALID_KLINE_FIELDS' : null,
    };
    return options.includeStructured ? result : result.text;
  } catch (e) {
    console.warn(`[多周期探针] 获取 ${code} 的 ${period} K线失败:`, e);
    if (options.signal?.aborted) throw createAbortError(options.signal.reason);
    return options.includeStructured
      ? { text: '', data: null, reason: e.message }
      : "";
  } finally {
    requestSignal.cleanup();
  }
};

// 全息盘口探针：腾讯量价 + 多周期共振 + 东财情绪
// depth='full' → 完整探针(含分时/多周期K线), depth='summary' → 仅核心行情摘要(零额外fetch)
export const fetchAdvancedMarketSnapshot = async (settings, depth = 'full', options = {}) => {
  const signal = combineAbortSignals(options.signal, options.timeoutSignal);
  throwIfAborted(signal);
  const fetchStartedAt = new Date().toISOString();
  const marketAssets = DEFAULT_MARKET_ASSETS;
  const marketQuery = buildMarketQuoteQuery(marketAssets);
  const marketAssetByCode = new Map(marketAssets.map(asset => [getMarketAssetCode(asset), asset]));
  let breadthAvailable = false;
  let breadthInvalid = false;
  let breadthTimeMissing = false;
  let breadthTimeMismatch = false;
  let breadthObservedAt = null;
  let breadthTimeReady = false;
  let marketStatus = 'MISSING';
  let marketReason = '行情报价未获取';
  let structuredAssets = [];
  let marketDataStr = "核心宽基走势: 未知";
  let totalTurnoverYi = 0;
  let upCount = 0;
  let downCount = 0;
  let limitUpCount = null;
  let limitDownCount = null;
  let limitCountsStatus = 'MISSING';
  let limitCountsReason = '涨跌停接口尚未获取';
  let limitCountsSourceUrl = EASTMONEY_LIMIT_EVENT_URL;
  let quoteTransport = 'MISSING';
  let quoteObservedAt = null;
  let quoteTradingDate = null;
  const structuredIntraday = [];
  const structuredKlines = { day: [], week: [], month: [] };
  const missingAssetCodes = [];

  // =========================================================================
  // 动作 1：获取全市场涨跌家数 (东财) — 二级简洁策略
  // 策略 1 (优先)：JSONP 原生绕过 → 浏览器直连东财，零代理依赖，延迟最低
  // 策略 2 (降级)：旧版可靠路径 → 自定义代理 或 allorigins.win/get（重构前已验证稳定）
  // =========================================================================
  {
    const emUrl = 'https://push2.eastmoney.com/api/qt/ulist.np/get?secids=1.000001,0.399001&fields=f104,f105,f106,f124';
    let actualEmData = null;
    throwIfAborted(signal);

    // 策略 1：JSONP 脚本注入（优先：直连最快，完全不受代理故障影响）
    // 关键修复：移除 referrerPolicy='no-referrer'，让浏览器发送正常 Referer
    // 避免 Sec-Fetch-Dest:script + 无 Referer 的组合被 Cloudflare 标记为 JSONP 劫持
    try {
      debugLog('🔍 [情绪探针-1] 尝试 JSONP 原生绕过...');
      const jsonpResult = await new Promise((resolve, reject) => {
        const callbackName = `jQuery${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
        const script = document.createElement('script');
        const onAbort = () => {
          clearTimeout(timer);
          script.remove();
          delete window[callbackName];
          reject(createAbortError(signal.reason));
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          script.remove();
          delete window[callbackName];
          reject(new Error('JSONP 超时 (8s)'));
        }, 8000);

        if (signal) {
          if (signal.aborted) return onAbort();
          signal.addEventListener('abort', onAbort, { once: true });
        }

        window[callbackName] = (data) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          script.remove();
          delete window[callbackName];
          resolve(data);
        };
        script.onerror = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          script.remove();
          delete window[callbackName];
          reject(new Error('JSONP 脚本加载失败'));
        };
        script.src = `${emUrl}&cb=${callbackName}&_=${Date.now()}`;
        document.head.appendChild(script);
      });
      if (jsonpResult?.data?.diff) {
        actualEmData = jsonpResult;
        debugLog('✅ [情绪探针-1] JSONP 成功');
      }
    } catch (e) {
      console.warn('⚠️ [情绪探针-1] JSONP 失败:', e.message);
    }

    // 策略 2：统一代理轮换；首源失败时继续尝试后续候选，避免静默丢失宽度证据
    throwIfAborted(signal);
    if (!actualEmData) {
      try {
        const { data: emData, source } = await fetchJsonWithProxyFallback(settings, emUrl, { signal });
        actualEmData = emData;
        debugLog(`🔍 [情绪探针-2] 代理轮换成功: ${source}`);

        if (actualEmData?.data?.diff) {
          debugLog('✅ [情绪探针-2] 代理路径成功');
        }
      } catch (e) {
        console.warn('⚠️ [情绪探针-2] 代理路径失败:', e.message);
      }
    }

    // 解析最终结果
    throwIfAborted(signal);
    if (actualEmData?.data?.diff && Array.isArray(actualEmData.data.diff)) {
      const breadthRows = actualEmData.data.diff;
      breadthRows.forEach((market) => {
        const rowUp = parseStrictMarketNumber(market.f104);
        const rowDown = parseStrictMarketNumber(market.f105);
        const rowObservedAt = parseEastmoneyEpochSeconds(market.f124);
        if (rowUp == null || rowDown == null) {
          breadthInvalid = true;
        }
        if (!rowObservedAt) {
          breadthTimeMissing = true;
        } else if (breadthObservedAt && breadthObservedAt !== rowObservedAt) {
          breadthTimeMismatch = true;
        } else if (!breadthObservedAt) {
          breadthObservedAt = rowObservedAt;
        }
        if (rowUp == null || rowDown == null) return;
        upCount += rowUp;
        downCount += rowDown;
      });
      breadthAvailable = breadthRows.length > 0 && !breadthInvalid;
      if (breadthInvalid) marketReason = 'INVALID_BREADTH_FIELDS';
      debugLog(`📊 [情绪探针] 涨跌家数获取成功: ↑${upCount} / ↓${downCount}`);
    } else if (!actualEmData) {
      console.warn('❌ [情绪探针] 全部策略均失败，涨跌比数据暂不可用。请检查网络或代理配置。');
    } else {
      console.warn('⚠️ [情绪探针] 数据返回但缺少 diff 结构，实际 keys:', Object.keys(actualEmData).join(', '));
    }
  }

  // LLM 专用涨跌停采集：独立请求和解析，不读取数据归档中心记录或代码。
  try {
    throwIfAborted(signal);
    const limitCounts = await fetchLlmLimitEventCounts(settings, signal);
    limitUpCount = limitCounts.limitUpCount;
    limitDownCount = limitCounts.limitDownCount;
    limitCountsSourceUrl = limitCounts.sourceUrl;
    limitCountsStatus = limitUpCount !== null && limitDownCount !== null ? 'READY' : 'DEGRADED';
    limitCountsReason = limitCountsStatus === 'READY' ? null : '涨停或跌停家数只有部分字段可用';
    debugLog(`📊 [LLM涨跌停探针] 涨停 ${limitUpCount ?? 'MISSING'} / 跌停 ${limitDownCount ?? 'MISSING'}`);
  } catch (error) {
    if (signal?.aborted) throw createAbortError(signal.reason);
    limitCountsStatus = 'MISSING';
    limitCountsReason = `涨跌停家数获取失败：${error.message}`;
    console.warn('⚠️ [LLM涨跌停探针] 获取失败:', error.message);
  }

  // 动作 2：抓取核心宽基量价形态 + 异步多周期探针
  try {
    throwIfAborted(signal);
    const tencentUrl = `https://qt.gtimg.cn/q=${marketQuery}`;

    const quoteResponse = await fetchTencentQuoteText(settings, tencentUrl, signal);
    const rawText = quoteResponse.text;
    quoteTransport = quoteResponse.source;

    if (rawText && rawText.includes('v_')) {
      const lines = rawText.split(';').filter(line => line.trim().length > 0);
      const parsedAssets = [];

      lines.forEach(line => {
        const dataArr = line.substring(line.indexOf('="') + 2, line.length - 1).split('~');
        if (dataArr.length < 40) return;

        const name = dataArr[1];
        const code = dataArr[2];
        const cur = parseStrictMarketNumber(dataArr[3]);
        const prevClose = parseStrictMarketNumber(dataArr[4]);
        const open = parseStrictMarketNumber(dataArr[5]);
        const high = parseStrictMarketNumber(dataArr[33]);
        const low = parseStrictMarketNumber(dataArr[34]);
        const amountWan = parseStrictMarketNumber(dataArr[37]);
        const pct = parseStrictMarketNumber(dataArr[32]);
        const quoteTimestamp = parseTencentQuoteTimestamp(dataArr[30]);

        if ((code === '000001' || code === '399001') && amountWan != null) {
          totalTurnoverYi += (amountWan / 10000);
        }
        const marketAsset = marketAssetByCode.get(String(code).toLowerCase());
        const numericFieldsValid = [cur, prevClose, open, high, low, pct, amountWan].every(Number.isFinite);
        parsedAssets.push({
          name: marketAsset?.name || name,
          code,
          marketCode: marketAsset?.code || `${code === '000001' || code.startsWith('5') ? 'sh' : 'sz'}${code}`,
          cur,
          prevClose,
          open,
          high,
          low,
          change: numericFieldsValid ? cur - prevClose : null,
          pct,
          amountWan,
          observedAt: quoteTimestamp?.observedAt || null,
          tradingDate: quoteTimestamp?.tradingDate || null,
          status: numericFieldsValid ? 'READY' : 'MISSING',
          reason: numericFieldsValid ? null : 'INVALID_ASSET_FIELDS',
        });
      });

      marketAssets.forEach((marketAsset) => {
        const numericCode = getMarketAssetCode(marketAsset);
        if (parsedAssets.some(asset => String(asset.code).toLowerCase() === numericCode)) return;
        missingAssetCodes.push(marketAsset.code);
        parsedAssets.push({
          name: marketAsset.name || marketAsset.code,
          code: numericCode,
          marketCode: marketAsset.code,
          cur: null,
          prevClose: null,
          open: null,
          high: null,
          low: null,
          change: null,
          pct: null,
          amountWan: null,
          observedAt: null,
          tradingDate: null,
          status: 'MISSING',
          reason: '行情报价接口未返回该指数',
        });
      });
      structuredAssets = parsedAssets;
      const invalidAssetCodes = parsedAssets
        .filter(asset => asset.status !== 'READY')
        .map(asset => asset.marketCode || asset.code);
      const missingQuoteTimeCodes = parsedAssets
        .filter(asset => asset.status === 'READY' && !asset.observedAt)
        .map(asset => asset.marketCode || asset.code);
      const availableQuoteTimes = parsedAssets
        .filter(asset => asset.status === 'READY' && asset.observedAt)
        .map(asset => asset.observedAt);
      const tradingDates = new Set(parsedAssets
        .filter(asset => asset.status === 'READY' && asset.tradingDate)
        .map(asset => asset.tradingDate));
      if (availableQuoteTimes.length > 0) {
        quoteObservedAt = availableQuoteTimes.reduce((latest, value) => value > latest ? value : latest);
        quoteTradingDate = parsedAssets.find(asset => asset.observedAt === quoteObservedAt)?.tradingDate || null;
      }
      const quoteTimeReady = missingQuoteTimeCodes.length === 0
        && availableQuoteTimes.length > 0
        && tradingDates.size === 1;
      // 涨跌家数与涨跌停接口没有返回可验证的观测时间；在补齐源时间前，汇总快照不得宣称 READY。
      breadthTimeReady = breadthAvailable
        && Boolean(breadthObservedAt)
        && !breadthTimeMissing
        && !breadthTimeMismatch;
      const limitCountsTimeReady = false;
      marketStatus = breadthAvailable
        && limitCountsStatus === 'READY'
        && invalidAssetCodes.length === 0
        && quoteTimeReady
        && breadthTimeReady
        && limitCountsTimeReady
        ? 'READY'
        : 'DEGRADED';
      marketReason = [
        breadthInvalid ? 'INVALID_BREADTH_FIELDS' : null,
        breadthAvailable ? null : '核心行情可用，但上涨/下跌家数不可用',
        limitCountsStatus === 'READY' ? null : limitCountsReason,
        breadthTimeReady ? null : 'MISSING_BREADTH_OBSERVED_AT',
        limitCountsTimeReady ? null : 'MISSING_LIMIT_COUNTS_OBSERVED_AT',
        missingAssetCodes.length > 0 ? `以下指数报价缺失：${missingAssetCodes.join('、')}` : null,
        invalidAssetCodes.length > 0 ? `INVALID_ASSET_FIELDS: ${invalidAssetCodes.join(',')}` : null,
        missingQuoteTimeCodes.length > 0 || availableQuoteTimes.length === 0
          ? `MISSING_QUOTE_OBSERVED_AT: ${missingQuoteTimeCodes.join(',') || 'all'}`
          : null,
        tradingDates.size > 1 ? 'INCONSISTENT_QUOTE_TRADING_DATE' : null,
      ].filter(Boolean).join('；') || null;

      const infos = [];
      const targetCodes = new Set(marketAssets.map(getMarketAssetCode));

      for (const asset of parsedAssets) {
        const { name, code, marketCode, cur, prevClose, open, high, low, pct } = asset;
        if (![cur, prevClose, open, high, low, pct].every(Number.isFinite)) {
          infos.push(`- ${name}: 数据缺失（报价接口未返回）`);
          const missingCode = marketCode || `${code}`;
          structuredIntraday.push({ code: missingCode, granularity: 'minute', sample: 'M15', points: [], status: 'MISSING', reason: '行情报价缺失，无法获取分时数据' });
          ['day', 'week', 'month'].forEach(period => {
            structuredKlines[period].push({ code: missingCode, period, rows: [], status: 'MISSING', reason: '行情报价缺失，无法获取K线数据' });
          });
          continue;
        }
        const amp = prevClose > 0 ? ((high - low) / prevClose * 100) : 0;
        // 定量K线解剖：实体+影线占比，AI自行判定形态
        const barType = cur >= open ? '阳' : '阴';
        const entityPct = open > 0 ? ((cur - open) / open * 100) : 0;
        const upperShadowPct = open > 0 ? ((high - Math.max(open, cur)) / open * 100) : 0;
        const lowerShadowPct = open > 0 ? ((Math.min(open, cur) - low) / open * 100) : 0;
        const entityAbs = Math.abs(entityPct);
        let shape = `${barType}线 实体${entityAbs.toFixed(1)}% 上影${upperShadowPct.toFixed(1)}% 下影${lowerShadowPct.toFixed(1)}%`;
        if (entityAbs < 0.2) shape = `十字星 ` + shape;
        if (upperShadowPct > entityAbs * 1.5 && upperShadowPct > 1) shape += ` (长上影)`;
        if (lowerShadowPct > entityAbs * 1.5 && lowerShadowPct > 1) shape += ` (长下影)`;


        if (depth === 'summary') {
          // 摘要模式：仅注入价格涨跌幅，零额外 HTTP
          infos.push(`${name}: ${cur} (${pct >= 0 ? '+' : ''}${pct}%)`);
        } else {
          // radar / full 模式：注入分时路径 + K 线
          let intradayPathDesc = '';
          let dailyKLineDesc = '';
          if (targetCodes.has(String(code).toLowerCase())) {
            const marketAsset = marketAssetByCode.get(String(code).toLowerCase());
            const prefix = (code === '000001' || code.startsWith('5')) ? 'sh' : 'sz';
            const ifzqCode = marketAsset?.code || prefix + code;

            // 分时路径：所有非 summary 模式都必须拉取
            const intradayResult = await fetchIntradayTrend(ifzqCode, settings, {
              includeStructured: true, signal, observedAt: asset.observedAt,
            });
            const pathStr = intradayResult.text;
            const intradayReady = Array.isArray(intradayResult?.data?.points)
              && intradayResult.data.points.length > 0;
            const intradayObservedAt = intradayResult?.data?.observedAt || null;
            structuredIntraday.push({
              ...(intradayResult.data || { code: ifzqCode, points: [] }),
              code: ifzqCode,
              status: intradayReady && intradayObservedAt && !intradayResult?.data?.invalidPointCount ? 'READY' : (intradayReady ? 'DEGRADED' : 'MISSING'),
              reason: intradayReady && intradayObservedAt && !intradayResult?.data?.invalidPointCount
                ? (intradayResult.reason || null)
                : (intradayResult.reason || (intradayReady ? 'MISSING_OBSERVED_AT' : '分时数据缺少有效采样点')),
            });
            if (pathStr) intradayPathDesc = `\n   📍 日内分时: ${pathStr}`;

            // 日K（60根含 20MA/60MA）：radar 和 full 都拉
            const dailyResult = await fetchMultiPeriodKLines(ifzqCode, 'day', 60, settings, [{period:20, label:'20MA'}, {period:60, label:'60MA'}], { includeStructured: true, signal });
            dailyKLineDesc = dailyResult.text || '';
            const dailyReady = Array.isArray(dailyResult?.data?.rows)
              && dailyResult.data.rows.length > 0;
            const dailyObservedAt = dailyResult?.data?.observedAt || null;
            const dailyAdjustmentReady = !dailyResult?.data?.isEtf || dailyResult.data.adjustment === 'QFQ';
            structuredKlines.day.push({
              ...(dailyResult.data || { code: ifzqCode, period: 'day', rows: [] }),
              code: ifzqCode,
                status: dailyReady && dailyObservedAt && dailyAdjustmentReady && !dailyResult?.data?.invalidRowCount ? 'READY' : (dailyReady ? 'DEGRADED' : 'MISSING'),
                reason: dailyReady && dailyObservedAt && dailyAdjustmentReady && !dailyResult?.data?.invalidRowCount
                ? (dailyResult.reason || null)
                : (dailyResult.reason || (dailyReady ? 'MISSING_OBSERVED_AT' : '日K数据缺少有效行')),
            });

            // 周K + 月K：仅 full 模式拉取（radar 跳过以节省 ~10 次 HTTP）
            if (depth === 'full') {
              const weeklyResult = await fetchMultiPeriodKLines(ifzqCode, 'week', 20, settings, [{period:20, label:'20周MA'}], { includeStructured: true, signal });
              const monthlyResult = await fetchMultiPeriodKLines(ifzqCode, 'month', 12, settings, null, { includeStructured: true, signal });
              const weeklyReady = Array.isArray(weeklyResult?.data?.rows)
                && weeklyResult.data.rows.length > 0;
              const monthlyReady = Array.isArray(monthlyResult?.data?.rows)
                && monthlyResult.data.rows.length > 0;
              const weeklyObservedAt = weeklyResult?.data?.observedAt || null;
              const monthlyObservedAt = monthlyResult?.data?.observedAt || null;
              const weeklyAdjustmentReady = !weeklyResult?.data?.isEtf || weeklyResult.data.adjustment === 'QFQ';
              const monthlyAdjustmentReady = !monthlyResult?.data?.isEtf || monthlyResult.data.adjustment === 'QFQ';
              const weeklyStr = weeklyResult.text || '';
              const monthlyStr = monthlyResult.text || '';
              if (weeklyStr || monthlyStr) dailyKLineDesc += `${weeklyStr}${monthlyStr}`;
              structuredKlines.week.push({
                ...(weeklyResult.data || { code: ifzqCode, period: 'week', rows: [] }),
                code: ifzqCode,
                status: weeklyReady && weeklyObservedAt && weeklyAdjustmentReady && !weeklyResult?.data?.invalidRowCount ? 'READY' : (weeklyReady ? 'DEGRADED' : 'MISSING'),
                reason: weeklyReady && weeklyObservedAt && !weeklyResult?.data?.invalidRowCount
                  ? (weeklyResult.reason || null)
                  : (weeklyResult.reason || (weeklyReady ? 'MISSING_OBSERVED_AT' : '周K数据缺少有效行')),
              });
              structuredKlines.month.push({
                ...(monthlyResult.data || { code: ifzqCode, period: 'month', rows: [] }),
                code: ifzqCode,
                status: monthlyReady && monthlyObservedAt && monthlyAdjustmentReady && !monthlyResult?.data?.invalidRowCount ? 'READY' : (monthlyReady ? 'DEGRADED' : 'MISSING'),
                reason: monthlyReady && monthlyObservedAt && !monthlyResult?.data?.invalidRowCount
                  ? (monthlyResult.reason || null)
                  : (monthlyResult.reason || (monthlyReady ? 'MISSING_OBSERVED_AT' : '月K数据缺少有效行')),
              });
            }
          }

          infos.push(`- ${name}: ${cur} (${pct > 0 ? '+' : ''}${pct}%) | 振幅: ${amp.toFixed(2)}% | 形态: ${shape}${intradayPathDesc}${dailyKLineDesc}`);
        }
      }

      let breadthStatus = "多空平衡/分化";
      if (upCount > downCount * 2) breadthStatus = "情绪高昂/普涨";
      else if (downCount > upCount * 2) breadthStatus = "情绪冰点/普跌";

      const limitCountsStr = `涨停 ${limitUpCount ?? 'MISSING'} 家 / 跌停 ${limitDownCount ?? 'MISSING'} 家`;
      const breadthStr = (upCount > 0 || downCount > 0)
        ? `\n👉 【市场真实情绪】两市上涨 ${upCount} 家 / 下跌 ${downCount} 家 / ${limitCountsStr} (${breadthStatus})${limitCountsStatus === 'READY' ? '' : ` [DATA_GAP: ${limitCountsReason}]`}`
        : `\n👉 【市场真实情绪】上涨 MISSING / 下跌 MISSING / ${limitCountsStr} [DATA_GAP: ${limitCountsReason || '涨跌家数不可用'}]`;

      if (depth === 'summary') {
        const header = '【今日大盘行情摘要】';
        const turnover = `沪深成交: ${totalTurnoverYi.toFixed(2)}亿`;
        const breadth = `上涨: ${upCount}家 / 下跌: ${downCount}家 / ${limitCountsStr}`;
        marketDataStr = `${header}\n${turnover} | ${breadth}\n${infos.join(' | ')}`;
      } else {
        marketDataStr = `👉 【沪深两市总成交额】约 ${totalTurnoverYi.toFixed(2)} 亿元${breadthStr}\n【核心资产多因子量价走势验证】\n${infos.join('\n')}`;
      }
    }
  } catch (e) {
    if (signal?.aborted) throw createAbortError(signal.reason);
    console.error(`❌ [量价探针] 腾讯接口致命崩溃:`, e);
  }

  if (structuredAssets.length === 0) {
    marketAssets.forEach((marketAsset) => {
      const code = marketAsset.code;
      structuredAssets.push({
        name: marketAsset.name || code,
        code: getMarketAssetCode(marketAsset),
        marketCode: code,
        cur: null,
        prevClose: null,
        open: null,
        high: null,
        low: null,
        change: null,
        pct: null,
        amountWan: null,
        observedAt: null,
        tradingDate: null,
        status: 'MISSING',
        reason: marketReason,
      });
      structuredIntraday.push({ code, granularity: 'minute', sample: 'M15', points: [], status: 'MISSING', reason: '行情报价缺失，无法获取分时数据' });
      ['day', 'week', 'month'].forEach(period => {
        structuredKlines[period].push({ code, period, rows: [], status: 'MISSING', reason: '行情报价缺失，无法获取K线数据' });
      });
    });
  }

  if (depth !== 'summary') {
    const requiredDomains = [
      ['分时', structuredIntraday],
      ['日K', structuredKlines.day],
      ...(depth === 'full'
        ? [['周K', structuredKlines.week], ['月K', structuredKlines.month]]
        : []),
    ];
    const missingDomains = requiredDomains
      .filter(([, rows]) => rows.length !== marketAssets.length || rows.some(row => row.status !== 'READY'))
      .map(([label]) => label);
    if (missingDomains.length > 0) {
      if (marketStatus === 'READY') marketStatus = 'DEGRADED';
      marketReason = [
        marketReason,
        `必需行情子域缺失：${missingDomains.join('、')}`,
      ].filter(Boolean).join('；');
    }
  }

  const dHeader = depth === 'summary' ? `\n【今日大盘行情摘要】\n` : `\n【今日大盘全息盘口与资金面 (已过滤噪音)】\n`;
  const text = `${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}${dHeader}${marketDataStr}\n`;
  const requestCompletedAt = new Date().toISOString();
  const staleAfter = quoteObservedAt
    ? new Date(new Date(quoteObservedAt).getTime() + 15 * 60 * 1000).toISOString()
    : null;
  return {
    text,
      snapshot: {
      status: marketStatus,
      source: `Tencent quote (${quoteTransport}) + Eastmoney breadth`,
      tradingDate: quoteTradingDate,
      observedAt: quoteObservedAt,
      fetchStartedAt,
      requestCompletedAt,
      effectiveAvailableAt: requestCompletedAt,
      asOf: quoteObservedAt,
      fetchedAt: fetchStartedAt,
      staleAfter,
      reason: marketReason,
      todayTurnoverYi: totalTurnoverYi > 0 ? Number(totalTurnoverYi.toFixed(2)) : null,
      upCount: breadthAvailable ? upCount : null,
      downCount: breadthAvailable ? downCount : null,
      breadthObservedAt: breadthTimeReady ? breadthObservedAt : null,
      limitUpCount,
      limitDownCount,
      limitCountsStatus,
      limitCountsReason,
      assets: structuredAssets,
      intraday: structuredIntraday,
      klines: structuredKlines,
      sourceUrl: `https://qt.gtimg.cn/q=${marketQuery}`,
      limitCountsSourceUrl,
      assetCodes: marketAssets.map(asset => asset.code),
    },
  };
};

export const fetchAdvancedMarketData = async (settings, depth = 'full') => {
  const result = await fetchAdvancedMarketSnapshot(settings, depth);
  return result.text;
};
