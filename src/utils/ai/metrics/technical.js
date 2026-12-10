// AI 行情工具共用的 MACD 与滚动布林带纯计算函数
const emaSequence = (values, period) => {
  const output = Array(values.length).fill(null);
  if (values.length < period) return output;
  const multiplier = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  output[period - 1] = ema;
  for (let index = period; index < values.length; index += 1) {
    ema = values[index] * multiplier + ema * (1 - multiplier);
    output[index] = ema;
  }
  return output;
};

const cleanFloatingPoint = value => {
  if (Math.abs(value) < 1e-12) return 0;
  return Math.round(value * 1e12) / 1e12;
};

export const calculateMACD = (input, {
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9,
} = {}) => {
  const values = Array.isArray(input) ? input.map(Number) : [];
  const warmupSamples = slowPeriod + signalPeriod - 1;
  const metadata = { sampleSize: values.length, warmupSamples, fastPeriod, slowPeriod, signalPeriod };
  if (values.some(value => !Number.isFinite(value))
    || fastPeriod <= 0 || slowPeriod <= fastPeriod || signalPeriod <= 0) {
    return { status: 'MISSING', reason: 'INVALID_INPUT', latest: null, series: [], ...metadata };
  }
  if (values.length < warmupSamples) {
    return { status: 'MISSING', reason: 'WARMING_UP', latest: null, series: [], ...metadata };
  }

  const fast = emaSequence(values, fastPeriod);
  const slow = emaSequence(values, slowPeriod);
  const difValues = [];
  const difIndexes = [];
  for (let index = 0; index < values.length; index += 1) {
    if (fast[index] != null && slow[index] != null) {
      difValues.push(fast[index] - slow[index]);
      difIndexes.push(index);
    }
  }
  const signalCompact = emaSequence(difValues, signalPeriod);
  const signalByIndex = new Map(difIndexes.map((index, compactIndex) => [index, signalCompact[compactIndex]]));
  const series = values.map((_, index) => {
    const dif = fast[index] != null && slow[index] != null ? fast[index] - slow[index] : null;
    const dea = signalByIndex.get(index) ?? null;
    return {
      dif: dif == null ? null : cleanFloatingPoint(dif),
      dea: dea == null ? null : cleanFloatingPoint(dea),
      histogram: dif != null && dea != null ? cleanFloatingPoint(2 * (dif - dea)) : null,
    };
  });
  return { status: 'READY', reason: null, latest: series.at(-1), series, ...metadata };
};

export const calculateBollingerWindow = (input, { window = 20, multiplier = 2 } = {}) => {
  const values = Array.isArray(input) ? input.map(Number) : [];
  const metadata = { sampleSize: values.length, requiredSamples: window, window, multiplier };
  if (values.some(value => !Number.isFinite(value)) || window <= 1 || multiplier <= 0) {
    return { status: 'MISSING', reason: 'INVALID_INPUT', ...metadata };
  }
  if (values.length < window) return { status: 'MISSING', reason: 'WARMING_UP', ...metadata };

  const currentWindow = values.slice(-window);
  const middle = currentWindow.reduce((sum, value) => sum + value, 0) / window;
  const variance = currentWindow.reduce((sum, value) => sum + ((value - middle) ** 2), 0) / window;
  const standardDeviation = Math.sqrt(variance);
  return {
    status: 'READY',
    reason: null,
    middle,
    upper: middle + multiplier * standardDeviation,
    lower: middle - multiplier * standardDeviation,
    standardDeviation,
    ...metadata,
  };
};
