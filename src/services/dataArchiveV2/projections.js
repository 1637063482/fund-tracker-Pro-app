// 数据归档 V2 历史投影：过滤失效证据并从日事实派生周月和多日连续分时
export const prepareHistoryEntries = (entries = [], { includeDegraded = true } = {}) => entries.filter((entry) => {
  if (entry.lifecycleStatus === 'VOIDED' || entry.qualityStatus === 'INVALID') return false;
  if (!includeDegraded && entry.lifecycleStatus === 'OFFICIAL_DEGRADED') return false;
  return ['OFFICIAL_READY', 'OFFICIAL_DEGRADED'].includes(entry.lifecycleStatus);
});

const periodKey = (dayKey, period) => {
  if (period === 'month') return dayKey.slice(0, 7);
  const date = new Date(`${dayKey}T00:00:00Z`);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return date.toISOString().slice(0, 10);
};

export const aggregateDailyBars = (dailyBars = [], period = 'week') => {
  const groups = new Map();
  [...dailyBars].sort((a, b) => a.dayKey.localeCompare(b.dayKey)).forEach((bar) => {
    const key = periodKey(bar.dayKey, period);
    const current = groups.get(key);
    if (!current) groups.set(key, { periodKey: key, startDay: bar.dayKey, endDay: bar.dayKey, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: Number(bar.volume || 0) });
    else groups.set(key, { ...current, endDay: bar.dayKey, high: Math.max(current.high, bar.high), low: Math.min(current.low, bar.low), close: bar.close, volume: current.volume + Number(bar.volume || 0) });
  });
  return [...groups.values()];
};

export const appendMovingAverages = (rows = [], periods = [5, 20, 60]) => rows.map((row, index) => {
  const movingAverages = periods.reduce((result, period) => {
    if (index + 1 < period) return result;
    const closes = rows.slice(index - period + 1, index + 1).map(item => Number(item.close));
    if (!closes.every(Number.isFinite)) return result;
    result[`ma${period}`] = Number((closes.reduce((sum, value) => sum + value, 0) / period).toFixed(6));
    return result;
  }, {});
  return { ...row, ...movingAverages };
});

export const selectIntradaySegments = (days = [], { limit = 1, mode = 'absolute' } = {}) => {
  const selected = [...days]
    .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
    .slice(0, Math.min(5, Math.max(1, limit)))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  const base = Number(selected.flatMap(day => day.points || []).find(point => Number.isFinite(Number(point.price)))?.price);
  return selected.map(day => ({
    ...day,
    points: (day.points || []).map(point => ({
      ...point,
      value: mode === 'normalized' && base
        ? Number((((Number(point.price) / base) - 1) * 100).toFixed(4))
        : Number(point.price),
    })),
  }));
};

// 兼容旧调用名；返回值已改为按日期升序的连续分时分段。
export const selectIntradayOverlays = selectIntradaySegments;

export const projectMacroSteps = indicators => [...(indicators || [])].sort((a, b) => String(a.publishedAt).localeCompare(String(b.publishedAt)));
