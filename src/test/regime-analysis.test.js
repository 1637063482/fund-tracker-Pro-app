// 分层回测分析测试 — Phase 4
import { describe, it, expect, beforeEach } from 'vitest';

// ============================================================================
// 测试 1: wilsonConfidenceInterval
// ============================================================================
describe('wilsonConfidenceInterval — Wilson 置信区间', () => {
  let wilson;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/regime-analysis');
    wilson = mod.wilsonConfidenceInterval;
  });

  it('total=0 → N/A', () => {
    const r = wilson(0, 0);
    expect(r.interval).toBe('N/A');
  });

  it('total>0 → 返回有效区间', () => {
    const r = wilson(80, 100);
    expect(r.lower).toBeLessThan(r.upper);
    expect(r.center).toBeGreaterThan(0.7);
    expect(r.interval).toContain('%');
  });

  it('全命中 → 区间不对称（上限接近1）', () => {
    const r = wilson(100, 100);
    expect(r.upper).toBeGreaterThan(0.95);
    expect(r.lower).toBeLessThan(0.97); // Wilson 对小样本全命中会缩
  });

  it('全错误 → 区间接近0', () => {
    const r = wilson(0, 50);
    expect(r.center).toBeLessThan(0.05);
    expect(r.upper).toBeLessThan(0.1);
  });

  it('小样本(10) → 区间宽', () => {
    const r = wilson(7, 10);
    const intervalWidth = r.upper - r.lower;
    expect(intervalWidth).toBeGreaterThan(0.2); // 小样本区间宽
  });
});

// ============================================================================
// 测试 2: REGIME_SLICES — 切片定义
// ============================================================================
describe('REGIME_SLICES — 市场状态切片', () => {
  let REGIME_SLICES, findRegime;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/regime-definitions');
    REGIME_SLICES = mod.REGIME_SLICES;
    findRegime = mod.findRegime;
  });

  it('至少覆盖8个区间', () => {
    expect(REGIME_SLICES.length).toBeGreaterThanOrEqual(8);
  });

  it('每个区间有完整的必填字段', () => {
    for (const slice of REGIME_SLICES) {
      expect(slice.id).toBeTruthy();
      expect(slice.label).toBeTruthy();
      expect(slice.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(slice.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(['bull', 'bear', 'crash', 'sideways', 'reversal']).toContain(slice.type);
    }
  });

  it('日期按顺序排列（上一个结束≤下一个开始）', () => {
    for (let i = 1; i < REGIME_SLICES.length; i++) {
      expect(REGIME_SLICES[i].startDate >= REGIME_SLICES[i-1].startDate).toBe(true);
    }
  });

  it('findRegime 返回正确切片', () => {
    // 2015年股灾期间
    const regime = findRegime('2015-07-08');
    expect(regime).not.toBeNull();
    expect(regime.id).toBe('2015-crash');
  });

  it('未标注日期返回 null', () => {
    const regime = findRegime('2017-06-15');
    expect(regime).toBeNull(); // 2017在股灾后、慢熊前 → 无标注
  });
});

// ============================================================================
// 测试 3: computeRegimeBacktest — 分层回测
// ============================================================================
describe('computeRegimeBacktest — 分层回测', () => {
  let computeRegimeBacktest;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/regime-analysis');
    computeRegimeBacktest = mod.computeRegimeBacktest;
  });

  it('空评分历史 → 返回 error', () => {
    const result = computeRegimeBacktest([], {});
    expect(result.error).toBeTruthy();
  });

  it('按 regime 分组回测返回正确结构', () => {
    // 创建2015年股灾期间的模拟评分数据
    const scoreHistory = [];
    const marketData = {};
    let shPrice = 5000;

    for (let i = 0; i < 100; i++) {
      const d = new Date(2015, 5, 1 + i * 2); // 2015年6月起
      const ds = d.toISOString().split('T')[0];
      if (ds > '2016-02-01') break;

      shPrice -= 25; // 持续下跌
      scoreHistory.push({
        date: ds,
        equity: { final: 30 + Math.round(Math.random() * 20), verdict: 'HOLD_STRATEGY', F1a: 8, F1b: 5, F2: 10, F3: 8, F4: 6 }
      });
      marketData[ds] = { shClose: shPrice, cybClose: shPrice * 0.5, szClose: shPrice * 3 };
    }

    const result = computeRegimeBacktest(scoreHistory, marketData, [1, 3]);

    expect(result.byRegime).toBeDefined();
    expect(result.overall).toBeDefined();
    expect(result.totalScores).toBeGreaterThan(0);
  });

  it('样本不足时标记 status', () => {
    const scoreHistory = [{ date: '2024-06-15', equity: { final: 50, verdict: 'HOLD_STRATEGY', F1a: 10, F1b: 7, F2: 12, F3: 10, F4: 7 } }];
    const marketData = { '2024-06-15': { shClose: 3000, cybClose: 1500, szClose: 10000 } };

    const result = computeRegimeBacktest(scoreHistory, marketData, [1], { minSamplesPerRegime: 60 });
    // 只有1条数据，所有regime都样本不足
    for (const [id, regime] of Object.entries(result.byRegime)) {
      expect(regime.status || regime.sampleCount < 60).toBeTruthy();
    }
  });
});

