/**
 * Phase 4 — 历史市场状态（Regime）切片定义
 *
 * 覆盖2015年至今的6个关键市场周期，用于分层回测分析
 * 每条规则标注"在哪些regime下命中率显著>50%，哪些regime下不显著"
 *
 * 设计原则：
 * 1. 切片边界基于知名市场事件，而非数据挖掘
 * 2. 每个分段至少≥60个有效交易日（约3个月），保证统计显著性
 * 3. 缺口区间仅标注，不做插值
 */

/**
 * @typedef {Object} RegimeSlice
 * @property {string} id — 唯一标识
 * @property {string} label — 中文标签
 * @property {string} startDate — 开始日期 YYYY-MM-DD
 * @property {string} endDate — 结束日期 YYYY-MM-DD
 * @property {'bull'|'bear'|'crash'|'sideways'|'reversal'} type — 市场类型
 * @property {string} description — 事件描述
 * @property {string[]} [gaps] — 该区间内的数据缺口说明
 */

/** @type {RegimeSlice[]} */
export const REGIME_SLICES = [
  {
    id: '2015-leverage-bubble',
    label: '2015年杠杆牛',
    startDate: '2014-07-01',
    endDate: '2015-06-12',
    type: 'bull',
    description: '杠杆牛市：上证从2000→5178，两融余额从4000亿→2.27万亿',
    gaps: ['北向资金2014-11前N/A', '深股通2016-12前N/A']
  },
  {
    id: '2015-crash',
    label: '2015年股灾/杠杆崩盘',
    startDate: '2015-06-15',
    endDate: '2016-01-28',
    type: 'crash',
    description: '三轮去杠杆暴跌：5178→2638，熔断机制实施4天即暂停',
    gaps: ['深股通2016-12前N/A']
  },
  {
    id: '2018-bear',
    label: '2018年慢熊',
    startDate: '2018-01-29',
    endDate: '2019-01-04',
    type: 'bear',
    description: '中美贸易战+去杠杆：3587→2440，全年跌幅-24.6%',
    gaps: []
  },
  {
    id: '2019-2021-structural-bull',
    label: '2019-2021年结构性慢牛',
    startDate: '2019-01-07',
    endDate: '2021-02-18',
    type: 'bull',
    description: '创业板从1200→3476（+189%），上证从2440→3731，核心资产牛市',
    gaps: ['科创50 2020-07前仅创业板单指数评估']
  },
  {
    id: '2020-covid-crash',
    label: '2020年疫情闪崩+ V型反转',
    startDate: '2020-01-20',
    endDate: '2020-07-09',
    type: 'reversal',
    description: '春节后暴跌-8%→2646→V反至3458',
    gaps: ['科创50 2020-07前仅创业板单指数评估']
  },
  {
    id: '2021H2-2024-consolidation',
    label: '2021H2-2024年震荡/回撤',
    startDate: '2021-02-19',
    endDate: '2024-09-15',
    type: 'sideways',
    description: '核心资产瓦解+地产暴雷+美联储加息+北向流出：3731→2635',
    gaps: ['IM期指基差2022-07前仅IF/IH/IC']
  },
  {
    id: '2024-policy-bottom',
    label: '2024年9月政策底反弹',
    startDate: '2024-09-16',
    endDate: '2024-12-31',
    type: 'reversal',
    description: '9.24政策组合拳（降准+降息+地产+资本市场），上证2689→3674',
    gaps: []
  },
  {
    id: '2025-consolidation',
    label: '2025年震荡调整',
    startDate: '2025-01-01',
    endDate: '2026-06-30',
    type: 'sideways',
    description: '关税博弈+经济复苏反复，市场处于宽幅震荡格局',
    gaps: []
  }
];

/**
 * 根据日期查找所属 regime
 * @param {string} date — YYYY-MM-DD
 * @returns {RegimeSlice|null}
 */
export function findRegime(date) {
  for (const slice of REGIME_SLICES) {
    if (date >= slice.startDate && date <= slice.endDate) {
      return slice;
    }
  }
  return null;
}

/**
 * 按 regime 类型对历史数据进行分组
 * @param {string[]} dates — 排序后的日期数组
 * @returns {Object} — { regimeId: { date, index }[] }
 */
export function groupByRegime(dates) {
  const groups = {};
  for (let i = 0; i < dates.length; i++) {
    const regime = findRegime(dates[i]);
    if (regime) {
      if (!groups[regime.id]) groups[regime.id] = [];
      groups[regime.id].push({ date: dates[i], index: i });
    } else {
      if (!groups._unlabeled) groups._unlabeled = [];
      groups._unlabeled.push({ date: dates[i], index: i });
    }
  }
  return groups;
}

/**
 * 获取 regime 的统计要求
 * @param {RegimeSlice} regime
 * @returns {{ minSamples: number, allowConclusion: boolean }}
 */
export function getRegimeRequirements(regime) {
  // 北极星计划验收标准：每个regime分段需≥60个有效预测样本
  const minSamples = 60;
  // 粗略估算交易日数
  const start = new Date(regime.startDate);
  const end = new Date(regime.endDate);
  const tradingDays = Math.round((end - start) / (1000 * 60 * 60 * 24) * 0.7); // 约70%为交易日
  return {
    minSamples,
    allowConclusion: tradingDays >= minSamples
  };
}
