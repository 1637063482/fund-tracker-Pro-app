/**
 * 端到端回测运行器（Node.js）
 *
 * 连接 Phase 1 → Phase 3 → Phase 4 全管道：
 *   1. 读取 JSONL 数据文件
 *   2. 构建 dailyData（data-loader.js）
 *   3. 运行影子回测（shadow-backtest.js）
 *   4. 按 regime 分层分析（regime-analysis.js）
 *   5. 输出《因子历史有效性诊断报告》
 *
 * 使用方式：
 *   cd fund-tracker-pro
 *   node scripts/backtest/run_backtest.cjs
 *
 * 依赖：
 *   npm install 已执行（Vitest 等已安装）
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'output');
const REPORTS_DIR = path.join(__dirname, 'reports');

// ============================================================================
// 1. 加载 JSONL 数据
// ============================================================================

function loadJsonl(filename) {
  const fp = path.join(DATA_DIR, filename);
  if (!fs.existsSync(fp)) {
    console.log(`  [WARN] ${filename} 不存在，跳过`);
    return null;
  }
  const text = fs.readFileSync(fp, 'utf-8');
  const records = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    // Fix Python NaN/Infinity which is invalid JSON
    const sanitized = trimmed.replace(/\bNaN\b/g, 'null').replace(/\bInfinity\b/g, 'null').replace(/\b-Infinity\b/g, 'null');
    try { records.push(JSON.parse(sanitized)); }
    catch { /* skip invalid JSON */ }
  }
  return records;
}

function loadAllData() {
  console.log('\n[1/5] 加载 JSONL 数据文件...');

  const data = {
    daily: loadJsonl('000001_day.jsonl'),
    weekly: loadJsonl('000001_week.jsonl'),
    monthly: loadJsonl('000001_month.jsonl'),
    valuation: loadJsonl('000001_valuation.jsonl'),
    cybDaily: loadJsonl('399006_day.jsonl'),
    cybWeekly: loadJsonl('399006_week.jsonl'),
    northbound: loadJsonl('northbound_daily.jsonl'),
    bondYields: loadJsonl('bond_yields.jsonl'),
    turnover: loadJsonl('breadth_daily_turnover.jsonl'),
  };

  const counts = {};
  for (const [key, val] of Object.entries(data)) {
    counts[key] = val ? val.length : 0;
    console.log(`  ${key}: ${val ? val.length : 0} 条`);
  }

  return data;
}

// ============================================================================
// 2. 构建 dailyData（通过 data-loader.js）
// ============================================================================

async function buildDailyData(data) {
  console.log('\n[2/5] 构建每日数据结构...');

  // 动态 import（ESM）
  const { indexDataSources, buildDailyData: buildDD } = await import('../../src/utils/quant/data-loader.js');

  const sources = indexDataSources({
    daily: data.daily || [],
    weekly: data.weekly || [],
    monthly: data.monthly || [],
    valuation: data.valuation || [],
    cybDaily: data.cybDaily || [],
    cybWeekly: data.cybWeekly || [],
    northbound: data.northbound || [],
    bondYields: data.bondYields || [],
    turnover: data.turnover || [],
  });

  const dailyData = buildDD(sources, {
    startDate: '2015-06-01',
    endDate: '2026-07-10',
    minDailyBars: 30
  });

  // 构建 marketData（用于 backtest.js 的 computeBacktest）
  const marketData = {};
  for (const day of (data.daily || [])) {
    marketData[day.date] = { shClose: day.close };
  }
  for (const day of (data.cybDaily || [])) {
    if (marketData[day.date]) marketData[day.date].cybClose = day.close;
    else marketData[day.date] = { cybClose: day.close };
  }

  console.log(`  总交易日: ${dailyData.length}`);
  console.log(`  有效交易日: ${dailyData.filter(d => d !== null).length}`);

  return { dailyData, marketData };
}

// ============================================================================
// 3. 运行影子回测
// ============================================================================

async function runShadowBacktest(dailyData) {
  console.log('\n[3/5] 运行影子回测引擎...');

  const { runShadowBacktest: runSB } = await import('../../src/utils/quant/shadow-backtest.js');

  const validData = dailyData.filter(d => d !== null);

  const result = runSB(validData, {
    minBars: 20,
    verbose: false
  });

  console.log(`  评分天数: ${result.summary.scoredDays}`);
  console.log(`  预热天数: ${result.summary.warmupDays}`);

  if (result.summary.zoneDistribution) {
    console.log('  Zone 分布:', JSON.stringify(result.summary.zoneDistribution));
  }

  return result;
}

// ============================================================================
// 4. 分层回测分析
// ============================================================================

async function runRegimeAnalysis(shadowScoreHistory, marketData) {
  console.log('\n[4/5] 按市场状态分层回测...');

  const { computeRegimeBacktest, formatRegimeReport } = await import('../../src/utils/quant/regime-analysis.js');

  const regimeResult = computeRegimeBacktest(shadowScoreHistory, marketData, [1, 3, 5, 10], {
    minSamplesPerRegime: 30
  });

  const report = formatRegimeReport(regimeResult);

  return { regimeResult, report };
}

// ============================================================================
// 5. 输出报告
// ============================================================================

function saveReport(report) {
  console.log('\n[5/5] 保存报告...');

  if (!fs.existsSync(REPORTS_DIR)) {
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
  }

  const timestamp = new Date().toISOString().split('T')[0];
  const reportPath = path.join(REPORTS_DIR, `因子历史有效性诊断报告_${timestamp}.md`);

  try {
    // 尝试用 UTF-8 写入
    fs.writeFileSync(reportPath, report, 'utf-8');
  } catch (e) {
    // 回退
    fs.writeFileSync(reportPath, report, 'utf-8');
  }

  console.log(`  报告已保存: ${reportPath}`);
  console.log(`  报告长度: ${report.length} 字符`);
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  console.log('=' .repeat(60));
  console.log('  Fund Tracker Pro — 北极星计划：端到端历史回测');
  console.log('  ' + new Date().toISOString());
  console.log('=' .repeat(60));

  const startTime = Date.now();

  try {
    // Load data
    const rawData = loadAllData();
    if (!rawData.daily || rawData.daily.length === 0) {
      console.error('\n[FAIL] 未找到日K线数据。请先运行 python run_all.py 生成数据');
      process.exit(1);
    }

    // Build daily data (uses data-loader.js — ESM import)
    const { dailyData, marketData } = await buildDailyData(rawData);

    // Run shadow backtest
    const shadowResult = await runShadowBacktest(dailyData);

    if (shadowResult.shadowScoreHistory.length === 0) {
      console.error('\n[FAIL] 影子回测产出为空。请检查数据完整性');
      process.exit(1);
    }

    // Save raw shadow scores
    const scoresPath = path.join(REPORTS_DIR, 'shadow_score_history.json');
    fs.writeFileSync(scoresPath, JSON.stringify(shadowResult.shadowScoreHistory, null, 2));
    console.log(`  原始评分已保存: ${scoresPath}`);

    // Run regime analysis
    const { report } = await runRegimeAnalysis(shadowResult.shadowScoreHistory, marketData);

    // Save report
    saveReport(report);

    // Print sample
    console.log('\n' + '=' .repeat(60));
    console.log('  报告摘要（前30行）:');
    console.log('=' .repeat(60));
    const lines = report.split('\n').slice(0, 30);
    for (const line of lines) {
      console.log('  ' + line);
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`\n  [OK] 总耗时: ${elapsed}s`);

  } catch (err) {
    console.error('\n[FAIL] 回测执行失败:', err.message);
    console.error(err.stack);
    process.exit(1);
  }
}

main();