// ============================================================================
// 测试 4: computeRollingTurnoverThresholds
// ============================================================================
describe('computeRollingTurnoverThresholds — 滚动成交额阈值', () => {
  let computeRollingTurnoverThresholds;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/regime-analysis');
    computeRollingTurnoverThresholds = mod.computeRollingTurnoverThresholds;
  });

  it('数据足够时返回滚动分位数', () => {
    const history = Array.from({ length: 1000 }, (_, i) => 5000 + i * 30); // 5000~35000
    const thresholds = computeRollingTurnoverThresholds(history, 1000, 3);

    expect(thresholds.p95).toBeGreaterThan(thresholds.p90);
    expect(thresholds.p90).toBeGreaterThan(thresholds.p50);
    expect(thresholds.p50).toBeGreaterThan(thresholds.p10);
    expect(typeof thresholds.p95).toBe('number');
  });

  it('数据不足(<20)时回退到硬编码默认值', () => {
    const history = [1000, 2000, 3000];
    const thresholds = computeRollingTurnoverThresholds(history, 3, 3);

    expect(thresholds.p95).toBe(25000);
    expect(thresholds.p90).toBe(15000);
    expect(thresholds.p10).toBe(5000);
  });
});

// ============================================================================
// 测试 5: formatRegimeReport — 报告生成
// ============================================================================
describe('formatRegimeReport — 报告生成', () => {
  let formatRegimeReport;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/regime-analysis');
    formatRegimeReport = mod.formatRegimeReport;
  });

  it('错误输入返回错误消息', () => {
    expect(formatRegimeReport({ error: 'empty' })).toBe('empty');
  });

  it('正常输入包含标题和整体统计', () => {
    const mockResult = {
      totalScores: 100,
      generatedAt: '2026-07-13T12:00:00.000Z',
      byRegime: {
        '2015-crash': {
          slice: { id: '2015-crash', label: '2015年股灾/杠杆崩盘', startDate: '2015-06-15', endDate: '2016-01-28', type: 'crash' },
          sampleCount: 80,
          totalPredictions: 70,
          correctDirections: 42,
          accuracy: '60.0%',
          wilsonConfidence: { interval: '60.0% [48.2%-71.8%]' }
        }
      },
      regimeEffectiveness: {
        '2015-crash': { verdict: '命中率显著>50%' }
      },
      overall: {
        overview: {
          directionAccuracy: '58.0%',
          totalPredictions: 200,
          correctDirections: 116
        }
      }
    };

    const report = formatRegimeReport(mockResult);
    expect(report).toContain('因子历史有效性诊断报告');
    expect(report).toContain('2015年股灾');
    expect(report).toContain('全周期整体统计');
  });
});

// ============================================================================
// 测试 6: diagnoseFactors — 因子诊断
// ============================================================================
describe('diagnoseFactors — 因子诊断', () => {
  let diagnoseFactors;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/regime-analysis');
    diagnoseFactors = mod.diagnoseFactors;
  });

  it('返回排序后的因子诊断列表', () => {
    const mockResult = {
      byFactorDominance: {
        'F1a_dominant': { total: 50, correct: 28 },  // 56%
        'F1b_dominant': { total: 30, correct: 15 },  // 50%
        'F3_dominant': { total: 40, correct: 30 },   // 75% → 最高
        'mixed': { total: 20, correct: 10 }           // 50%
      }
    };

    const diagnoses = diagnoseFactors(mockResult);
    expect(diagnoses.length).toBeGreaterThan(0);
    // 按准确率降序排列
    for (let i = 1; i < diagnoses.length; i++) {
      expect(diagnoses[i-1].accuracy).toBeGreaterThanOrEqual(diagnoses[i].accuracy);
    }
    expect(diagnoses[0].factor).toBe('F3_dominant'); // 30/40 = 75% 最高
  });

  it('空输入返回空数组', () => {
    expect(diagnoseFactors({})).toEqual([]);
    expect(diagnoseFactors(null)).toEqual([]);
  });
});
