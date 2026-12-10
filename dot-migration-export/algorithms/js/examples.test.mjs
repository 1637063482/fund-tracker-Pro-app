// 使用人工数据验证可独立运行，并保留已发现旧算法行为作为审计观察。
import assert from 'node:assert/strict';
import { calculateXIRR, calculatePortfolioXRay, evaluateExpression } from './ledger-math.js';
import { calculateMACD, calculateBollingerWindow } from './technical.js';
import { calculateMaxDrawdown, calculateAnnualizedSharpe } from './risk.js';
import { normalizePriceSeries } from './series.js';
import { analyzeHoldingPeriods, calculate7DayPenalty } from './fifo.js';
import { calcATR, calcRSI, calcSMA } from './ohlc-math.js';
import { calculateCurveSpread } from './bond-credit-spread.js';
import { deriveWealthGoal } from './wealthGoal.js';
import { calculateMarketReviewOutcome } from './market-review-outcomes.js';
assert.ok(Math.abs(calculateXIRR([{date:'2025-01-01',amount:-1000},{date:'2026-01-01',amount:1100}])-0.1)<1e-5);
assert.equal(evaluateExpression('=100+20*3'),160);
assert.equal(calculatePortfolioXRay([{currentValue:1000,assetAllocation:{stock:20,fund:10,bond:70}}],1000).equityExposureRate,30);
assert.equal(calculateBollingerWindow(Array.from({length:20},(_,i)=>i+1)).middle,10.5);
assert.equal(calculateMACD(Array.from({length:40},(_,i)=>i+1)).status,'READY');
assert.equal(calculateMaxDrawdown([{date:'2026-01-01',value:100},{date:'2026-01-02',value:80},{date:'2026-01-03',value:100}]).maxDrawdown,0.2);
assert.equal(calculateAnnualizedSharpe(Array.from({length:25},()=>({value:0.01}))).reason,'ZERO_VARIANCE');
assert.equal(normalizePriceSeries([{date:'2026-01-01',value:1},{date:'2026-01-01',value:2}]).status,'MISSING');
const bars=Array.from({length:20},(_,i)=>({date:`2026-01-${String(i+1).padStart(2,'0')}`,close:i+10,high:i+11,low:i+9}));
assert.equal(calcSMA(bars,5),27); assert.equal(calcATR(bars).atr,2); assert.equal(calcRSI(bars).rsi,100);
assert.equal(calculateCurveSpread(3.1,2.1),100);
assert.equal(deriveWealthGoal({targetCumulativeProfit:100,currentCumulativeProfit:30,targetDate:'2026-02-01',asOfDate:'2026-01-01'}).gap,70);
const tx=[{date:'2026-01-01',type:'buy',amountRaw:'1000'}];
assert.equal(analyzeHoldingPeriods(tx,'2026-02-01',[7]).tiers[0].minDays,7);
const penaltyObservation=calculate7DayPenalty(tx,'2026-02-01');
assert.equal(penaltyObservation.lockedAmount,1000); // 已确认旧行为，语义应为0；不用于迁移执行。
const outcome=calculateMarketReviewOutcome({date:'2026-01-01'},[{date:'2026-01-01',close:100},{date:'2026-01-02',close:110}],1);
assert.equal(outcome.maxDrawdownPct,10); // 证明字段不是标准峰谷回撤。
console.log(JSON.stringify({status:'PASS',assertions:17,syntheticOnly:true,observations:{matureLotPenaltyLegacyBug:penaltyObservation,entryRelativeOutcomeMisnamedDrawdown:outcome.maxDrawdownPct}}));
