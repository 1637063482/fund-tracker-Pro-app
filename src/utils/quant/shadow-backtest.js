/**
 * Phase 3 — 去LLM纯JS"影子回测引擎"
 *
 * 北极星计划核心：回答"JS决策树规则本身在完整市场周期中的命中率"
 *
 * 设计原则：
 * 1. 纯函数，无副作用，可单元测试
 * 2. 严格按交易日顺序滚动模拟（动量修正 + 滞回锁定需要马尔可夫链式状态）
 * 3. 只使用 JS baseScore（scoreRange中点），不引入 LLM ±1 微调
 * 4. 输出与 store_scoring_snapshot schema 兼容，可复用 backtest.js 的 computeBacktest
 *
 * 与现有 backtest.js 的关系：
 *   - backtest.js: 消费 LLM 在实时对话中产生的 scoreHistory
 *   - shadow-backtest.js: 从历史数据自行产出 shadowScoreHistory，再喂给 backtest.js
 *
 * 数据缺口处理：
 *   - 某因子所需数据不存在 → 该因子取 neutral 值（不参与总分）
 *   - 在结果中标记 gap 区间
 */

import { classifyF1a, classifyF1b, classifyF2, classifyF4,
         classifyBondF1, classifyBondF2, calcVRAndIntercept,
         classifyF1a_v2, classifyF1b_v2, classifyF2_v2, classifyF4_v2, compositeScore_v2 } from './scoring-tree.js';
import { assembleF1aContext, assembleF1bContext, assembleF2Context, assembleF4Context, assembleBondF1Context, assembleBondF2Context } from './context-builder.js';

// ============================================================================
// 动量修正（纯确定性规则，来自 System Prompt 步骤2.5）
// ============================================================================

/**
 * 权益动量修正 (±10)
 * 规则来自 system prompt 步骤2.5，完全去 LLM 化
 *
 * @param {number} rawScore — 本次原始总分（动修前）
 * @param {number|null} priorRawScore — 前一次原始总分（null=无记录）
 * @param {Object} marketCtx — 当日市场数据
 * @param {number} marketCtx.price — 收盘价
 * @param {number} marketCtx.dailyMA20 — 20日线
 * @param {number|null} marketCtx.bollingerLower — 布林下轨
 * @param {number|null} marketCtx.rsi — RSI(14)
 * @param {boolean} [marketCtx.volumeContracting] — 缩量（今日量 < 5日均量*0.8）
 * @returns {{ momentum: number, rule: string }}
 */
export function applyEquityMomentumCorrection(rawScore, priorRawScore, marketCtx) {
  const { price, dailyMA20, bollingerLower, rsi, volumeContracting } = marketCtx || {};

  // 规则①（需要前次分）：线性确认 — 权益分升≥5且上证刚站上20日线(乖离率<3%) → +8
  if (priorRawScore != null) {
    const scoreDelta = rawScore - priorRawScore;
    if (scoreDelta >= 5 && dailyMA20 > 0) {
      const deviationPct = ((price - dailyMA20) / dailyMA20) * 100;
      if (deviationPct >= 0 && deviationPct < 3) {
        return { momentum: 8, rule: '①线性确认：分升≥5且站上20日线(乖离率<3%)' };
      }
    }
  }

  // 规则②：均值回归(超买抑制) — 上证偏离20日线向上>5% → -5
  if (dailyMA20 > 0) {
    const deviationPct = ((price - dailyMA20) / dailyMA20) * 100;
    if (deviationPct > 5) {
      return { momentum: -5, rule: '②超买抑制：偏离20日线>' + deviationPct.toFixed(1) + '%' };
    }
  }

  // 规则③：均值回归(超卖提振) — 跌破布林下轨且RSI<25 → +5
  if (bollingerLower != null && price <= bollingerLower && rsi != null && rsi < 25) {
    return { momentum: 5, rule: '③超卖提振：跌破布林下轨+RSI<' + rsi.toFixed(0) };
  }

  // 规则④：均值回归(深跌企稳) — 偏离20日线<-8%且缩量 → +5
  if (dailyMA20 > 0) {
    const deviationPct = ((price - dailyMA20) / dailyMA20) * 100;
    if (deviationPct < -8 && volumeContracting) {
      return { momentum: 5, rule: '④深跌企稳：偏离20日线' + deviationPct.toFixed(1) + '%且缩量' };
    }
  }

  return { momentum: 0, rule: '⑤其余：无修正' };
}

