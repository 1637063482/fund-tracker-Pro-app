// data-loader.js 单元测试
import { describe, it, expect, beforeEach } from 'vitest';

// ============================================================================
// 辅助：构造模拟 K 线数据
// ============================================================================
function makeDailyBars(count = 30, basePrice = 3000, trend = 1) {
  const bars = [];
  let p = basePrice;
  for (let i = 0; i < count; i++) {
    p += trend * (5 + Math.random() * 3);
    bars.push({ date: `2024-${String(Math.floor(i/28)+1).padStart(2,'0')}-${String((i%28)+1).padStart(2,'0')}`, open: p-3, close: p, high: p+8, low: p-8, volume: 1e8 + i * 1e5 });
  }
  return bars;
}

function makeWeeklyBars(count = 60, basePrice = 3000) {
  const bars = [];
  let p = basePrice;
  for (let i = 0; i < count; i++) {
    p += (i < 30 ? -5 : 8) + Math.random() * 2;
    if (p < 100) p = 100;
    bars.push({ date: `2024-W${String(i+1).padStart(2,'0')}-Mon`, close: p, open: p-10, high: p+15, low: p-15 });
  }
  return bars;
}

// ============================================================================
// 测试 1: parseJsonl
// ============================================================================
describe('parseJsonl — JSONL 解析', () => {
  let parseJsonl;

  beforeEach(async () => {
    vi.resetModules();
    parseJsonl = (await import('../utils/quant/data-loader')).parseJsonl;
  });

  it('解析标准 JSONL', () => {
    const text = '{"date":"2024-01-01","close":3000}\n{"date":"2024-01-02","close":3010}';
    const result = parseJsonl(text);
    expect(result).toHaveLength(2);
    expect(result[0].date).toBe('2024-01-01');
    expect(result[1].close).toBe(3010);
  });

  it('跳过 // 注释行', () => {
    const text = '// {"_comment":"gap marker"}\n{"date":"2024-01-01"}';
    const result = parseJsonl(text);
    expect(result).toHaveLength(1);
    expect(result[0].date).toBe('2024-01-01');
  });

  it('空输入返回空数组', () => {
    expect(parseJsonl('')).toEqual([]);
    expect(parseJsonl(null)).toEqual([]);
    expect(parseJsonl(undefined)).toEqual([]);
  });

  it('跳过空行和无效 JSON', () => {
    const text = '\n\n{"valid":true}\nnot-json\n{"also":"valid"}';
    const result = parseJsonl(text);
    expect(result).toHaveLength(2);
  });
});

// ============================================================================
// 测试 2: calcWeeklyMACD
// ============================================================================
describe('calcWeeklyMACD — 周线 MACD 计算', () => {
  let calcWeeklyMACD;

  beforeEach(async () => {
    vi.resetModules();
    calcWeeklyMACD = (await import('../utils/quant/data-loader')).calcWeeklyMACD;
  });

  it('数据不足(<26)返回空对象', () => {
    const result = calcWeeklyMACD(makeWeeklyBars(20));
    expect(result).toEqual({});
  });

  it('数据充足时返回 MACD 字段', () => {
    const result = calcWeeklyMACD(makeWeeklyBars(60));
    expect(result.dif).toBeDefined();
    expect(result.dea).toBeDefined();
    expect(result.macdBar).toBeDefined();
    expect(typeof result.topDivergence).toBe('boolean');
    expect(typeof result.bottomDivergence).toBe('boolean');
    expect(Array.isArray(result.macdBarHistory)).toBe(true);
  });

  it('上升趋势中 DIF > DEA（金叉）', () => {
    // 构造持续上升的行情
    const bars = [];
    let p = 3000;
    for (let i = 0; i < 60; i++) {
      p += 20;
      bars.push({ date: `2024-W${i+1}`, close: p });
    }
    const result = calcWeeklyMACD(bars);
    expect(parseFloat(result.dif)).toBeGreaterThan(parseFloat(result.dea));
  });

  it('下降趋势中 DIF < DEA（死叉）', () => {
    const bars = [];
    let p = 5000;
    for (let i = 0; i < 60; i++) {
      p -= 15;
      bars.push({ date: `2024-W${i+1}`, close: p });
    }
    const result = calcWeeklyMACD(bars);
    expect(parseFloat(result.dif)).toBeLessThan(parseFloat(result.dea));
  });
});

// ============================================================================
// 测试 3: calcWeeklyBollinger
// ============================================================================
describe('calcWeeklyBollinger — 周线布林带', () => {
  let calcWeeklyBollinger;

  beforeEach(async () => {
    vi.resetModules();
    calcWeeklyBollinger = (await import('../utils/quant/data-loader')).calcWeeklyBollinger;
  });

  it('数据不足返回 null', () => {
    expect(calcWeeklyBollinger(makeWeeklyBars(10))).toBeNull();
  });

  it('返回布林带三线', () => {
    const result = calcWeeklyBollinger(makeWeeklyBars(40));
    expect(result).not.toBeNull();
    expect(parseFloat(result.upper)).toBeGreaterThan(parseFloat(result.middle));
    expect(parseFloat(result.middle)).toBeGreaterThan(parseFloat(result.lower));
    expect(result.bandwidth).toBeDefined();
    expect(result.squeeze).toBeDefined();
  });

  it('极窄带宽标记 squeeze', () => {
    // 构造几乎水平的K线 -> 带宽极窄
    const bars = [];
    for (let i = 0; i < 40; i++) bars.push({ date: `W${i+1}`, close: 3000 + Math.sin(i * 0.1) * 5 });
    const result = calcWeeklyBollinger(bars);
    if (parseFloat(result.bandwidth) < 2.5) {
      expect(result.squeeze).toBe('极窄');
    }
  });
});

