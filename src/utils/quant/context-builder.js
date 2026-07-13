// 统一 ctx 装配器
// 北极星计划 Phase 2：消除周K/日K两条独立残缺路径的生产脏数据问题
// 纯函数，无副作用，可单元测试，供生产环境和回测环境共用
// 设计原则：
//   - 接收原始 OHLCV 数据 + 预计算指标，输出完整的 ctx
//   - 不引入外部 HTTP 依赖，不调用全局状态
//   - 每个 assembleXXX 函数对应一个打分函数的 ctx 需求

// ============================================================================
// 内部辅助（纯函数，与 scoring-tree.js 的 calcSMA 实现一致）
// ============================================================================
const _calcSMA = (values, period) => {
  if (values.length < period) return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  return values.slice(-period).reduce((a, b) => a + b, 0) / period;
};

/**
 * 计算日K重心方向：近5日均价 vs 前5日均价
 * @param {number[]} closes
 * @returns {{centerUp: boolean, centerDown: boolean}}
 */
const _computeDailyCenter = (closes) => {
  const r5 = closes.slice(-5);
  const o5 = closes.length >= 10 ? closes.slice(-10, -5) : closes.slice(-5, -1);
  const dUp = r5.reduce((a, b) => a + b, 0) / r5.length > o5.reduce((a, b) => a + b, 0) / o5.length;
  return { centerUp: dUp, centerDown: !dUp };
};

/**
 * 计算20日均线拐点（从下跌到走平/拐头）
 * @param {number[]} closes — 至少25根
 * @returns {boolean}
 */
const _computeMA20Turning = (closes) => {
  if (closes.length < 25) return false;
  const ms = [];
  for (let i = 19; i < closes.length; i++) {
    ms.push(closes.slice(i - 19, i + 1).reduce((a, b) => a + b, 0) / 20);
  }
  if (ms.length >= 3) {
    return ms[ms.length - 1] >= ms[ms.length - 2] && ms[ms.length - 2] <= ms[ms.length - 3];
  }
  return false;
};

/**
 * 计算月K布林带位置
 * @param {{close: number}[]} monthlyBars — 至少6根
 * @param {number} price — 当前收盘价
 * @returns {{position: ('upper'|'middle'|'lower'|undefined), topDivergence: boolean}}
 */
const _computeMonthlyPosition = (monthlyBars, price) => {
  if (!monthlyBars || monthlyBars.length < 6) return { position: undefined, topDivergence: false };
  const mCloses = monthlyBars.map(b => b.close);
  const mSMA = mCloses.reduce((a, b) => a + b, 0) / mCloses.length;
  const mVariance = mCloses.reduce((s, c) => s + (c - mSMA) ** 2, 0) / mCloses.length;
  const mStd = Math.sqrt(mVariance);
  const mUpper = mSMA + 2 * mStd;
  const mLower = mSMA - 2 * mStd;
  const position = price >= mUpper * 0.95 ? 'upper'
    : price <= mLower * 1.05 ? 'lower'
    : 'middle';
  return { position, topDivergence: false };
};

/**
 * 计算周K高位滞涨：布林上轨附近 + MACD柱缩量
 * @param {number} price
 * @param {Object} bollinger — 布林带 { upper, ... }
 * @param {Object} macd — MACD { macdBar, macdBarHistory }
 * @returns {boolean}
 */
const _computeWeeklyHighStall = (price, bollinger, macd) => {
  if (!bollinger || !macd?.macdBarHistory?.length >= 5) return false;
  const upper = parseFloat(bollinger.upper);
  if (!upper || price < upper * 0.85) return false;
  const recentBars = macd.macdBarHistory.slice(-5);
  const avgRecentBar = recentBars.reduce((a, b) => a + Math.abs(b), 0) / recentBars.length;
  return avgRecentBar > 0.001 && Math.abs(parseFloat(macd.macdBar || 0)) < avgRecentBar * 0.3;
};

// ============================================================================
// F1a 上证宏观赔率 ctx 装配
// ============================================================================

