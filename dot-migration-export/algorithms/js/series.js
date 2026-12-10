// AI 金融指标共用的交易日序列规范化、对齐与收益率转换函数
const SHANGHAI_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const unique = values => [...new Set(values)];
const roundReturn = value => Math.round(value * 1e12) / 1e12;

const toShanghaiTradingDate = value => {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const text = value.trim();
  const dateOnlyMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    const parsed = new Date(`${year}-${month}-${day}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) return null;
    if (parsed.getUTCFullYear() !== Number(year)
      || parsed.getUTCMonth() + 1 !== Number(month)
      || parsed.getUTCDate() !== Number(day)) return null;
    return text;
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  const parts = Object.fromEntries(
    SHANGHAI_DATE_FORMATTER.formatToParts(parsed)
      .filter(part => part.type !== 'literal')
      .map(part => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const resultWithMinimum = (points, minSamples, qualityFlags, emptyReason = 'INSUFFICIENT_SAMPLES') => {
  const flags = unique(qualityFlags);
  if (points.length < minSamples) {
    return {
      status: 'MISSING',
      reason: emptyReason,
      sampleSize: points.length,
      points,
      asOf: points.at(-1)?.date || null,
      qualityFlags: flags,
    };
  }
  return {
    status: flags.length > 0 ? 'DEGRADED' : 'READY',
    reason: flags.length > 0 ? 'NORMALIZED_WITH_QUALITY_FLAGS' : null,
    sampleSize: points.length,
    points,
    asOf: points.at(-1)?.date || null,
    qualityFlags: flags,
  };
};

export const normalizePriceSeries = (input, { minSamples = 2 } = {}) => {
  const qualityFlags = [];
  const byDate = new Map();

  for (const item of Array.isArray(input) ? input : []) {
    const date = toShanghaiTradingDate(item?.date);
    if (!date) {
      qualityFlags.push('INVALID_DATE');
      continue;
    }
    const value = typeof item?.value === 'number' ? item.value : Number(item?.value);
    if (!Number.isFinite(value)) {
      qualityFlags.push('NON_NUMERIC_VALUE');
      continue;
    }
    if (value <= 0) {
      qualityFlags.push('NON_POSITIVE_PRICE');
      continue;
    }
    if (byDate.has(date)) qualityFlags.push('DUPLICATE_DATE');
    byDate.set(date, { date, value });
  }

  const points = [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
  return resultWithMinimum(points, minSamples, qualityFlags);
};

export const alignPriceSeriesByDate = (leftInput, rightInput, { minSamples = 2 } = {}) => {
  const left = normalizePriceSeries(leftInput, { minSamples: 1 });
  const right = normalizePriceSeries(rightInput, { minSamples: 1 });
  const rightByDate = new Map(right.points.map(point => [point.date, point.value]));
  const points = left.points
    .filter(point => rightByDate.has(point.date))
    .map(point => ({ date: point.date, left: point.value, right: rightByDate.get(point.date) }));
  const flags = [...left.qualityFlags, ...right.qualityFlags];
  const reason = points.length === 0 ? 'NO_OVERLAPPING_DATES' : 'INSUFFICIENT_SAMPLES';
  return resultWithMinimum(points, minSamples, flags, reason);
};

export const priceLevelsToReturns = (input, { minSamples = 1 } = {}) => {
  const normalized = normalizePriceSeries(input, { minSamples: 1 });
  const points = [];
  for (let index = 1; index < normalized.points.length; index += 1) {
    const previous = normalized.points[index - 1];
    const current = normalized.points[index];
    points.push({ date: current.date, value: roundReturn(current.value / previous.value - 1) });
  }
  return resultWithMinimum(points, minSamples, normalized.qualityFlags);
};

export const buildAlignedReturnSeries = (leftInput, rightInput, { minSamples = 20 } = {}) => {
  const aligned = alignPriceSeriesByDate(leftInput, rightInput, { minSamples: 1 });
  const points = [];
  for (let index = 1; index < aligned.points.length; index += 1) {
    const previous = aligned.points[index - 1];
    const current = aligned.points[index];
    points.push({
      date: current.date,
      left: roundReturn(current.left / previous.left - 1),
      right: roundReturn(current.right / previous.right - 1),
    });
  }
  const emptyReason = aligned.reason === 'NO_OVERLAPPING_DATES'
    ? 'NO_OVERLAPPING_DATES'
    : 'INSUFFICIENT_SAMPLES';
  return resultWithMinimum(points, minSamples, aligned.qualityFlags, emptyReason);
};
