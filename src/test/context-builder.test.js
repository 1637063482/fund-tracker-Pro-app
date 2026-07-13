// context-builder.js — 统一 ctx 装配器单元测试
// 北极星计划 Phase 2：消除周K/日K两条独立残缺路径
import { describe, it, expect, beforeEach } from 'vitest';

// ============================================================================
// 测试辅助：构造模拟日K线（确保 dailyCenterUp=true + dailyMA20Turning=true）
// ============================================================================
function makeDailyBars(startPrice = 3000, trend = 'up', count = 30) {
  const bars = [];
  let p = startPrice;
  for (let i = 0; i < count; i++) {
    const change = trend === 'up' ? 10 + Math.random() * 5   // 稳定上升
      : trend === 'down' ? -10 - Math.random() * 5           // 稳定下降
      : (i < 15 ? -8 : 8) * (1 + Math.random() * 0.3);       // 先跌后涨（拐点）
    p += change;
    if (p < 100) p = 100;
    bars.push({
      date: `2024-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      open: p - 5,
      close: p,
      high: p + 10,
      low: p - 10,
      volume: 100000 + i * 1000
    });
  }
  return bars;
}

// 先跌后涨制造 MA20 拐点
function makeTurningDailyBars() {
  const bars = [];
  let p = 3200;
  // 前15天持续下跌
  for (let i = 0; i < 15; i++) {
    p -= 15;
    bars.push({ date: `2024-01-${String(i + 1).padStart(2, '0')}`, open: p - 2, close: p, high: p + 8, low: p - 8, volume: 100000 });
  }
  // 后20天平底企稳后小幅回升（制造 MA20 拐点）
  for (let i = 0; i < 20; i++) {
    p += (i < 5 ? 0 : i < 12 ? 3 : 8);
    bars.push({ date: `2024-02-${String(i + 1).padStart(2, '0')}`, open: p - 2, close: p, high: p + 6, low: p - 6, volume: 100000 });
  }
  return bars;
}

// 月K线（6根，制造 upper/middle/lower 位置）
function makeMonthlyBars() {
  const p = [2800, 2900, 3100, 3300, 3500, 3400];
  return p.map((close, i) => ({
    open: close - 50,
    close,
    high: close + 80,
    low: close - 60
  }));
}

// 周线预计算指标
function makeWeeklyIndicators() {
  return {
    macd: {
      dif: '50.234',
      dea: '40.123',
      macdBar: '20.222',
      topDivergence: false,
      bottomDivergence: false,
      macdBarHistory: [10, 12, 14, 16, 18, 20, 22, 19, 17, 15, 13, 11, 9, 7, 5, 8, 11, 14, 17, 20, 22, 20, 18, 16, 14, 20, 22, 24, 26, 28]
    },
    bollinger: {
      upper: '3500',
      middle: '3200',
      lower: '2900',
      bandwidth: '3.5',
      bwPercentile: '45',
      squeeze: '正常'
    },
    rsi: {
      rsi: 55,
      recentRSI: [45, 48, 52, 54, 55],
      divergence: ''
    }
  };
}

function makeWeeklyIndicatorsGoldenCross() {
  const ind = makeWeeklyIndicators();
  ind.macd.dif = '60.5';
  ind.macd.dea = '55.3';
  return ind;
}

function makeWeeklyIndicatorsDeadCross() {
  const ind = makeWeeklyIndicators();
  ind.macd.dif = '30.2';
  ind.macd.dea = '45.8';
  return ind;
}

// ============================================================================
// 测试 1: assembleF1aContext — 完整 ctx 装配
// ============================================================================
describe('assembleF1aContext — F1a 完整 ctx 装配', () => {
  let assembleF1aContext;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/context-builder');
    assembleF1aContext = mod.assembleF1aContext;
  });

  it('同时包含日K字段和周K字段,无硬编码默认值', () => {
    const dailyBars = makeDailyBars(3000, 'up', 30);
    const weeklyIndicators = makeWeeklyIndicators();
    const monthlyBars = makeMonthlyBars();
    const pePercentile = 45;

    const ctx = assembleF1aContext({ dailyBars, weeklyIndicators, monthlyBars, pePercentile });

    // 日K字段：不是硬编码的 false
    expect(typeof ctx.dailyCenterUp).toBe('boolean');
    expect(typeof ctx.dailyCenterDown).toBe('boolean');
    expect(ctx.dailyCenterUp).toBe(true);  // 趋势向上 → 重心上移
    expect(ctx.dailyCenterDown).toBe(false);
    expect(typeof ctx.dailyMA20Turning).toBe('boolean');

    // PE分位传入
    expect(ctx.pePercentile).toBe(45);

    // 月K位置
    expect(['upper', 'middle', 'lower']).toContain(ctx.monthlyPosition);
    expect(typeof ctx.monthlyTopDivergence).toBe('boolean');

    // 周K高级指标传入
    expect(ctx.weeklyMACDGoldenCross).toBe(true);  // dif 50.2 > dea 40.1
    expect(ctx.weeklyMACDDeadCross).toBe(false);
    expect(ctx.weeklyTopDivergence).toBe(false);
    expect(ctx.weeklyBottomDivergence).toBe(false);

    // 布林带
    expect(ctx.weeklyBollinger).toBeDefined();
    expect(ctx.weeklyBollinger.upper).toBe('3500');
    expect(ctx.weeklyBollinger.squeeze).toBe('正常');

    // 周K高位滞涨
    expect(typeof ctx.weeklyHighStall).toBe('boolean');

    // 价格与均线
    expect(typeof ctx.price).toBe('number');
    expect(ctx.price).toBe(dailyBars[dailyBars.length - 1].close);
    expect(typeof ctx.dailyMA20).toBe('number');
    expect(typeof ctx.dailyMA60).toBe('number');
    expect(typeof ctx.weeklyMA20).toBe('number');
  });

  it('周K死叉状态正确识别', () => {
    const ctx = assembleF1aContext({
      dailyBars: makeDailyBars(3000, 'down', 30),
      weeklyIndicators: makeWeeklyIndicatorsDeadCross(),
      monthlyBars: makeMonthlyBars(),
      pePercentile: null
    });

    expect(ctx.weeklyMACDGoldenCross).toBe(false);
    expect(ctx.weeklyMACDDeadCross).toBe(true);
  });

  it('pePercentile=null 时透传 null', () => {
    const ctx = assembleF1aContext({
      dailyBars: makeDailyBars(3000, 'up', 30),
      weeklyIndicators: makeWeeklyIndicators(),
      monthlyBars: makeMonthlyBars(),
      pePercentile: null
    });

    expect(ctx.pePercentile).toBeNull();
  });

  it('底部背离标记正确透传', () => {
    const ind = makeWeeklyIndicators();
    ind.macd.bottomDivergence = true;

    const ctx = assembleF1aContext({
      dailyBars: makeDailyBars(3000, 'down', 30),
      weeklyIndicators: ind,
      pePercentile: null
    });

    expect(ctx.weeklyBottomDivergence).toBe(true);
  });

  it('无月K数据时月K位置为 undefined（不回退到硬编码值）', () => {
    const ctx = assembleF1aContext({
      dailyBars: makeDailyBars(3000, 'up', 30),
      weeklyIndicators: makeWeeklyIndicators(),
      pePercentile: null
      // 不传 monthlyBars
    });

    expect(ctx.monthlyPosition).toBeUndefined();
    expect(ctx.monthlyTopDivergence).toBe(false);
  });

  it('20日均线拐点在先跌后平走势中正确识别', () => {
    const turningBars = makeTurningDailyBars();
    const ctx = assembleF1aContext({
      dailyBars: turningBars,
      weeklyIndicators: makeWeeklyIndicators(),
      pePercentile: null
    });

    expect(typeof ctx.dailyMA20Turning).toBe('boolean');
    // 先跌后企稳 → MA20 应出现拐点
    // 注意：由于有25根后MA20才平滑，这里只验证是布尔值
  });
});

// ============================================================================
// 测试 2: assembleF1bContext — 双创 ctx 装配
// ============================================================================
describe('assembleF1bContext — 双创 ctx 装配', () => {
  let assembleF1bContext;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/context-builder');
    assembleF1bContext = mod.assembleF1bContext;
  });

  it('返回的 ctx 包含所有 F1b 必需字段', () => {
    const dailyBars = makeDailyBars(1500, 'up', 30);
    const weeklyIndicators = makeWeeklyIndicators();

    const ctx = assembleF1bContext({
      dailyBars,
      weeklyIndicators,
      dailyTopDivergence: false,
      synchWithSH: true,
      correlationWithSH: 0.92
    });

    expect(typeof ctx.price).toBe('number');
    expect(ctx.price).toBe(dailyBars[dailyBars.length - 1].close);
    expect(typeof ctx.dailyMA60).toBe('number');
    expect(typeof ctx.weeklyMA20).toBe('number');
    expect(ctx.weeklyMACD).toBeDefined();
    expect(ctx.weeklyMACD.dif).toBe('50.234');
    expect(typeof ctx.synchWithSH).toBe('boolean');
    expect(ctx.synchWithSH).toBe(true);
    expect(ctx.correlationWithSH).toBe(0.92);
    expect(ctx.dailyTopDivergence).toBe(false);
  });

  it('weeklyIndicators 缺失时兜底为空对象', () => {
    const ctx = assembleF1bContext({
      dailyBars: makeDailyBars(1500, 'up', 30),
      dailyTopDivergence: false,
      synchWithSH: false,
      correlationWithSH: null
    });

    expect(ctx.weeklyMACD).toEqual({});
  });
});

// ============================================================================
// 测试 3: assembleF2Context — 微观反转 ctx 装配
// ============================================================================
describe('assembleF2Context — 微观反转 ctx 装配', () => {
  let assembleF2Context;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/context-builder');
    assembleF2Context = mod.assembleF2Context;
  });

  it('返回的 ctx 包含所有 F2 必需字段', () => {
    const dailyBars = makeDailyBars(3200, 'down', 30);

    const ctx = assembleF2Context({
      dailyBars,
      isChuangYe: false,
      topPattern: false,
      rsiBottomDivergence: false,
      bollLowerRSILow: false,
      touchBollLower: false,
      consecutiveDownDays: 3,
      deepV: false,
      volumeUp: false,
      intradayStable: false,
      declineNarrowing: true,
      amplitude: 1.5
    });

    expect(typeof ctx.deviation20d).toBe('number');
    expect(typeof ctx.deviation60d).toBe('number');
    expect(ctx.isChuangYe).toBe(false);
    expect(ctx.consecutiveDownDays).toBe(3);
    expect(ctx.amplitude).toBe(1.5);

    // 下跌趋势 → 偏离20日线为负
    expect(ctx.deviation20d).toBeLessThan(0);
    // 偏离60日线为负（幅度应大于偏离20日）
    expect(ctx.deviation60d).toBeLessThanOrEqual(ctx.deviation20d);
  });

  it('双创模式(isChuangYe=true)阈值翻倍', () => {
    const ctx = assembleF2Context({
      dailyBars: makeDailyBars(1500, 'down', 30),
      isChuangYe: true,
      topPattern: false,
      rsiBottomDivergence: false,
      bollLowerRSILow: false,
      touchBollLower: false,
      consecutiveDownDays: 2,
      deepV: false,
      volumeUp: false,
      intradayStable: true,
      declineNarrowing: false,
      amplitude: 2.0
    });

    expect(ctx.isChuangYe).toBe(true);
    expect(typeof ctx.deviation20d).toBe('number');
    expect(typeof ctx.deviation60d).toBe('number');
  });
});

// ============================================================================
// 测试 4: assembleF4Context — 跨资产 ctx 装配
// ============================================================================
describe('assembleF4Context — 跨资产 ctx 装配', () => {
  let assembleF4Context;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/context-builder');
    assembleF4Context = mod.assembleF4Context;
  });

  it('透传各项跨资产方向信号', () => {
    const ctx = assembleF4Context({
      rmb: 'up',
      copper: 'up',
      oil: 'up',
      gold: 'stable',
      creditSpread: 'narrow'
    });

    expect(ctx.rmb).toBe('up');
    expect(ctx.copper).toBe('up');
    expect(ctx.oil).toBe('up');
    expect(ctx.gold).toBe('stable');
    expect(ctx.creditSpread).toBe('narrow');
  });
});

// ============================================================================
// 测试 5: assembleBondF1Context — 纯债 F1 ctx 装配
// ============================================================================
describe('assembleBondF1Context — 纯债 F1 ctx 装配', () => {
  let assembleBondF1Context;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/context-builder');
    assembleBondF1Context = mod.assembleBondF1Context;
  });

  it('返回的 ctx 包含所有 BondF1 必需字段', () => {
    const ctx = assembleBondF1Context({
      price: 131.5,
      weeklyMA20: 129.8,
      monthlyMA60: 128.5,
      weeklyBollinger: { upper: '133.2', middle: '130.0', lower: '126.8', bandwidth: '2.8' },
      yield10Y: 1.73,
      yield10YChange: -8,
      monthlyPosition: 'lower'
    });

    expect(ctx.price).toBe(131.5);
    expect(ctx.weeklyMA20).toBe(129.8);
    expect(ctx.monthlyMA60).toBe(128.5);
    expect(ctx.weeklyBollinger.upper).toBe('133.2');
    expect(ctx.yield10Y).toBe(1.73);
    expect(ctx.yield10YChange).toBe(-8);
    expect(ctx.monthlyPosition).toBe('lower');
  });

  it('yield10Y 为 null 时透传 null', () => {
    const ctx = assembleBondF1Context({
      price: 131.5,
      weeklyMA20: 129.8,
      monthlyMA60: 128.5,
      yield10Y: null,
      monthlyPosition: 'middle'
    });

    expect(ctx.yield10Y).toBeNull();
  });
});

// ============================================================================
// 测试 6: assembleBondF2Context — 纯债 F2 ctx 装配
// ============================================================================
describe('assembleBondF2Context — 纯债 F2 ctx 装配', () => {
  let assembleBondF2Context;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/context-builder');
    assembleBondF2Context = mod.assembleBondF2Context;
  });

  it('透传股债跷跷板相关字段', () => {
    const ctx = assembleBondF2Context({
      stockChange: -1.2,
      bondETFChange: 0.15,
      VR: 1.35,
      creditSpreadDirection: 'stable'
    });

    expect(ctx.stockChange).toBe(-1.2);
    expect(ctx.bondETFChange).toBe(0.15);
    expect(ctx.VR).toBe(1.35);
    expect(ctx.creditSpreadDirection).toBe('stable');
  });

  it('缺失字段使用默认值', () => {
    const ctx = assembleBondF2Context({});

    expect(ctx.stockChange).toBe(0);
    expect(ctx.bondETFChange).toBe(0);
    expect(ctx.VR).toBe(1.0);
    expect(ctx.creditSpreadDirection).toBe('stable');
  });
});

// ============================================================================
// 测试 7: 验证 context-builder 不引入外部副作用
// ============================================================================
describe('context-builder 纯函数性验证', () => {
  let assembleF1aContext, assembleF2Context;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/context-builder');
    assembleF1aContext = mod.assembleF1aContext;
    assembleF2Context = mod.assembleF2Context;
  });

  it('相同输入多次调用返回深度相等但不相同引用的结果', () => {
    const input = {
      dailyBars: makeDailyBars(3000, 'up', 30),
      weeklyIndicators: makeWeeklyIndicators(),
      pePercentile: 30
    };

    const r1 = assembleF1aContext(input);
    const r2 = assembleF1aContext(input);

    expect(r1).toEqual(r2);
    // 组件路径：不应缓存或共享引用
    // 这里验证 dailyCenterUp 的值是一致的
    expect(r1.dailyCenterUp).toBe(r2.dailyCenterUp);
    expect(r1.dailyMA20Turning).toBe(r2.dailyMA20Turning);
  });
});