/**
 * @param {Object} data
 * @param {Object[]} data.dailyBars — 日K线 [{open, close, high, low, volume}, ...]（至少20根）
 * @param {Object} [data.weeklyIndicators] — 周线预计算指标
 * @param {Object} [data.weeklyIndicators.macd] — calcMACD() 输出
 * @param {Object} [data.weeklyIndicators.bollinger] — calcBollingerBands() 输出
 * @param {Object} [data.weeklyIndicators.rsi] — calcRSI() 输出
 * @param {number} [data.weeklyIndicators.weeklyMA20] — 20周均线（如预计算可用）
 * @param {Object[]} [data.monthlyBars] — 月K线（至少6根）
 * @param {number|null} [data.pePercentile] — PE历史分位
 * @returns {Object} 完整的 classifyF1a ctx
 */
export function assembleF1aContext(data) {
  const { dailyBars, weeklyIndicators, monthlyBars, pePercentile } = data || {};
  if (!dailyBars || dailyBars.length < 20) {
    throw new Error('assembleF1aContext: 需要至少20根日K线');
  }

  const closes = dailyBars.map(b => b.close);
  const price = closes[closes.length - 1];
  const dailyMA20 = _calcSMA(closes, 20);
  const dailyMA60 = closes.length >= 60 ? _calcSMA(closes, 60) : dailyMA20;

  // 提取周线指标
  const macd = weeklyIndicators?.macd || {};
  const dif = parseFloat(macd.dif) || 0;
  const dea = parseFloat(macd.dea) || 0;

  // 日K重心与拐点
  const { centerUp, centerDown } = _computeDailyCenter(closes);
  const dailyMA20Turning = _computeMA20Turning(closes);

  // 周K均线（优先使用预计算值，兜底用日线MA20）
  const weeklyMA20 = weeklyIndicators?.weeklyMA20 ?? dailyMA20;

  // 布林带
  const bb = weeklyIndicators?.bollinger;
  let weeklyBollinger = null;
  if (bb?.upper && bb?.middle && bb?.lower) {
    weeklyBollinger = {
      upper: bb.upper,
      middle: bb.middle,
      lower: bb.lower,
      bandwidth: bb.bandwidth,
      bwPercentile: bb.bwPercentile,
      squeeze: bb.squeeze
    };
    // 无 squeeze 时根据带宽估算
    if (!weeklyBollinger.squeeze && bb.bandwidth) {
      const bw = parseFloat(bb.bandwidth);
      if (bw < 2.5) weeklyBollinger.squeeze = '极窄';
      else if (bw < 4) weeklyBollinger.squeeze = '略窄';
    }
  }

  // 月K位置
  const { position: monthlyPosition } = _computeMonthlyPosition(monthlyBars, price);

  // 月K级别顶背离：月K在布林上轨 + 周线MACD顶背离
  const monthlyTopDivergence = monthlyPosition === 'upper' && (macd.topDivergence || false);

  // 周K高位滞涨
  const weeklyHighStall = _computeWeeklyHighStall(price, bb, macd);

  // RSI底背离（从周线RSI获取）
  const rsi = weeklyIndicators?.rsi || {};

  return {
    price,
    dailyMA20,
    dailyMA60,
    weeklyMA20,
    weeklyMACDGoldenCross: dif > dea,
    weeklyMACDDeadCross: dif < dea,
    weeklyTopDivergence: macd.topDivergence || false,
    weeklyBottomDivergence: macd.bottomDivergence || rsi.divergence?.includes('底背离') || false,
    weeklyBollinger,
    pePercentile: pePercentile != null ? pePercentile : null,
    monthlyPosition,
    monthlyTopDivergence,
    dailyCenterUp: centerUp,
    dailyCenterDown: centerDown,
    weeklyHighStall,
    dailyMA20Turning
  };
}

// ============================================================================
// F1b 双创风格校验 ctx 装配
// ============================================================================

/**
 * @param {Object} data
 * @param {Object[]} data.dailyBars — 日K线
 * @param {Object} [data.weeklyIndicators] — 周线预计算指标
 * @param {boolean} [data.dailyTopDivergence] — 日K顶背离
 * @param {boolean} [data.synchWithSH] — 双创与上证方向同步
 * @param {number|null} [data.correlationWithSH] — 相关系数
 * @param {Object|null} [data.kc50Ctx] — 科创50上下文
 * @returns {Object} 完整的 classifyF1b ctx
 */
