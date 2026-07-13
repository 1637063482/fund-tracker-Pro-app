/**
 * Phase 4 — 分市场状态（Regime）分层回测分析
 *
 * 扩展 backtest.js 的 computeBacktest，增加按历史regime分组统计
 * 以及 Wilson 置信区间计算
 *
 * 验收标准（北极星计划）：
 * - 每个regime分段≥60个有效预测样本才允许对该分段下结论
 * - 分档胜率报告需同时给出 Wilson 置信区间
 * - 任何结论必须追溯到 具体regime + 样本量 + 命中率 三元组
 */

import { computeBacktest } from './backtest.js';
import { REGIME_SLICES, findRegime } from './regime-definitions.js';

// ============================================================================
// Wilson 置信区间（用于分档胜率报告）
// ============================================================================

/**
 * Wilson Score 置信区间
 * 用于点估计之外，防止小样本下过度乐观/悲观
 *
 * @param {number} correct — 正确次数
 * @param {number} total — 总次数
 * @param {number} [z=1.96] — z值（1.96≈95%置信度）
 * @returns {{ lower: number, upper: number, center: number, interval: string }}
 */
export function wilsonConfidenceInterval(correct, total, z = 1.96) {
  if (total === 0) return { lower: 0, upper: 1, center: 0, interval: 'N/A' };

  const p = correct / total;
  const denominator = 1 + z * z / total;
  const center = (p + z * z / (2 * total)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total) / denominator;

  return {
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin),
    center,
    interval: `${(center * 100).toFixed(1)}% [${((center - margin) * 100).toFixed(1)}%-${((center + margin) * 100).toFixed(1)}%]`
  };
}

// ============================================================================
// Regime 分组回测
// ============================================================================

/**
 * 按市场状态分组运行回测
 *
 * @param {Object[]} shadowScoreHistory — Phase 3 输出的影子评分历史
 * @param {Object} marketData — 多指数行情数据 { date: { shClose, cybClose, szClose } }
 * @param {number[]} forwardHorizons — 验证窗口 [1, 3, 5, 10, 20]
 * @param {Object} [options]
 * @param {boolean} [options.useRegimeFilter=true] — 是否按regime过滤
 * @param {number} [options.minSamplesPerRegime=60] — 最低样本要求
 * @returns {Object} — { byRegime, overall, regimeEffectiveness }
 */
export function computeRegimeBacktest(shadowScoreHistory, marketData, forwardHorizons = [1, 3], options = {}) {
  const { useRegimeFilter = true, minSamplesPerRegime = 60 } = options;

  if (!shadowScoreHistory || shadowScoreHistory.length === 0) {
    return { error: '评分历史为空' };
  }

  // 1. 将评分快照按 regime 分类
  const regimeGroups = {};
  const unlabeledScores = [];

  for (const snap of shadowScoreHistory) {
    const regime = useRegimeFilter ? findRegime(snap.date) : null;
    if (regime) {
      if (!regimeGroups[regime.id]) regimeGroups[regime.id] = { slice: regime, scores: [] };
      regimeGroups[regime.id].scores.push(snap);
    } else {
      unlabeledScores.push(snap);
    }
  }

  // 2. 对每个 regime 运行回测
  const byRegime = {};
  const regimeEffectiveness = {};

  for (const [regimeId, group] of Object.entries(regimeGroups)) {
    if (group.scores.length < minSamplesPerRegime) {
      byRegime[regimeId] = {
        slice: group.slice,
        sampleCount: group.scores.length,
        status: `样本不足（${group.scores.length}/${minSamplesPerRegime}），无法下结论`
      };
      regimeEffectiveness[regimeId] = null;
      continue;
    }

    const result = computeBacktest(group.scores, marketData, forwardHorizons);
    const accuracy = result.overview?.directionAccuracy;
    const totalPreds = result.overview?.totalPredictions || 0;
    const correctDirs = result.overview?.correctDirections || 0;

    // Wilson 置信区间
    const wilson = wilsonConfidenceInterval(correctDirs, totalPreds);

    byRegime[regimeId] = {
      slice: group.slice,
      sampleCount: group.scores.length,
      totalPredictions: totalPreds,
      correctDirections: correctDirs,
      accuracy,
      wilsonConfidence: wilson,
      byHorizon: result.byHorizon || {},
      byCIOOutcome: result.byCIOOutcome || {},
      byFactorDominance: result.byFactorDominance || {},
      calibration: result.calibration || {},
      rawResult: result
    };

    // 效力判断
    regimeEffectiveness[regimeId] = evaluateRegimeEffectiveness(
      regimeId, totalPreds, correctDirs, wilson
    );
  }

  // 3. 全量整体回测作为 baseline
  const overall = computeBacktest(shadowScoreHistory, marketData, forwardHorizons);

  return {
    byRegime,
    overall,
    regimeEffectiveness,
    totalScores: shadowScoreHistory.length,
    unlabeledCount: unlabeledScores.length,
    forwardHorizons,
    generatedAt: new Date().toISOString()
  };
}