/**
 * 纯债动量修正 (±10)
 * @returns {{ momentum: number, rule: string }}
 */
export function applyBondMomentumCorrection(rawScore, priorRawScore, bondPrice, bondMA20) {
  if (priorRawScore == null) return { momentum: 0, rule: '首次打分，无修正' };

  const scoreDelta = rawScore - priorRawScore;

  // 纯债分升≥8且站上20日线 → +10
  if (scoreDelta >= 8 && bondMA20 > 0 && bondPrice >= bondMA20) {
    return { momentum: 10, rule: '纯债升≥8且ETF站上20日线' };
  }

  // 纯债分降≥8且跌破20日线 → -10
  if (scoreDelta <= -8 && bondMA20 > 0 && bondPrice < bondMA20) {
    return { momentum: -10, rule: '纯债降≥8且ETF跌破20日线' };
  }

  return { momentum: 0, rule: '纯债无修正' };
}

// ============================================================================
// CIO 滞回锁定（确定性状态机）
// ============================================================================

/**
 * CIO zone 映射（决策边界在 30 和 40 之间）
 * 简化为三档：<35=防御型(降区)  35-55=持有型  55>=攻击型(升区)
 *
 * @param {number} score — 动修后最终分
 * @returns {'defensive'|'hold'|'aggressive'}
 */
export function classifyZone(score) {
  if (score < 35) return 'defensive';
  if (score >= 55) return 'aggressive';
  return 'hold';
}

/**
 * 滞回锁定
 * 规则来自 system prompt 步骤三
 *
 * @param {number} currentScore — 动修后当前分
 * @param {Object|null} priorState — 前一次状态
 * @param {number} priorState.score — 前一次得分
 * @param {string} priorState.zone — 前一次zone
 * @param {boolean} priorState.hysteresis — 前一次滞回标志
 * @returns {{ zone: string, hysteresis: boolean, zoneChanged: boolean }}
 */
export function applyHysteresis(currentScore, priorState) {
  if (!priorState) {
    return { zone: classifyZone(currentScore), hysteresis: false, zoneChanged: false };
  }

  const scoreDelta = currentScore - priorState.score;
  const currentZone = classifyZone(currentScore);
  const priorZone = classifyZone(priorState.score);

  // 规则①：±5去抖 — 变动<±5分 → 维持上次action，hysteresis=true（仅当跨越了边界时）
  if (Math.abs(scoreDelta) < 5) {
    const crossedBoundary = currentZone !== priorZone;
    // 跨越边界但被去抖拦住 → hysteresis=true
    // 同zone没跨边界 → hysteresis=false
    return {
      zone: priorZone,
      hysteresis: crossedBoundary,
      zoneChanged: false
    };
  }

  // 规则②：跨区换挡 — 变动≥±5分，正常切换
  return {
    zone: currentZone,
    hysteresis: false,
    zoneChanged: currentZone !== priorZone
  };
}

// ============================================================================
// F3 量价验证 — 从原始数据计算 VR 并调用 scoring tree
// ============================================================================

/**
 * 从日K线估算 F3 所需上下文
 * @param {Object} klineData — 日K线数据
 * @param {number} klineData.close
 * @param {number} klineData.open
 * @param {number} klineData.volume
 * @param {Object[]} recentBars — 近N根日K线
 * @returns {Object} F3 ctx
 */
export function estimateF3Context(klineData, recentBars, priorTurnovers) {
  // 估算成交额（亿元）：成交量 * 均价 / 1e8
  const avgPrice = (klineData.open + klineData.close) / 2;
  const turnoverYi = klineData.volume > 0 ? (klineData.volume * avgPrice) / 1e8 : 0;

  // 近20日成交额序列（先填 priorTurnovers，再补充当前值）
  const recentTurnovers = [...(priorTurnovers || [])];
  if (turnoverYi > 0) {
    recentTurnovers.unshift(turnoverYi);
    if (recentTurnovers.length > 20) recentTurnovers.length = 20;
  }

  // 涨跌家数无法从历史 K 线获取，使用空值（calcVRAndIntercept 会用默认值）
  return {
    todayTurnoverYi: turnoverYi,
    recentTurnovers,
    upCount: 0,
    downCount: 0,
    indexChanges: {},
    microstructureSignal: '',  // 默认为空，不触发熔断
    isEarlySession: false,
    f4Score: 0
  };
}