export function assembleF1bContext(data) {
  const { dailyBars, weeklyIndicators, dailyTopDivergence, synchWithSH, correlationWithSH, kc50Ctx } = data || {};
  if (!dailyBars || dailyBars.length < 20) {
    throw new Error('assembleF1bContext: 需要至少20根日K线');
  }

  const closes = dailyBars.map(b => b.close);
  const price = closes[closes.length - 1];
  const dailyMA60 = closes.length >= 60 ? _calcSMA(closes, 60) : _calcSMA(closes, closes.length);
  const weeklyMA20 = weeklyIndicators?.weeklyMA20 ?? dailyMA60;

  return {
    price,
    dailyMA60,
    weeklyMA20,
    weeklyMACD: weeklyIndicators?.macd || {},
    bollinger: weeklyIndicators?.bollinger || null,
    dailyTopDivergence: dailyTopDivergence || false,
    synchWithSH: synchWithSH || false,
    correlationWithSH: correlationWithSH ?? null,
    kc50Ctx: kc50Ctx || null
  };
}

// ============================================================================
// F2 微观反转与背离 ctx 装配
// ============================================================================

/**
 * @param {Object} data
 * @param {Object[]} data.dailyBars — 日K线（至少20根）
 * @param {boolean} [data.isChuangYe] — 是否创业板/科创50
 * @param {boolean} [data.touchBollLower] — 触及布林下轨
 * @param {number} [data.consecutiveDownDays] — 连阴天数
 * @param {boolean} [data.deepV] — 深V
 * @param {boolean} [data.volumeUp] — 带量上行
 * @param {boolean} [data.intradayStable] — 分时企稳
 * @param {boolean} [data.declineNarrowing] — 跌幅收窄
 * @param {number} [data.amplitude] — 日振幅(%)
 * @param {boolean} [data.topPattern] — 日K高位顶背离
 * @param {boolean} [data.rsiBottomDivergence] — RSI底背离
 * @param {boolean} [data.bollLowerRSILow] — 布林下轨+RSI<30
 * @returns {Object} 完整的 classifyF2 ctx
 */
export function assembleF2Context(data) {
  const { dailyBars, isChuangYe, topPattern, rsiBottomDivergence, bollLowerRSILow,
    touchBollLower, consecutiveDownDays, deepV, volumeUp, intradayStable, declineNarrowing, amplitude } = data || {};
  if (!dailyBars || dailyBars.length < 20) {
    throw new Error('assembleF2Context: 需要至少20根日K线');
  }

  const closes = dailyBars.map(b => b.close);
  const price = closes[closes.length - 1];
  const dailyMA20 = _calcSMA(closes, 20);
  const dailyMA60 = closes.length >= 60 ? _calcSMA(closes, 60) : dailyMA20;

  const deviation20d = dailyMA20 > 0 ? ((price - dailyMA20) / dailyMA20) * 100 : 0;
  const deviation60d = dailyMA60 > 0 ? ((price - dailyMA60) / dailyMA60) * 100 : 0;

  return {
    deviation20d: Math.round(deviation20d * 100) / 100,
    deviation60d: Math.round(deviation60d * 100) / 100,
    isChuangYe: isChuangYe || false,
    touchBollLower: touchBollLower || false,
    consecutiveDownDays: consecutiveDownDays || 0,
    deepV: deepV || false,
    volumeUp: volumeUp || false,
    intradayStable: intradayStable || false,
    declineNarrowing: declineNarrowing ?? undefined,
    amplitude: amplitude || 0,
    topPattern: topPattern || false,
    rsiBottomDivergence: rsiBottomDivergence || false,
    bollLowerRSILow: bollLowerRSILow || false
  };
}

// ============================================================================
// F3 量价验证 ctx 装配 — 注意：F3 的 ctx 目前在 market-data.js 中
// 由 JS 预计算后注入到 LLM 上下文，不经过 handlers.js 的周期路径。
// 此函数仅包装验证，生产环境仍走 market-data.js。
// ============================================================================