// ============================================================================
// 测试 4: calcWeeklyRSI
// ============================================================================
describe('calcWeeklyRSI — 周线 RSI', () => {
  let calcWeeklyRSI;

  beforeEach(async () => {
    vi.resetModules();
    calcWeeklyRSI = (await import('../utils/quant/data-loader')).calcWeeklyRSI;
  });

  it('数据不足返回中性值 50', () => {
    const result = calcWeeklyRSI(makeWeeklyBars(5));
    expect(result.rsi).toBe(50);
  });

  it('持续上涨 RSI > 50', () => {
    const bars = [];
    let p = 3000;
    for (let i = 0; i < 30; i++) { p += 25; bars.push({ date: `W${i+1}`, close: p }); }
    const result = calcWeeklyRSI(bars);
    expect(result.rsi).toBeGreaterThan(50);
  });

  it('持续下跌 RSI < 50', () => {
    const bars = [];
    let p = 5000;
    for (let i = 0; i < 30; i++) { p -= 20; bars.push({ date: `W${i+1}`, close: p }); }
    const result = calcWeeklyRSI(bars);
    expect(result.rsi).toBeLessThan(50);
  });
});

// ============================================================================
// 测试 5: indexDataSources + assembleDayData
// ============================================================================
describe('indexDataSources + assembleDayData — 数据源索引与每日装配', () => {
  let indexDataSources, assembleDayData, parseJsonl;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/data-loader');
    indexDataSources = mod.indexDataSources;
    assembleDayData = mod.assembleDayData;
    parseJsonl = mod.parseJsonl;
  });

  it('indexDataSources 返回正确结构', () => {
    const daily = [{ date: '2024-06-15', close: 3000 }];
    const weekly = [{ date: '2024-W24', close: 3100 }];
    const sources = indexDataSources({ daily, weekly });

    expect(sources.daily['2024-06-15']).toEqual({ date: '2024-06-15', close: 3000 });
    expect(sources._dailySorted).toHaveLength(1);
    expect(sources._weeklySorted).toHaveLength(1);
  });

  it('assembleDayData 对非交易日返回 null', () => {
    const daily = [{ date: '2024-06-15', close: 3000 }];
    const sources = indexDataSources({ daily });
    const result = assembleDayData('2024-06-16', sources);
    expect(result).toBeNull();
  });

  it('数据充足时返回完整 dayData', () => {
    const daily = makeDailyBars(30, 3000, 1);
    const weekly = makeWeeklyBars(30, 3000);
    const sources = indexDataSources({ daily, weekly });
    const lastDate = daily[daily.length - 1].date;

    const result = assembleDayData(lastDate, sources);
    expect(result).not.toBeNull();
    expect(result.date).toBe(lastDate);
    expect(result.dailyBars.length).toBeGreaterThanOrEqual(20);
    expect(result.weeklyIndicators).toBeDefined();
    expect(result.weeklyIndicators.macd).toBeDefined();
    expect(result.weeklyIndicators.bollinger).toBeDefined();
    expect(result.weeklyIndicators.rsi).toBeDefined();
    expect(typeof result.volumeContracting).toBe('boolean');
  });
});

// ============================================================================
// 测试 6: buildDailyData — 完整数据构建
// ============================================================================
describe('buildDailyData — 完整每日数据构建', () => {
  let buildDailyData, indexDataSources;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import('../utils/quant/data-loader');
    buildDailyData = mod.buildDailyData;
    indexDataSources = mod.indexDataSources;
  });

  it('返回按日期升序排列的数组', () => {
    const daily = makeDailyBars(90, 3000, 1).sort((a, b) => a.date.localeCompare(b.date));
    const weekly = makeWeeklyBars(30, 3000);
    const sources = indexDataSources({ daily, weekly });

    const result = buildDailyData(sources, { startDate: daily[20]?.date });
    expect(result.length).toBeGreaterThan(0);
    for (let i = 1; i < result.length; i++) {
      expect(result[i].date >= result[i-1].date).toBe(true);
    }
  });

  it('startDate/endDate 过滤正确', () => {
    const daily = makeDailyBars(90, 3000, 1).sort((a, b) => a.date.localeCompare(b.date));
    const weekly = makeWeeklyBars(30, 3000);
    const sources = indexDataSources({ daily, weekly });

    const all = buildDailyData(sources, { startDate: daily[0]?.date });
    const half = buildDailyData(sources, {
      startDate: daily[Math.floor(daily.length / 2)]?.date,
      endDate: daily[daily.length - 1]?.date
    });

    expect(all.length).toBeGreaterThan(half.length);
    expect(half.length).toBeGreaterThan(0);
  });

  it('每个 dayData 包含 shadow-backtest 所需字段', () => {
    const daily = makeDailyBars(60, 3000, 1).sort((a, b) => a.date.localeCompare(b.date));
    const weekly = makeWeeklyBars(30, 3000);
    const sources = indexDataSources({ daily, weekly });

    const result = buildDailyData(sources, { startDate: daily[30]?.date });
    expect(result.length).toBeGreaterThan(0);

    const day = result[0];
    expect(day).toHaveProperty('date');
    expect(day).toHaveProperty('dailyBars');
    expect(day).toHaveProperty('weeklyIndicators');
    expect(day.weeklyIndicators).toHaveProperty('macd');
    expect(day.weeklyIndicators).toHaveProperty('bollinger');
    expect(day.weeklyIndicators).toHaveProperty('rsi');
    expect(day).toHaveProperty('pePercentile');
    expect(day).toHaveProperty('volumeContracting');
  });
});