// ============================================================================
// 效力评估
// ============================================================================

/**
 * 评估因子/规则在某个regime下的预测效力
 *
 * @param {string} regimeId
 * @param {number} totalPreds
 * @param {number} correctDirs
 * @param {Object} wilson — wilsonConfidenceInterval 输出
 * @returns {Object}
 */
function evaluateRegimeEffectiveness(regimeId, totalPreds, correctDirs, wilson) {
  const p = totalPreds > 0 ? correctDirs / totalPreds : 0;
  const significant50 = totalPreds >= 30 && p > 0.5
    ? zTestProportion(correctDirs, totalPreds, 0.5)
    : false;

  return {
    accuracy: p,
    significantAbove50: significant50,
    wilsonLower: wilson.lower,
    wilsonUpper: wilson.upper,
    verdict: significant50
      ? `命中率显著>50%`
      : totalPreds < 30
        ? '样本过少，无法判定'
        : '命中率未显著超出随机水平'
  };
}

/**
 * 单样本比例 z 检验（H0: p = 0.5）
 * @param {number} correct
 * @param {number} total
 * @param {number} nullHypothesis — 零假设比例（默认0.5）
 * @returns {boolean} — 是否显著
 */
function zTestProportion(correct, total, nullHypothesis = 0.5) {
  if (total === 0) return false;
  const p = correct / total;
  const se = Math.sqrt(nullHypothesis * (1 - nullHypothesis) / total);
  if (se === 0) return false;
  const z = (p - nullHypothesis) / se;
  // 单侧检验，z > 1.645 表示显著（α=0.05）
  return z > 1.645;
}

// ============================================================================
// 逐因子诊断报告
// ============================================================================

/**
 * 对于特定 regime 段，输出逐因子的命中率诊断
 *
 * @param {Object} regimeResult — computeRegimeBacktest 输出的单个regime结果
 * @returns {Object[]} — 每条规则一条记录
 */
export function diagnoseFactors(regimeResult) {
  if (!regimeResult || regimeResult.status) return [];

  const diagnoses = [];
  const byFD = regimeResult.byFactorDominance || {};

  for (const [dominant, stats] of Object.entries(byFD)) {
    if (!stats || stats.total === 0) continue;

    const correct = stats.correct || 0;
    const total = stats.total;
    const p = correct / total;
    const wilson = wilsonConfidenceInterval(correct, total);

    diagnoses.push({
      factor: dominant,
      label: factorLabel(dominant),
      total,
      correct,
      accuracy: p,
      wilsonInterval: wilson.interval,
      significant50: total >= 30 ? zTestProportion(correct, total, 0.5) : false
    });
  }

  return diagnoses.sort((a, b) => b.accuracy - a.accuracy);
}

function factorLabel(dominant) {
  const labels = {
    'F1a_dominant': 'F1a 上证宏观赔率',
    'F1b_dominant': 'F1b 双创风格校验',
    'F3_dominant':  'F3 量价验证',
    'F4_dominant':  'F4 跨资产确认',
    'mixed':        '均衡/无主导'
  };
  return labels[dominant] || dominant;
}

// ============================================================================
// 阈值转换辅助：绝对值 → 滚动分位数
// ============================================================================