// ============================================================================
// 单日权益评分模拟（核心纯函数）
// ============================================================================

const NEUTRAL_SCORES = { F1a: 10, F1b: 7, F2: 12, F3: 12, F4: 7 };
const MAX_RAW = 100;

/**
 * 对单个历史交易日执行完整权益评分模拟
 *
 * @param {Object} dayData — 该交易日所需全部数据
 * @param {Object[]} dayData.dailyBars — 截至该日的日K线（至少25根）
 * @param {Object} [dayData.weeklyIndicators] — 截至该日的周线指标
 * @param {Object} [dayData.monthlyBars] — 月K线（至少6根）
 * @param {number} [dayData.pePercentile] — PE分位
 * @param {boolean} [dayData.volumeContracting] — 缩量
 * @param {Object} [dayData.crossAsset] — F4 跨资产数据
 * @param {Object} [dayData.bondData] — 债券数据
 * @param {Object|null} priorState — 前一次评分状态
 * @returns {Object} 评分结果
 */
export function simulateEquityScore(dayData, priorState) {
  const { dailyBars, weeklyIndicators, monthlyBars, pePercentile,
          volumeContracting, crossAsset, bondData } = dayData || {};

  const hasDailyBars = dailyBars && dailyBars.length >= 20;
  const closes = hasDailyBars ? dailyBars.map(b => b.close) : [];
  const price = hasDailyBars ? closes[closes.length - 1] : 0;

  // ── F1a 评分（需要日K线） ──
  let F1a = NEUTRAL_SCORES.F1a;
  let f1aRaw = null;
  if (hasDailyBars && weeklyIndicators) {
    try {
      const ctx = assembleF1aContext({ dailyBars, weeklyIndicators, monthlyBars, pePercentile });
      const result = classifyF1a(ctx);
      f1aRaw = result;
      F1a = result.baseScore;
    } catch(e) {
      // 回退到 neutral
    }
  }

  // ── F1b 评分（双创，需创业板/科创50数据） ──
  let F1b = NEUTRAL_SCORES.F1b;
  let f1bRaw = null;
  if (hasDailyBars && dayData.cybBars && dayData.cybBars.length >= 20) {
    try {
      const cybCloses = dayData.cybBars.map(b => b.close);
      const cybPrice = cybCloses[cybCloses.length - 1];
      const shCloses = closes;
      const shDir = shCloses[shCloses.length - 1] > shCloses[shCloses.length - 5] ? 'up' : 'down';
      const cybDir = cybCloses[cybCloses.length - 1] > cybCloses[cybCloses.length - 5] ? 'up' : 'down';
      const synchWithSH = shDir === cybDir;

      const ctx = assembleF1bContext({
        dailyBars: dayData.cybBars,
        weeklyIndicators: dayData.cybWeeklyIndicators,
        dailyTopDivergence: false,
        synchWithSH,
        correlationWithSH: dayData.correlationWithSH ?? null
      });
      const result = classifyF1b(ctx);
      f1bRaw = result;
      F1b = result.baseScore;
    } catch(e) {
      // 回退到 neutral
    }
  }

  // ── F2 评分（微观反转） ──
    // ── F2 评分（微观反转 — 使用 data-loader 预计算信号）──
  let F2 = NEUTRAL_SCORES.F2;
  let f2Raw = null;
  if (hasDailyBars) {
    try {
      const ctx = assembleF2Context({
        dailyBars,
        deviation20d: dayData.deviation20d,
        deviation60d: dayData.deviation60d,
        isChuangYe: dayData.isChuangYe || false,
        touchBollLower: dayData.touchBollLower || false,
        consecutiveDownDays: dayData.consecutiveDownDays || 0,
        deepV: dayData.deepV || false,
        volumeUp: dayData.volumeUp || false,
        intradayStable: dayData.intradayStable || false,
        declineNarrowing: dayData.declineNarrowing,
        amplitude: dayData.amplitude || 0,
        topPattern: dayData.topPattern || false,
        rsiBottomDivergence: dayData.rsiBottomDivergence || false,
        bollLowerRSILow: dayData.bollLowerRSILow || false
      });
      const result = classifyF2(ctx);
      f2Raw = result;
      F2 = result.baseScore;
    } catch(e) {
      // fallback to neutral
    }
  }

// ── F3 量价验证 ──
  let F3 = NEUTRAL_SCORES.F3;
  let f3Raw = null;
  if (hasDailyBars && dayData.priorTurnovers) {
    try {
      const latestBar = dailyBars[dailyBars.length - 1];
      const f3Ctx = estimateF3Context(latestBar, dailyBars, dayData.priorTurnovers);
      const result = calcVRAndIntercept(f3Ctx);
      f3Raw = result;
      F3 = typeof result.score === 'number' ? result.score : NEUTRAL_SCORES.F3;
    } catch(e) {
      // 回退到 neutral
    }
  }

  // ── F4 跨资产确认 ──
  let F4 = NEUTRAL_SCORES.F4;
  let f4Raw = null;
  if (crossAsset) {
    try {
      const ctx = assembleF4Context(crossAsset);
      const result = classifyF4(ctx);
      f4Raw = result;
      F4 = result.baseScore;
    } catch(e) {
      // 回退到 neutral
    }
  }

  // ── 总分合成 ──
  const rawScore = F1a + F1b + F2 + F3 + F4;
  const rawScoreClamped = Math.min(Math.max(rawScore, 0), MAX_RAW);

  // ── 动量修正 ──
  const priorRaw = priorState?.rawScore ?? null;
  const dailyMA20 = hasDailyBars && closes.length >= 20
    ? closes.slice(-20).reduce((a, b) => a + b, 0) / 20
    : 0;
  const bollingerLower = weeklyIndicators?.bollinger?.lower
    ? parseFloat(weeklyIndicators.bollinger.lower) : null;
  const rsi = weeklyIndicators?.rsi?.rsi ?? null;

  const { momentum, rule: momentumRule } = applyEquityMomentumCorrection(rawScoreClamped, priorRaw, {
    price, dailyMA20, bollingerLower, rsi, volumeContracting
  });

  const afterMomentum = Math.min(Math.max(rawScoreClamped + momentum, 0), MAX_RAW);

  // ── 滞回锁定 ──
  const priorHysteresisState = priorState ? {
    score: priorState.afterMomentum,
    zone: priorState.zone,
    hysteresis: priorState.hysteresis
  } : null;
  const hysteresisResult = applyHysteresis(afterMomentum, priorHysteresisState);

  // ── 确定 verdict ──
  const verdict = determineVerdict(afterMomentum, hysteresisResult, F1a);

  return {
    date: dayData.date,
    equity: {
      F1a, F1b, F2, F3, F4,
      totalRaw: rawScoreClamped,
      momentum,
      final: afterMomentum,
      verdict: verdict.action,
      rawFactors: { f1aRaw, f1bRaw, f2Raw, f3Raw, f4Raw }
    },
    state: {
      rawScore: rawScoreClamped,
      afterMomentum,
      zone: hysteresisResult.zone,
      hysteresis: hysteresisResult.hysteresis,
      zoneChanged: hysteresisResult.zoneChanged,
      momentumRule
    }
  };
}

