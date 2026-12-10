// 原handler中的OHLC计算纯函数，保持原EMA/RSI口径。
function calcEMA(values, period) {
  if (values.length < period) return values.length > 0 ? values.reduce((a,b)=>a+b,0)/values.length : 0;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) ema = values[i] * k + ema * (1 - k);
  return ema;
}

function calcSMA(klineData, period) {
  if (klineData.length < period) return null;
  const closes = klineData.slice(-period).map(item => item.close);
  return closes.reduce((sum, value) => sum + value, 0) / period;
}

function calcATR(klineData, period = 14) {
  if (klineData.length < period + 1) return 0;
  const trs = [];
  for (let i = 1; i < klineData.length; i++) {
    const h = klineData[i].high, l = klineData[i].low, prevC = klineData[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)));
  }
  const atr = calcEMA(trs, period);
  const lastClose = klineData[klineData.length - 1].close;
  return { atr, atrPct: lastClose > 0 ? (atr / lastClose * 100) : 0 };
}

function calcRSI(klineData, period = 14) {
  if (klineData.length < period + 1) return { rsi: 50 };
  const changes = [];
  for (let i = 1; i < klineData.length; i++) changes.push(klineData[i].close - klineData[i - 1].close);
  let avgGain = 0, avgLoss = 0;
  for (let i = 0; i < period; i++) {
    if (changes[i] > 0) avgGain += changes[i]; else avgLoss += Math.abs(changes[i]);
  }
  avgGain /= period; avgLoss /= period;
  const toRsi = () => {
    if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + avgGain / avgLoss);
  };
  const rsiSeq = [{ rsi: toRsi(), date: klineData[period].date }];
  for (let i = period; i < changes.length; i++) {
    if (changes[i] > 0) { avgGain = (avgGain * (period - 1) + changes[i]) / period; avgLoss = (avgLoss * (period - 1)) / period; }
    else { avgGain = (avgGain * (period - 1)) / period; avgLoss = (avgLoss * (period - 1) + Math.abs(changes[i])) / period; }
    rsiSeq.push({ rsi: toRsi(), date: klineData[i + 1].date });
  }
  const last = rsiSeq.length > 0 ? rsiSeq[rsiSeq.length - 1].rsi : 50;
  const recentRSI = rsiSeq.slice(-5).map(r => r.rsi);
  return { rsi: Math.round(last * 10) / 10, recentRSI };
}


export { calcEMA, calcSMA, calcATR, calcRSI };
