// 市场复核结果计算：只用于事后复盘，绝不作为决策日证据。
export const calculateMarketReviewOutcome = (review, rawBars, horizonTradingDays) => {
  const bars = (Array.isArray(rawBars) ? rawBars : [])
    .map(bar => ({ date: String(bar?.date || ''), close: Number(bar?.close) }))
    .filter(bar => bar.date && Number.isFinite(bar.close) && bar.close > 0)
    .sort((left, right) => left.date.localeCompare(right.date));
  const entryIndex = bars.findIndex(bar => bar.date === review?.date);

  if (entryIndex < 0) {
    return { status: 'PENDING', horizonTradingDays, reason: 'decision_date_not_in_close_series' };
  }
  if (bars.length <= entryIndex + horizonTradingDays) {
    return { status: 'PENDING', horizonTradingDays, reason: 'insufficient_future_trading_days' };
  }

  const entry = bars[entryIndex];
  const ending = bars[entryIndex + horizonTradingDays];
  const closes = bars.slice(entryIndex + 1, entryIndex + horizonTradingDays + 1).map(bar => bar.close);
  const maxDrawdownPct = Math.min(...closes.map(close => (close / entry.close - 1) * 100));

  return {
    status: 'READY',
    benchmark: 'sh000001',
    horizonTradingDays,
    entryDate: entry.date,
    entryClose: entry.close,
    asOfDate: ending.date,
    endClose: ending.close,
    returnPct: Number((((ending.close / entry.close) - 1) * 100).toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    reviewRequired: true,
  };
};

export const calculateMarketReviewOutcomes = (review, bars) => ({
  t7: calculateMarketReviewOutcome(review, bars, 7),
  t20: calculateMarketReviewOutcome(review, bars, 20),
});