// ============================================================================
// Verdict 判定（CIO 矩阵简化版）
// ============================================================================

/**
 * @param {number} score — 动修后最终分
 * @param {Object} hysteresis — applyHysteresis 输出
 * @param {number} f1a — F1a 基础分（用于全局否决检查）
 * @returns {{ action: string, zone: string }}
 */
export function determineVerdict(score, hysteresis, f1a) {
  const zone = hysteresis.zone || classifyZone(score);

  // 全局否决：F1a<4（与 system prompt 一致）
  if (f1a < 4) {
    return { action: 'WATCH_GRID', zone };
  }

  if (zone === 'defensive') {
    return { action: 'HOLD_STRATEGY', zone };
  }
  if (zone === 'aggressive') {
    return { action: 'BUY_STRATEGY', zone };
  }
  return { action: 'HOLD_STRATEGY', zone };
}

// ============================================================================
// 全区间滚动模拟
// ============================================================================

/**
 * 对指定日期区间执行完整滚动回测
 *
 * @param {Object[]} dailyData — 按日期升序排列的每日数据数组
 * @param {Function} dailyData[n].getData(date) — 返回该日所有数据（lazy loading）
 * @param {Object} [options]
 * @param {string} [options.startDate] — 起始日期（ISO格式）
 * @param {string} [options.endDate] — 结束日期
 * @param {number} [options.minBars=25] — 预热期（最少日K线数）
 * @param {boolean} [options.verbose=false] — 详细日志
 * @returns {{ shadowScoreHistory: Object[], summary: Object }}
 */