/**
 * @param {Object} data
 * @param {number} data.todayTurnoverYi — 今日成交额(亿元)
 * @param {number[]} data.recentTurnovers — 近5-20日成交额序列
 * @param {number} data.upCount — 上涨家数
 * @param {number} data.downCount — 下跌家数
 * @param {Object} data.indexChanges — 指数涨跌幅
 * @param {string} data.microstructureSignal — 微观结构旗标
 * @param {boolean} [data.isEarlySession] — 早盘标志
 * @param {number} [data.f4Score] — F4当前分（分红季配合）
 * @returns {Object} 完整的 calcVRAndIntercept ctx
 */
export function assembleF3Context(data) {
  const { todayTurnoverYi, recentTurnovers, upCount, downCount, indexChanges,
    microstructureSignal, isEarlySession, f4Score } = data || {};
  return {
    todayTurnoverYi: todayTurnoverYi ?? 0,
    recentTurnovers: recentTurnovers || [],
    upCount: upCount ?? 0,
    downCount: downCount ?? 0,
    indexChanges: indexChanges || {},
    microstructureSignal: microstructureSignal || '',
    isEarlySession: isEarlySession || false,
    f4Score: f4Score ?? 0
  };
}

// ============================================================================
// F4 跨资产确认 ctx 装配
// ============================================================================

/**
 * @param {Object} data
 * @param {'up'|'down'|'stable'} data.rmb — 人民币方向
 * @param {'up'|'down'|'stable'} data.copper — 铜价方向
 * @param {'up'|'down'|'stable'} data.oil — 油价方向
 * @param {'up'|'down'|'stable'} data.gold — 黄金方向
 * @param {'narrow'|'stable'|'widen'} data.creditSpread — 信用利差方向
 * @returns {Object} 完整的 classifyF4 ctx
 */
export function assembleF4Context(data) {
  const { rmb, copper, oil, gold, creditSpread } = data || {};
  return {
    rmb: rmb || 'stable',
    copper: copper || 'stable',
    oil: oil || 'stable',
    gold: gold || 'stable',
    creditSpread: creditSpread || 'stable'
  };
}

// ============================================================================
// 纯债 F1 ctx 装配
// ============================================================================

/**
 * @param {Object} data
 * @param {number} data.price — 国债ETF当前价
 * @param {number} data.weeklyMA20 — 周线20MA
 * @param {number} data.monthlyMA60 — 月线近似MA
 * @param {Object} [data.weeklyBollinger] — 周线布林带
 * @param {number|null} data.yield10Y — 10年期国债收益率(%)
 * @param {number|null} [data.yield10YChange] — 近5日变化(bp)
 * @param {'upper'|'middle'|'lower'|undefined} data.monthlyPosition — 月K位置
 * @returns {Object} 完整的 classifyBondF1 ctx
 */
export function assembleBondF1Context(data) {
  const { price, weeklyMA20, monthlyMA60, weeklyBollinger, yield10Y, yield10YChange, monthlyPosition } = data || {};
  return {
    price: price ?? 0,
    weeklyMA20: weeklyMA20 ?? 0,
    monthlyMA60: monthlyMA60 ?? 0,
    weeklyBollinger: weeklyBollinger || null,
    yield10Y: yield10Y != null ? yield10Y : null,
    yield10YChange: yield10YChange != null ? yield10YChange : null,
    monthlyPosition: monthlyPosition || undefined
  };
}

// ============================================================================
// 纯债 F2 — 股债跷跷板与日内流动性 ctx 装配
// ============================================================================

/**
 * @param {Object} data
 * @param {number} [data.stockChange] — A股当日涨跌幅(%)
 * @param {number} [data.bondETFChange] — 国债ETF当日涨跌幅(%)
 * @param {number} [data.VR] — 全市场量比
 * @param {string} [data.creditSpreadDirection] — 信用利差方向
 * @returns {Object} 完整的 classifyBondF2 ctx
 */
export function assembleBondF2Context(data) {
  const { stockChange, bondETFChange, VR, creditSpreadDirection } = data || {};
  return {
    stockChange: stockChange ?? 0,
    bondETFChange: bondETFChange ?? 0,
    VR: VR ?? 1.0,
    creditSpreadDirection: creditSpreadDirection || 'stable'
  };
}
