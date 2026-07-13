/**
 * Phase 5 — 数据加载器：连接 Phase 1 JSONL 输出到 Phase 3 shadow-backtest
 *
 * 职责：
 * 1. 解析 JSONL 文件（跳过 // 注释行）
 * 2. 构建按日期的滑动窗口数据结构
 * 3. 从周K线计算 MACD/布林/RSI 指标
 * 4. 输出 runShadowBacktest 可消费的 dailyData 数组
 *
 * 纯函数，无副作用，可在浏览器和 Node.js 中运行
 */

// ============================================================================
// JSONL 解析
// ============================================================================

/**
 * 解析 JSONL 文本，跳过 // 注释行
 * @param {string} text — JSONL 内容
 * @returns {Object[]}
 */
export function parseJsonl(text) {
  if (!text) return [];
  return text.split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('//'))
    .map(line => {
      // Fix Python NaN/Infinity which are invalid JSON
      const sanitized = line.replace(/\bNaN\b/g, 'null').replace(/\bInfinity\b/g, 'null').replace(/\b-Infinity\b/g, 'null');
      try { return JSON.parse(sanitized); }
      catch { return null; }
    })
    .filter(Boolean);
}

// ============================================================================
// 周线技术指标计算（与 handlers.js 的 calcMACD/calcBollingerBands/calcRSI 一致）
// ============================================================================

function _calcSMA(values, period) {
  if (values.length < period) return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  return values.slice(-period).reduce((a, b) => a + b, 0) / period;
}

function _calcEMA(prev, current, k) {
  return current * k + prev * (1 - k);
}

/**
 * 从周K线计算 MACD（与 handlers.js calcMACD 一致）
 * @param {Object[]} bars — [{ close, date }]
 * @returns {Object} macdInfo
 */
export function calcWeeklyMACD(bars) {
  if (!bars || bars.length < 26) return {};
  const closes = bars.map(b => b.close);
  const difHistory = [];
  let ema12 = closes.slice(0, 12).reduce((a, b) => a + b, 0) / 12;
  let ema26 = closes.slice(0, 26).reduce((a, b) => a + b, 0) / 26;
  let dea = 0;

  for (let i = 26; i < closes.length; i++) {
    ema12 = _calcEMA(ema12, closes[i], 2 / 13);
    ema26 = _calcEMA(ema26, closes[i], 2 / 27);
    const dif = ema12 - ema26;
    dea = _calcEMA(dea, dif, 2 / 10);
    const macdBar = (dif - dea) * 2;
    difHistory.push({ dif, macdBar, close: closes[i], date: bars[i]?.date || '' });
  }

  // 背离检测（近30根周K线）
  let topDivergence = false, bottomDivergence = false;
  if (difHistory.length >= 30) {
    const recent = difHistory.slice(-30);
    const maxClose = Math.max(...recent.map(d => d.close));
    const maxIdx = recent.findIndex(d => d.close === maxClose);
    const difAtMax = recent[maxIdx]?.dif || 0;
    const maxDIFEarlier = Math.max(...recent.slice(0, Math.max(0, maxIdx - 3)).map(d => d.dif));
    topDivergence = maxIdx > 15 && difAtMax < maxDIFEarlier;

    const minClose = Math.min(...recent.map(d => d.close));
    const minIdx = recent.findIndex(d => d.close === minClose);
    const difAtMin = recent[minIdx]?.dif || 0;
    const minDIFEarlier = Math.min(...recent.slice(0, Math.max(0, minIdx - 3)).map(d => d.dif));
    bottomDivergence = minIdx > 15 && difAtMin > minDIFEarlier;
  }

  const last = difHistory[difHistory.length - 1] || {};
  return {
    dif: last.dif?.toFixed(3) || '0',
    dea: dea.toFixed(3),
    macdBar: last.macdBar?.toFixed(3) || '0',
    topDivergence,
    bottomDivergence,
    macdBarHistory: difHistory.map(d => d.macdBar)
  };
}