export function runShadowBacktest(dailyData, options = {}) {
  const { startDate, endDate, minBars = 25, verbose = false } = options;

  // 过滤日期范围
  const filtered = dailyData.filter(d => {
    if (startDate && d.date < startDate) return false;
    if (endDate && d.date > endDate) return false;
    return true;
  }).sort((a, b) => a.date.localeCompare(b.date));

  if (filtered.length === 0) {
    return { shadowScoreHistory: [], summary: { totalDays: 0, message: '无数据' } };
  }

  const shadowScoreHistory = [];
  let priorState = null;
  let warmupCount = 0;
  let scoredCount = 0;

  for (const day of filtered) {
    const hasWarmup = day.dailyBars && day.dailyBars.length >= minBars;
    if (!hasWarmup) {
      warmupCount++;
      if (verbose) console.log(`[${day.date}] 预热中（日K线不足${minBars}根）`);
      continue;
    }

    const result = simulateEquityScore(day, priorState);
    shadowScoreHistory.push({
      date: result.date,
      equity: {
        final: result.equity.final,
        verdict: result.equity.verdict,
        F1a: result.equity.F1a,
        F1b: result.equity.F1b,
        F2: result.equity.F2,
        F3: result.equity.F3,
        F4: result.equity.F4,
        momentum: result.equity.momentum,
        totalRaw: result.equity.totalRaw
      }
    });

    priorState = result.state;
    scoredCount++;

    if (verbose && scoredCount % 100 === 0) {
      console.log(`[${day.date}] 已评分 ${scoredCount} 日`);
    }
  }

  return {
    shadowScoreHistory,
    summary: {
      totalDays: filtered.length,
      warmupDays: warmupCount,
      scoredDays: scoredCount,
      startDate: filtered[0]?.date,
      endDate: filtered[filtered.length - 1]?.date,
      zoneDistribution: summarizeZones(shadowScoreHistory)
    }
  };
}

function summarizeZones(history) {
  const zones = {};
  for (const h of history) {
    const z = h.equity.final < 35 ? 'defensive' : h.equity.final >= 55 ? 'aggressive' : 'hold';
    zones[z] = (zones[z] || 0) + 1;
  }
  return zones;
}

// ============================================================================
// Bond 评分模拟（简化版，后续扩展）
// ============================================================================

/**
 * @param {Object} dayData — 该日债券相关数据
 * @param {Object|null} priorState
 * @returns {Object}
 */
export function simulateBondScore(dayData, priorState) {
  const { price, weeklyMA20, monthlyMA60, weeklyBollinger, yield10Y, yield10YChange,
          monthlyPosition, stockChange, bondETFChange, VR, creditSpreadDirection } = dayData || {};

  // F1
  const f1Ctx = assembleBondF1Context({ price, weeklyMA20, monthlyMA60, weeklyBollinger, yield10Y, yield10YChange, monthlyPosition });
  const f1Result = classifyBondF1(f1Ctx);
  const f1Score = f1Result.baseScore;

  // F2
  const f2Ctx = assembleBondF2Context({ stockChange, bondETFChange, VR, creditSpreadDirection });
  const f2Result = classifyBondF2(f2Ctx);
  const f2Score = f2Result.baseScore;

  const rawScore = f1Score + f2Score;
  const rawScoreClamped = Math.min(Math.max(rawScore, 0), 100);

  // 动量修正
  const priorRaw = priorState?.rawScore ?? null;
  const bondMA20 = weeklyMA20 || 0;
  const { momentum } = applyBondMomentumCorrection(rawScoreClamped, priorRaw, price, bondMA20);
  const afterMomentum = Math.min(Math.max(rawScoreClamped + momentum, 0), 100);

  // 滞回锁定
  const priorHysteresis = priorState ? { score: priorState.afterMomentum, zone: priorState.zone, hysteresis: priorState.hysteresis } : null;
  const hysteresisResult = applyHysteresis(afterMomentum, priorHysteresis);

  return {
    date: dayData.date,
    bond: {
      F1: f1Score,
      F2: f2Score,
      totalRaw: rawScoreClamped,
      momentum,
      final: afterMomentum
    },
    state: {
      rawScore: rawScoreClamped,
      afterMomentum,
      zone: hysteresisResult.zone,
      hysteresis: hysteresisResult.hysteresis
    }
  };
}