/**
 * 计算历史成交额阈值的滚动分位数
 *
 * 北极星计划 Phase 4.4：将 calcVRAndIntercept 中的硬编码成交额阈值
 * （25000亿/15000亿/5000亿）改造为滚动N年分位数
 *
 * @param {number[]} turnoverHistory — 按日期升序排列的成交额序列
 * @param {number} dateIndexOrLength — 截止到当前交易日
 * @param {number} years — 滚动窗口年数（默认3年≈750个交易日）
 * @returns {{ p95: number, p90: number, p50: number, p10: number }}
 */
export function computeRollingTurnoverThresholds(turnoverHistory, dateIndexOrLength, years = 3) {
  const windowDays = years * 250; // 约 250 个交易日/年
  const endIdx = Math.min(
    typeof dateIndexOrLength === 'number' ? dateIndexOrLength : turnoverHistory.length,
    turnoverHistory.length
  );
  const startIdx = Math.max(0, endIdx - windowDays);
  const windowData = turnoverHistory.slice(startIdx, endIdx).filter(v => v > 0);

  if (windowData.length < 20) {
    // 数据不足，回退到硬编码默认值
    return { p95: 25000, p90: 15000, p50: 8000, p10: 5000 };
  }

  const sorted = [...windowData].sort((a, b) => a - b);
  const len = sorted.length;

  return {
    p95: sorted[Math.floor(len * 0.95)],
    p90: sorted[Math.floor(len * 0.90)],
    p50: sorted[Math.floor(len * 0.50)],
    p10: sorted[Math.floor(len * 0.10)]
  };
}

// ============================================================================
// 报告生成
// ============================================================================

/**
 * 生成《因子历史有效性诊断报告》文本
 *
 * @param {Object} regimeResult — computeRegimeBacktest 的输出
 * @returns {string}
 */
export function formatRegimeReport(regimeResult) {
  if (regimeResult.error) return regimeResult.error;

  const lines = [];
  lines.push('# 因子历史有效性诊断报告');
  lines.push(`生成时间: ${regimeResult.generatedAt || new Date().toISOString()}`);
  lines.push(`总评分快照数: ${regimeResult.totalScores}`);
  lines.push('');

  const byRegime = regimeResult.byRegime || {};
  for (const [regimeId, result] of Object.entries(byRegime)) {
    const label = result.slice?.label || regimeId;
    lines.push(`---`);
    lines.push(`## ${label} (${result.slice?.startDate} ~ ${result.slice?.endDate})`);
    lines.push(`类型: ${result.slice?.type || 'unknown'}`);

    if (result.status) {
      lines.push(`⚠️ ${result.status}`);
      lines.push('');
      continue;
    }

    const eff = (regimeResult.regimeEffectiveness || {})[regimeId];
    lines.push(`评分快照: ${result.sampleCount} 个`);
    lines.push(`有效预测: ${result.totalPredictions} 个`);
    lines.push(`方向命中率: ${result.accuracy || 'N/A'}`);
    lines.push(`Wilson 95%置信区间: ${result.wilsonConfidence?.interval || 'N/A'}`);

    if (eff) {
      lines.push(`效力判定: ${eff.verdict}`);
    }

    // 逐因子诊断
    const diagnoses = diagnoseFactors(result);
    if (diagnoses.length > 0) {
      lines.push('');
      lines.push('### 因子主导性命中率');
      lines.push('| 因子 | 样本量 | 命中率 | Wilson区间 | 显著>50% |');
      lines.push('|------|--------|--------|------------|----------|');
      for (const d of diagnoses) {
        lines.push(`| ${d.label} | ${d.total} | ${(d.accuracy * 100).toFixed(1)}% | ${d.wilsonInterval} | ${d.significant50 ? '✅' : '❌'} |`);
      }
    }
    lines.push('');
  }

  // 整体 summary
  if (regimeResult.overall) {
    lines.push('## 全周期整体统计');
    lines.push(`方向命中率: ${regimeResult.overall.overview?.directionAccuracy || 'N/A'}`);
    const totalPreds = regimeResult.overall.overview?.totalPredictions || 0;
    const correctDirs = regimeResult.overall.overview?.correctDirections || 0;
    if (totalPreds > 0) {
      const w = wilsonConfidenceInterval(correctDirs, totalPreds);
      lines.push(`Wilson 95%置信区间: ${w.interval}`);
    }
  }

  return lines.join('\n');
}
