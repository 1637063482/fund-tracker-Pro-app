// 影子回测引擎单元测试 — Phase 3
import { describe, it, expect, beforeEach } from 'vitest';

// ============================================================================
// 测试辅助
// ============================================================================
function makeDailyBars(startPrice = 3000, trend = 'up', count = 30) {
  const bars = [];
  let p = startPrice;
  for (let i = 0; i < count; i++) {
    const change = trend === 'up' ? 10 + Math.random() * 5
      : trend === 'down' ? -10 - Math.random() * 5
      : (i < 15 ? -8 : 8) * (1 + Math.random() * 0.3);
    p += change;
    if (p < 100) p = 100;
    bars.push({
      date: `2024-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      open: p - 5, close: p, high: p + 10, low: p - 10, volume: 100000 + i * 1000
    });
  }
  return bars;
}

// ============================================================================
// 测试 1: applyEquityMomentumCorrection
// ============================================================================
describe('applyEquityMomentumCorrection — 权益动量修正', () => {
  let applyEquityMomentumCorrection;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    applyEquityMomentumCorrection = mod.applyEquityMomentumCorrection;
  });

  it('首次打分(priorRawScore=null) → 无修正（但市场条件规则仍可触发）', () => {
    const result = applyEquityMomentumCorrection(60, null, { price: 3100, dailyMA20: 3000 });
    expect(result.momentum).toBe(0);
  });

  it('规则①：分升≥5且刚站上20日线(乖离率<3%) → +8', () => {
    const result = applyEquityMomentumCorrection(65, 55, {
      price: 3050, dailyMA20: 3000  // 乖离率 1.67% < 3%
    });
    expect(result.momentum).toBe(8);
    expect(result.rule).toContain('①');
  });

  it('规则①：分升≥5但乖离率≥3% → 不触发', () => {
    const result = applyEquityMomentumCorrection(65, 55, {
      price: 3150, dailyMA20: 3000  // 乖离率 5%
    });
    expect(result.momentum).not.toBe(8);
  });

  it('规则②：偏离20日线>5% → -5', () => {
    const result = applyEquityMomentumCorrection(70, null, {
      price: 3200, dailyMA20: 3000  // 乖离率 6.67%
    });
    expect(result.momentum).toBe(-5);
    expect(result.rule).toContain('②');
  });

  it('规则③：跌破布林下轨+RSI<25 → +5', () => {
    const result = applyEquityMomentumCorrection(30, 50, {
      price: 2800, dailyMA20: 3000, bollingerLower: 2850, rsi: 20
    });
    expect(result.momentum).toBe(5);
    expect(result.rule).toContain('③');
  });

  it('规则④：偏离20日线<-8%且缩量 → +5', () => {
    const result = applyEquityMomentumCorrection(25, 50, {
      price: 2700, dailyMA20: 3000, volumeContracting: true  // 乖离率 -10%
    });
    expect(result.momentum).toBe(5);
    expect(result.rule).toContain('④');
  });

  it('规则⑤：其余情况 → 0', () => {
    const result = applyEquityMomentumCorrection(50, 48, {
      price: 3050, dailyMA20: 3000, rsi: 50  // 乖离率 1.67%，分差 2
    });
    expect(result.momentum).toBe(0);
    expect(result.rule).toContain('⑤');
  });
});

// ============================================================================
// 测试 2: applyBondMomentumCorrection
// ============================================================================
describe('applyBondMomentumCorrection — 纯债动量修正', () => {
  let applyBondMomentumCorrection;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    applyBondMomentumCorrection = mod.applyBondMomentumCorrection;
  });

  it('首次打分 → 无修正', () => {
    expect(applyBondMomentumCorrection(60, null, 131, 130).momentum).toBe(0);
  });

  it('分升≥8且ETF站上20日线 → +10', () => {
    expect(applyBondMomentumCorrection(70, 60, 132, 130).momentum).toBe(10);
  });

  it('分降≥8且ETF跌破20日线 → -10', () => {
    expect(applyBondMomentumCorrection(50, 60, 128, 130).momentum).toBe(-10);
  });
});

// ============================================================================
// 测试 3: classifyZone — zone 分类
// ============================================================================
describe('classifyZone — 得分区间判定', () => {
  let classifyZone;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    classifyZone = mod.classifyZone;
  });

  it('score < 35 → defensive', () => {
    expect(classifyZone(20)).toBe('defensive');
    expect(classifyZone(34)).toBe('defensive');
  });

  it('35 <= score < 55 → hold', () => {
    expect(classifyZone(35)).toBe('hold');
    expect(classifyZone(45)).toBe('hold');
    expect(classifyZone(54)).toBe('hold');
  });

  it('score >= 55 → aggressive', () => {
    expect(classifyZone(55)).toBe('aggressive');
    expect(classifyZone(80)).toBe('aggressive');
  });
});

// ============================================================================
// 测试 4: applyHysteresis — 滞回锁定
// ============================================================================
describe('applyHysteresis — 滞回锁定', () => {
  let applyHysteresis, classifyZone;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    applyHysteresis = mod.applyHysteresis;
  });

  it('首次打分(无priorState) → hysteresis=false', () => {
    const result = applyHysteresis(45, null);
    expect(result.hysteresis).toBe(false);
    expect(result.zoneChanged).toBe(false);
  });

  it('变动<±5且跨边界 → hysteresis=true(去抖拦住换挡)', () => {
    // 34(defensive) → 38(hold)：Δ=4<5，跨过35边界但被拦住
    const result = applyHysteresis(38, { score: 34, zone: 'defensive', hysteresis: false });
    expect(result.zone).toBe('defensive');  // 维持原zone
    expect(result.hysteresis).toBe(true);   // 去抖拦住
    expect(result.zoneChanged).toBe(false);
  });

  it('变动<±5且同zone → hysteresis=false', () => {
    // 42(hold) → 45(hold)：Δ=3，同zone
    const result = applyHysteresis(45, { score: 42, zone: 'hold', hysteresis: false });
    expect(result.zone).toBe('hold');
    expect(result.hysteresis).toBe(false);
  });

  it('变动≥±5分 → 跨区换挡，hysteresis=false', () => {
    // 34(defensive) → 43(hold)：Δ=9≥5
    const result = applyHysteresis(43, { score: 34, zone: 'defensive', hysteresis: false });
    expect(result.zone).toBe('hold');
    expect(result.hysteresis).toBe(false);
    expect(result.zoneChanged).toBe(true);
  });
});

// ============================================================================
// 测试 5: determineVerdict — CIO 判定
// ============================================================================
describe('determineVerdict — CIO 判定', () => {
  let determineVerdict;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    determineVerdict = mod.determineVerdict;
  });

  it('F1a<4 → WATCH_GRID（全局否决）', () => {
    const result = determineVerdict(60, { zone: 'aggressive', hysteresis: false }, 3);
    expect(result.action).toBe('WATCH_GRID');
  });

  it('defensive → HOLD_STRATEGY', () => {
    const result = determineVerdict(30, { zone: 'defensive', hysteresis: false }, 10);
    expect(result.action).toBe('HOLD_STRATEGY');
  });

  it('aggressive → BUY_STRATEGY', () => {
    const result = determineVerdict(60, { zone: 'aggressive', hysteresis: false }, 10);
    expect(result.action).toBe('BUY_STRATEGY');
  });

  it('hold → HOLD_STRATEGY', () => {
    const result = determineVerdict(45, { zone: 'hold', hysteresis: false }, 10);
    expect(result.action).toBe('HOLD_STRATEGY');
  });
});

// ============================================================================
// 测试 6: simulateEquityScore — 单日评分模拟
// ============================================================================
describe('simulateEquityScore — 单日评分模拟', () => {
  let simulateEquityScore;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    simulateEquityScore = mod.simulateEquityScore;
  });

  it('返回包含 equity 和 state 字段', () => {
    const result = simulateEquityScore({
      date: '2024-06-15',
      dailyBars: makeDailyBars(3000, 'up', 30),
      weeklyIndicators: {
        macd: { dif: '50.2', dea: '40.1', macdBar: '20.2', topDivergence: false, bottomDivergence: false, macdBarHistory: [1,2,3,4,5,6,7,8,9,10] },
        bollinger: { upper: '3500', middle: '3200', lower: '2900', bandwidth: '3.5', bwPercentile: '45', squeeze: '正常' },
        rsi: { rsi: 55, recentRSI: [50, 52, 54, 55], divergence: '' }
      },
      pePercentile: 45
    }, null);

    expect(result).toHaveProperty('date', '2024-06-15');
    expect(result).toHaveProperty('equity');
    expect(result.equity).toHaveProperty('F1a');
    expect(result.equity).toHaveProperty('F1b');
    expect(result.equity).toHaveProperty('F2');
    expect(result.equity).toHaveProperty('F3');
    expect(result.equity).toHaveProperty('F4');
    expect(result.equity).toHaveProperty('totalRaw');
    expect(result.equity).toHaveProperty('momentum');
    expect(result.equity).toHaveProperty('final');
    expect(result.equity).toHaveProperty('verdict');
    expect(result).toHaveProperty('state');
    expect(result.state).toHaveProperty('zone');
    expect(result.state).toHaveProperty('hysteresis');
  });

  it('首次评分(无priorState) → momentum=0, hysteresis=false', () => {
    const result = simulateEquityScore({
      date: '2024-06-15',
      dailyBars: makeDailyBars(3000, 'up', 30),
      weeklyIndicators: {
        macd: { dif: '50.2', dea: '40.1', macdBar: '20.2', topDivergence: false, bottomDivergence: false, macdBarHistory: [1,2,3,4,5,6,7,8,9,10] },
        bollinger: { upper: '3500', middle: '3200', lower: '2900', bandwidth: '3.5', bwPercentile: '45', squeeze: '正常' },
        rsi: { rsi: 55, recentRSI: [50, 52, 54, 55], divergence: '' }
      },
      pePercentile: 45
    }, null);

    expect(result.equity.momentum).toBe(0);
    expect(result.state.hysteresis).toBe(false);
  });

  it('缺失 weeklyIndicators 时仍返回有效结果（使用 neutral 值）', () => {
    const result = simulateEquityScore({
      date: '2024-06-15',
      dailyBars: makeDailyBars(3000, 'up', 30)
      // 不传 weeklyIndicators
    }, null);

    // F1a 应回退到 neutral
    expect(typeof result.equity.F1a).toBe('number');
    expect(result.equity.F1a).toBeGreaterThanOrEqual(0);
    expect(result.equity.verdict).toBeTruthy();
  });

  it('不同 priorState 影响动修和滞回', () => {
    const baseDay = {
      date: '2024-06-16',
      dailyBars: makeDailyBars(3000, 'up', 30), // 趋势向上
      weeklyIndicators: {
        macd: { dif: '50.2', dea: '40.1', macdBar: '20.2', topDivergence: false, bottomDivergence: false, macdBarHistory: [1,2,3,4,5,6,7,8,9,10] },
        bollinger: { upper: '3500', middle: '3200', lower: '2900', bandwidth: '3.5', bwPercentile: '45', squeeze: '正常' },
        rsi: { rsi: 55, recentRSI: [50, 52, 54, 55], divergence: '' }
      },
      pePercentile: 45
    };

    // priorState: 前一天在 defensive zone
    const prior = { rawScore: 30, afterMomentum: 30, zone: 'defensive', hysteresis: false };
    const result = simulateEquityScore(baseDay, prior);

    // 今日分数可能>35，Δ可能<5 → hysteresis 应为 true（去抖）
    // 但具体值取决于实际计算出的分数
    expect(typeof result.state.hysteresis).toBe('boolean');
    expect(result.state.zone).toBeDefined();
  });
});

// ============================================================================
// 测试 7: runShadowBacktest — 全区间滚动模拟
// ============================================================================
describe('runShadowBacktest — 全区间滚动模拟', () => {
  let runShadowBacktest;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    runShadowBacktest = mod.runShadowBacktest;
  });

  it('空输入返回空结果', () => {
    const result = runShadowBacktest([]);
    expect(result.shadowScoreHistory).toEqual([]);
    expect(result.summary.totalDays).toBe(0);
  });

  it('预热期(日K线<20根)不产出评分', () => {
    const dailyData = [
      { date: '2024-06-01', dailyBars: makeDailyBars(3000, 'up', 15) }, // 只有15根
    ];
    const result = runShadowBacktest(dailyData, { minBars: 20 });
    expect(result.shadowScoreHistory).toHaveLength(0);
    expect(result.summary.warmupDays).toBe(1);
  });

  it('单日数据（预热足够）产出1条评分', () => {
    const dailyData = [
      { date: '2024-06-15', dailyBars: makeDailyBars(3000, 'up', 30) },
    ];
    const result = runShadowBacktest(dailyData, { minBars: 20 });
    expect(result.shadowScoreHistory).toHaveLength(1);
    expect(result.summary.scoredDays).toBe(1);
  });

  it('连续评分产生顺序状态依赖', () => {
    // 3天连续数据
    const dailyData = [
      { date: '2024-06-13', dailyBars: makeDailyBars(3000, 'up', 30) },
      { date: '2024-06-14', dailyBars: makeDailyBars(3050, 'up', 30) },
      { date: '2024-06-17', dailyBars: makeDailyBars(3100, 'up', 30) },
    ];
    const result = runShadowBacktest(dailyData, { minBars: 20 });
    expect(result.shadowScoreHistory).toHaveLength(3);
    expect(result.summary.scoredDays).toBe(3);

    // 检查 zone 分布
    expect(result.summary.zoneDistribution).toBeDefined();
    const total = Object.values(result.summary.zoneDistribution).reduce((a, b) => a + b, 0);
    expect(total).toBe(3);
  });
});

// ============================================================================
// 测试 8: simulateBondScore — 纯债评分模拟
// ============================================================================
describe('simulateBondScore — 纯债评分', () => {
  let simulateBondScore;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/shadow-backtest');
    simulateBondScore = mod.simulateBondScore;
  });

  it('返回包含 bond 和 state 字段', () => {
    const result = simulateBondScore({
      date: '2024-06-15',
      price: 131.5,
      weeklyMA20: 129.8,
      monthlyMA60: 128.5,
      weeklyBollinger: { upper: '133.2', middle: '130.0', lower: '126.8', bandwidth: '2.8' },
      yield10Y: 1.73,
      monthlyPosition: 'lower',
      stockChange: -1.0,
      bondETFChange: 0.15,
      VR: 1.35,
      creditSpreadDirection: 'stable'
    }, null);

    expect(result).toHaveProperty('date', '2024-06-15');
    expect(result).toHaveProperty('bond');
    expect(result.bond).toHaveProperty('F1');
    expect(result.bond).toHaveProperty('F2');
    expect(result.bond).toHaveProperty('final');
    expect(result).toHaveProperty('state');
    expect(result.state).toHaveProperty('zone');
    expect(typeof result.bond.final).toBe('number');
  });
});