/**
 * 从周K线计算布林带（与 handlers.js calcBollingerBands 一致）
 * @param {Object[]} bars — [{ close }]
 * @param {number} [period=20]
 * @returns {Object|null} bbInfo
 */
export function calcWeeklyBollinger(bars, period = 20) {
  if (!bars || bars.length < period) return null;
  const closes = bars.map(b => b.close);
  const sma = closes.slice(-period).reduce((a, b) => a + b, 0) / period;
  const variance = closes.slice(-period).reduce((s, c) => s + (c - sma) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  const upper = sma + 2 * std;
  const lower = sma - 2 * std;
  const bandwidth = sma > 0 ? ((upper - lower) / sma * 100).toFixed(2) : '0';

  // 带宽分位：与历史带宽比较
  let bwPercentile = '50';
  if (bars.length >= period * 2) {
    const bws = [];
    for (let i = period; i < bars.length; i++) {
      const w = bars.slice(i - period, i).map(b => b.close);
      const m = w.reduce((a, b) => a + b, 0) / period;
      const v = w.reduce((s, c) => s + (c - m) ** 2, 0) / period;
      bws.push(m > 0 ? (2 * Math.sqrt(v) * 2 / m * 100) : 0);
    }
    const currentBW = parseFloat(bandwidth);
    const ltCount = bws.filter(b => b < currentBW).length;
    bwPercentile = bws.length > 0 ? Math.round(ltCount / bws.length * 100).toString() : '50';
  }

  const bw = parseFloat(bandwidth);
  let squeeze = '正常';
  if (bw < 2.5) squeeze = '极窄';
  else if (bw < 4) squeeze = '略窄';

  return {
    upper: upper.toFixed(2),
    middle: sma.toFixed(2),
    lower: lower.toFixed(2),
    bandwidth,
    bwPercentile,
    squeeze
  };
}

/**
 * 从周K线计算 RSI（与 handlers.js calcRSI 一致）
 * @param {Object[]} bars — [{ close }]
 * @param {number} [period=14]
 * @returns {Object} rsiInfo
 */
export function calcWeeklyRSI(bars, period = 14) {
  if (!bars || bars.length < period + 1) return { rsi: 50 };
  const changes = [];
  for (let i = 1; i < bars.length; i++) changes.push(bars[i].close - bars[i - 1].close);

  let avgGain = 0, avgLoss = 0;
  for (let i = 0; i < period; i++) {
    if (changes[i] > 0) avgGain += changes[i]; else avgLoss += Math.abs(changes[i]);
  }
  avgGain /= period;
  avgLoss /= period;

  const rsiSeq = [];
  for (let i = period; i < changes.length; i++) {
    if (changes[i] > 0) {
      avgGain = (avgGain * (period - 1) + changes[i]) / period;
      avgLoss = (avgLoss * (period - 1)) / period;
    } else {
      avgGain = (avgGain * (period - 1)) / period;
      avgLoss = (avgLoss * (period - 1) + Math.abs(changes[i])) / period;
    }
    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    rsiSeq.push({ rsi: 100 - 100 / (1 + rs), date: bars[i + 1]?.date || '' });
  }

  const last = rsiSeq.length > 0 ? rsiSeq[rsiSeq.length - 1].rsi : 50;
  const recentRSI = rsiSeq.slice(-5).map(r => r.rsi);

  // 底背离检测
  const last5Prices = bars.slice(-5).map(d => d.close);
  const priceMin = Math.min(...last5Prices);
  const priceMinIdx = last5Prices.indexOf(priceMin);
  const rsiAtPriceMin = recentRSI[priceMinIdx];
  const rsiEarlier = recentRSI.slice(0, priceMinIdx);
  const divergence = rsiEarlier.length > 0 && rsiAtPriceMin > Math.min(...rsiEarlier) ? '疑似底背离(价格新低但RSI未新低)' : '';

  return { rsi: Math.round(last * 10) / 10, recentRSI, divergence };
}

// ============================================================================
// 数据源管理
// ============================================================================

/**
 * 构建数据源索引
 * @param {Object} sources — 各数据源的已解析记录
 * @param {Object[]} sources.daily — 上证日K线
 * @param {Object[]} [sources.weekly] — 上证周K线
 * @param {Object[]} [sources.monthly] — 上证月K线
 * @param {Object[]} [sources.valuation] — PE估值
 * @param {Object[]} [sources.cybDaily] — 创业板日K线
 * @param {Object[]} [sources.cybWeekly] — 创业板周K线
 * @param {Object[]} [sources.northbound] — 北向资金
 * @param {Object[]} [sources.bondYields] — 国债收益率
 * @param {Object[]} [sources.turnover] — 成交额估算
 * @returns {Object} dataSources — 按日期建立索引的数据源
 */
export function indexDataSources(sources) {
  const index = {};

  const toMap = (records, key) => {
    const map = {};
    if (!records) return map;
    for (const r of records) {
      if (r.date) map[r.date] = r;
    }
    return map;
  };

  return {
    daily: toMap(sources.daily),
    weekly: toMap(sources.weekly),
    monthly: toMap(sources.monthly),
    valuation: toMap(sources.valuation),
    cybDaily: toMap(sources.cybDaily),
    cybWeekly: toMap(sources.cybWeekly),
    northbound: toMap(sources.northbound),
    bondYields: toMap(sources.bondYields),
    turnover: toMap(sources.turnover),
    _dailySorted: (sources.daily || []).sort((a, b) => a.date.localeCompare(b.date)),
    _weeklySorted: (sources.weekly || []).sort((a, b) => a.date.localeCompare(b.date)),
    _cybDailySorted: (sources.cybDaily || []).sort((a, b) => a.date.localeCompare(b.date)),
    _cybWeeklySorted: (sources.cybWeekly || []).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

// ============================================================================
// 每日数据装配
// ============================================================================

/**
 * 为单个交易日生成完整的 dayData
 *
 * @param {string} date — YYYY-MM-DD
 * @param {Object} sources — indexDataSources 输出
 * @param {Object} [options]
 * @param {number} [options.minDailyBars=30] — 最小日K线窗口
 * @param {number} [options.minWeeklyBars=30] — 最小周K线窗口
 * @returns {Object|null} dayData — 可喂给 simulateEquityScore
 */
export function assembleDayData(date, sources, options = {}) {
  const { minDailyBars = 30, minWeeklyBars = 30 } = options;

  // ── 1. 上证日K线 ──
  const allDaily = sources._dailySorted;
  const dateIdx = allDaily.findIndex(d => d.date === date);
  if (dateIdx < 0) return null;

  const dailyBars = allDaily.slice(Math.max(0, dateIdx - minDailyBars + 1), dateIdx + 1);
  if (dailyBars.length < 20) return null;

  // ── 2. 上证周K线 ──
  const allWeekly = sources._weeklySorted;
  const weekIdx = allWeekly.findIndex(w => w.date === date || w.date > date);
  const windowEnd = weekIdx >= 0 ? weekIdx : allWeekly.length;
  const weeklyBars = allWeekly.slice(Math.max(0, windowEnd - minWeeklyBars), windowEnd);
  const weeklyBars2 = weeklyBars.length >= 2 ? weeklyBars : allWeekly.slice(-Math.min(30, allWeekly.length));

  // ── 3. 周线技术指标（上证）──
  const weeklyMacd = calcWeeklyMACD(weeklyBars2);
  const weeklyBollinger = calcWeeklyBollinger(weeklyBars2);
  const weeklyRsi = calcWeeklyRSI(weeklyBars2);
  const wCloses = weeklyBars2.map(b => b.close);
  const weeklyMA20 = wCloses.length >= 20
    ? wCloses.slice(-20).reduce((a, b) => a + b, 0) / 20
    : wCloses.length > 0 ? wCloses.reduce((a, b) => a + b, 0) / wCloses.length : 0;

  // ── 4. 创业板日K + 周K + 技术指标 ──
  let cybDailyBars = [];
  let cybWeeklyIndicators = null;
  let correlationWithSH = null;

  const allCybDaily = sources._cybDailySorted || [];
  const cybDateIdx = allCybDaily.findIndex(d => d.date === date);
  if (cybDateIdx >= 0) {
    cybDailyBars = allCybDaily.slice(Math.max(0, cybDateIdx - minDailyBars + 1), cybDateIdx + 1);
  }
  const allCybWeekly = sources._cybWeeklySorted || [];
  const cybWkIdx = allCybWeekly.findIndex(w => w.date === date || w.date > date);
  const cybWkEnd = cybWkIdx >= 0 ? cybWkIdx : allCybWeekly.length;
  const cybWeeklyBars = allCybWeekly.slice(Math.max(0, cybWkEnd - minWeeklyBars), cybWkEnd);
  const cybWeekly2 = cybWeeklyBars.length >= 2 ? cybWeeklyBars : allCybWeekly.slice(-Math.min(30, allCybWeekly.length));
  if (cybWeekly2.length >= 14) {
    const cybWkCloses = cybWeekly2.map(b => b.close);
    cybWeeklyIndicators = {
      macd: calcWeeklyMACD(cybWeekly2),
      bollinger: calcWeeklyBollinger(cybWeekly2),
      rsi: calcWeeklyRSI(cybWeekly2),
      weeklyMA20: cybWkCloses.length >= 20
        ? cybWkCloses.slice(-20).reduce((a, b) => a + b, 0) / 20
        : cybWkCloses.reduce((a, b) => a + b, 0) / cybWkCloses.length
    };
  }

  // Pearson 相关系数（创业板 vs 上证近20日日收益率）
  if (cybDailyBars.length >= 10 && dailyBars.length >= 10) {
    try {
      const n = Math.min(cybDailyBars.length, dailyBars.length, 21);
      const shClose = dailyBars.slice(-n).map(b => b.close);
      const cybClose = cybDailyBars.slice(-n).map(b => b.close);
      const shRet = [], cybRet = [];
      for (let i = 1; i < n; i++) {
        if (shClose[i - 1] > 0) shRet.push((shClose[i] - shClose[i - 1]) / shClose[i - 1]);
        if (cybClose[i - 1] > 0) cybRet.push((cybClose[i] - cybClose[i - 1]) / cybClose[i - 1]);
      }
      const m = Math.min(shRet.length, cybRet.length);
      if (m > 5) {
        const meanSh = shRet.reduce((a, b) => a + b, 0) / m;
        const meanCyb = cybRet.reduce((a, b) => a + b, 0) / m;
        let num = 0, denomSh = 0, denomCyb = 0;
        for (let i = 0; i < m; i++) {
          const dSh = shRet[i] - meanSh, dCyb = cybRet[i] - meanCyb;
          num += dSh * dCyb;
          denomSh += dSh * dSh;
          denomCyb += dCyb * dCyb;
        }
        const denom = Math.sqrt(denomSh * denomCyb);
        correlationWithSH = denom > 0 ? Math.round(num / denom * 100) / 100 : 0;
      }
    } catch (e) { /* 兜底 */ }
  }

  // ── 5. PE分位 ──
  const peRecord = _findClosest(sources.valuation, date);
  const pePercentile = peRecord?.pe_percentile !== null && peRecord?.pe_percentile !== undefined
    ? peRecord.pe_percentile : null;

  // ── 6. 月K线 ──
  const monthlyData = sources.monthly || {};
  const monthlyDates = Object.keys(monthlyData).sort();
  const monthIdx = monthlyDates.findIndex(m => m >= date);
  const monthlyBars = monthIdx > 0
    ? monthlyDates.slice(Math.max(0, monthIdx - 12), monthIdx).map(m => monthlyData[m])
    : [];

  // ── 7. F4 跨资产数据 + 债券数据 ──
  // 优先用中国国债收益率，NaN时回退到美国国债收益率
  const yieldData = _findClosest(sources.bondYields, date);
  let crossAsset = null, bondData = null;
  if (yieldData) {
    let y10 = parseFloat(yieldData.yield_10y);
    let y2 = parseFloat(yieldData.yield_2y);
    // 用美国国债收益率兜底（全历史可用）
    if (isNaN(y10)) y10 = parseFloat(yieldData['美国国债收益率10年']);
    if (isNaN(y2)) y2 = parseFloat(yieldData['美国国债收益率2年']);
    if (!isNaN(y10)) {
      const spread = !isNaN(y2) ? (y10 - y2) : (y10 > 3 ? 0.6 : 0.3); // crude estimate
      crossAsset = {
        rmb: 'stable', copper: 'stable', oil: 'stable', gold: 'stable',
        creditSpread: spread > 0.5 ? 'widen' : (spread < 0.2 ? 'narrow' : 'stable')
      };
      bondData = { yield10Y: y10, yield10YChange: null, creditSpread: crossAsset.creditSpread };
    }
  }
  // 兜底：即使无收益率数据也给 F4 一个 neutral 估值
  if (!crossAsset) {
    crossAsset = { rmb: 'stable', copper: 'stable', oil: 'stable', gold: 'stable', creditSpread: 'stable' };
  }

  // ── 8. 成交额估计 ──
  const allTurnovers = sources.turnover || {};
  const turnoverDates = Object.keys(allTurnovers).sort();
  const priorTurnovers = [];
  for (let i = turnoverDates.length - 1; i >= 0; i--) {
    if (turnoverDates[i] <= date && priorTurnovers.length < 20) {
      const t = allTurnovers[turnoverDates[i]];
      if (t?.estimated_turnover_yi > 0) priorTurnovers.push(t.estimated_turnover_yi);
    }
  }
  const todayTurnover = priorTurnovers.length > 0 ? priorTurnovers[0] : 0;
  const volumeContracting = priorTurnovers.length >= 5 &&
    todayTurnover > 0 &&
    todayTurnover < (priorTurnovers.slice(0, 5).reduce((a, b) => a + b, 0) / 5) * 0.8;

  // ── 9. F2 微观反转信号（从日K线计算）──
  const bars = dailyBars.map(b => ({ open: b.open, close: b.close, high: b.high, low: b.low, volume: b.volume }));
  const closes = bars.map(b => b.close);
  const lp = closes[closes.length - 1];
  const dMA20 = closes.length >= 20 ? _calcSMA(closes, 20) : _calcSMA(closes, closes.length);
  const dMA60 = closes.length >= 60 ? _calcSMA(closes, 60) : dMA20;
  const dv20 = dMA20 > 0 ? ((lp - dMA20) / dMA20 * 100) : 0;
  const dv60 = dMA60 > 0 ? ((lp - dMA60) / dMA60 * 100) : 0;

  // 布林下轨触碰（用日线简单的20日标准差）
  let touchBollLower = false, bollLowerRSILow = false;
  if (bars.length >= 20) {
    const barCloses = bars.slice(-20).map(b => b.close);
    const sma = barCloses.reduce((a, b) => a + b, 0) / 20;
    const variance = barCloses.reduce((s, c) => s + (c - sma) ** 2, 0) / 20;
    const std = Math.sqrt(variance);
    const lower = sma - 2 * std;
    touchBollLower = lp <= lower * 1.01;
    bollLowerRSILow = touchBollLower && (weeklyRsi?.rsi || 50) < 30;
  }

  // 连阴天数
  let consecutiveDownDays = 0;
  for (let i = bars.length - 1; i >= 0 && bars[i].close < bars[i].open; i--) {
    consecutiveDownDays++;
  }

  // 深V、量价、振幅、顶形态
  const lb = bars[bars.length - 1];
  const prevBar = bars.length >= 2 ? bars[bars.length - 2] : null;
  const amp = lb.open > 0 ? ((lb.high - lb.low) / lb.open * 100) : 0;
  const todayLowerShadow = lb.open > 0 ? (Math.min(lb.open, lb.close) - lb.low) / lb.open * 100 : 0;
  const todayEntity = lb.open > 0 ? Math.abs((lb.close - lb.open) / lb.open * 100) : 0;
  const deepV = lb.close >= lb.open && todayLowerShadow > Math.max(todayEntity * 1.5, 0.8)
    && prevBar && prevBar.close < prevBar.open;
  const intraStable = amp < 1.5 || (lb.close >= lb.open && todayLowerShadow > amp * 0.6);
  const topPattern = lb.close < lb.open && (lb.close - lb.low) < (lb.high - lb.open) * 0.3;

  // 量能
  const vols = bars.slice(-5).map(b => b.volume).filter(v => v > 0);
  const volumeUp = vols.length >= 2 && vols[vols.length - 1] > vols.slice(0, -1).reduce((a, b) => a + b, 0) / (vols.length - 1);

  // 跌幅收窄
  let declineNarrowing;
  if (consecutiveDownDays >= 3) {
    const l3 = bars.slice(-3);
    const dr = l3.map(b => b.open > 0 ? (b.close - b.open) / b.open * 100 : 0);
    declineNarrowing = dr[2] > dr[1] && dr[1] > dr[0] && dr[0] < 0;
  }

  return {
    date,
    // F1a 所需
    dailyBars: bars,
    weeklyIndicators: { macd: weeklyMacd, bollinger: weeklyBollinger, rsi: weeklyRsi, weeklyMA20 },
    monthlyBars: monthlyBars.map(b => ({ open: b.open, close: b.close, high: b.high, low: b.low })),
    pePercentile,

    // F1b 所需（创业板）
    cybBars: cybDailyBars.length >= 10 ? cybDailyBars : null,
    cybWeeklyIndicators,
    correlationWithSH,

    // F2 所需
    deviation20d: Math.round(dv20 * 100) / 100,
    deviation60d: Math.round(dv60 * 100) / 100,
    isChuangYe: false,
    touchBollLower, bollLowerRSILow,
    consecutiveDownDays, deepV, volumeUp, intradayStable: intraStable,
    declineNarrowing, amplitude: Math.round(amp * 100) / 100,
    topPattern,
    rsiBottomDivergence: (weeklyRsi?.divergence || '').includes('底背离') || false,

    // F3 所需
    volumeContracting, priorTurnovers,

    // F4 所需
    crossAsset, bondData
  };
}

/**
 * 在无序 Map 中找到日期≤target 的最近一条记录
 */
function _findClosest(map, target) {
  if (!map) return null;
  const dates = Object.keys(map)
    .filter(d => d <= target)
    .sort();
  if (dates.length === 0) return null;
  return map[dates[dates.length - 1]];
}

// ============================================================================
// 核心：构建完整 dailyData 数组
// ============================================================================

/**
 * 从数据源构建完整的每日数据数组（按日期升序）
 *
 * @param {Object} sources — indexDataSources 输出
 * @param {Object} [options]
 * @param {string} [options.startDate] — 起始日期
 * @param {string} [options.endDate] — 结束日期
 * @param {number} [options.minDailyBars=30]
 * @returns {Object[]} dailyData — 喂给 runShadowBacktest
 */
export function buildDailyData(sources, options = {}) {
  const { startDate, endDate, minDailyBars = 30 } = options;

  const allDaily = sources._dailySorted;
  const dates = allDaily
    .map(d => d.date)
    .filter(d => {
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    });

  const dailyData = [];
  for (const date of dates) {
    const day = assembleDayData(date, sources, { minDailyBars });
    if (day) dailyData.push(day);
  }

  return dailyData;
}

// ============================================================================
// 单一日志文件的数据加载辅助（Node.js 环境）
// ============================================================================

/**
 * 加载单一日志文件并解析
 * @param {Function} fetcher — async (path) => string
 * @param {string} code — 指数代码
 * @param {string} period — day/week/month
 * @returns {Promise<Object[]>}
 */
export async function loadKlineData(fetcher, code, period = 'day') {
  const filename = `${code}_${period}.jsonl`;
  const text = await fetcher(filename);
  return parseJsonl(text);
}

/**
 * 加载辅助数据文件
 */
export async function loadJsonl(fetcher, filename) {
  const text = await fetcher(filename);
  return parseJsonl(text);
}
