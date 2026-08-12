// 单基诊断与组合体检 Prompt：只允许基于有状态证据给出条件式分析
import { formatCashFlows } from '../market-data';
import { classifyAssetClass } from '../../fundClassifier';
import { fullDateTimeStr } from './wrapper';

const valueOrMissing = value => (
  value === null || value === undefined || value === ''
    || (typeof value === 'number' && !Number.isFinite(value))
    || (typeof value === 'string' && ['NaN', 'Infinity', '-Infinity'].includes(value.trim()))
    ? 'MISSING'
    : String(value)
);

const numberOrMissing = value => {
  if (value === null || value === undefined || value === '') return 'MISSING';
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : 'MISSING';
};

const finiteNumberOrNull = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const readSnapshotField = (text, label) => {
  const match = String(text || '').match(new RegExp(`${label}\\s*[=:]\\s*([^\\s|]+)`));
  return match?.[1] || 'MISSING';
};

const buildEvidenceContract = (marketEnv, searchContext) => `【证据状态合同】
- VERIFIED：注入快照或账本明确提供的原始值；只能在原值范围内陈述。
- DERIVED：由 VERIFIED 值计算或整理出的结果；必须保留推导属性，不能升级为原始事实。
- STALE：有来源但已超过可接受时效；只能作为历史背景，不能支持当前动作。
- MISSING：没有可核验值；不得用常识、模型记忆或猜测补齐。
- 缺证时只能给出数据缺口和条件式建议，不输出具体金额、精确 NAV、确定性买卖点或交易执行指令。

【固定快照边界】
- 观察时间（analysis_observed_at）：${fullDateTimeStr()}
- 数据观察截至（snapshot_asOf）：${readSnapshotField(marketEnv, '数据截至')}
- 抓取时间（snapshot_fetchedAt）：${readSnapshotField(marketEnv, '抓取时间')}
- 本轮 single-shot 不调用工具；不能通过行情、搜索或 provider 工具为 MISSING/STALE 数据补证。
- 下方行情/搜索文本是固定输入快照；若其自身缺少来源、时间或状态，按 MISSING 处理。

【行情与搜索证据】
- 行情快照：${marketEnv || 'MISSING（未提供固定行情快照）'}
- 搜索上下文：${searchContext ? `STALE/DERIVED（仅作线索，需原文核验）\n${searchContext}` : 'MISSING（未提供可核验搜索上下文）'}
`;

export const buildFundAnalysisPrompt = (fund, profile, settings, marketEnv, searchContext) => {
  const safeFund = fund || {};
  const safeProfile = profile || {};
  const safeSettings = settings || {};
  const derived = safeProfile.fund_derived || {};
  const baseData = safeProfile.sec_header_base_data || [];
  const maxDrawdown = baseData.find(d => d.data_name === '最大回撤')?.data_value_str;
  const rank1y = derived.srank_l1y;
  const rank3y = derived.srank_l3y;
  const yieldHistory = derived.yield_history || [];
  const yieldStr = yieldHistory.length > 0
    ? yieldHistory.map(y => `${y.name}:${valueOrMissing(y.yield)}%`).join(', ')
    : 'MISSING';
  const netInvested = valueOrMissing(safeFund.netInvested);
  const currentValue = valueOrMissing(safeFund.currentValue);
  const profit = valueOrMissing(safeFund.profit);
  const totalInvested = finiteNumberOrNull(safeFund.totalInvested);
  const profitValue = finiteNumberOrNull(safeFund.profit);
  const profitRate = totalInvested != null && totalInvested > 0 && profitValue != null
    ? ((profitValue / totalInvested) * 100).toFixed(2)
    : 'MISSING';
  const cashFlows = formatCashFlows(safeFund.transactions);
  const cashFlowEvidence = safeFund.transactions?.length > 0 ? cashFlows : 'MISSING（未提供交易流水）';
  const idleFunds = numberOrMissing(safeSettings.idleFunds);
  const fundXirrValue = finiteNumberOrNull(safeFund.xirr);
  const fundSimpleReturnValue = finiteNumberOrNull(safeFund.simpleReturn);
  const fundXirr = fundXirrValue != null ? `${(fundXirrValue * 100).toFixed(2)}%` : 'MISSING';
  const fundSimpleReturn = fundSimpleReturnValue != null ? `${(fundSimpleReturnValue * 100).toFixed(2)}%` : 'MISSING';

  return `【分析角色】
你是基于证据的基金分析助手。只使用下方注入的固定快照，不把推测写成事实；先标注证据状态，再给出克制、可复核的风险分析。

${buildEvidenceContract(marketEnv, searchContext)}
【VERIFIED｜调用方注入的基金资料原值】
名称：${valueOrMissing(safeFund.name)} (${valueOrMissing(safeFund.fundCode)})

【DERIVED + STALE｜基金资料指标】
以下字段来自调用方的基金资料或其 fund_derived 结果，来源及更新时间未注入；只能作为待复核的历史线索，不能支持当前交易动作。
类型：${valueOrMissing(safeProfile.type_desc)}
近1年同类排名：${valueOrMissing(rank1y)}
近3年同类排名：${valueOrMissing(rank3y)}
最大回撤：${valueOrMissing(maxDrawdown)}
近期阶段表现：${yieldStr}

【VERIFIED｜账本与用户设置原值】
总投入本金：${netInvested}元
当前持仓市值：${currentValue}元
当前累计盈亏：${profit}元
空闲资金记录：${idleFunds}元
--- 历史交易流水 ---
${cashFlowEvidence}

【DERIVED｜仅供复核的计算结果】
盈亏率：${profitRate}%｜年化 XIRR：${fundXirr}｜简单收益率：${fundSimpleReturn}

【输出边界】
直接输出 Markdown，并在每个重要判断旁标注 VERIFIED、DERIVED、STALE 或 MISSING。

### 宏观与标的扫描
只根据有状态证据描述周期位置、风险与仍需核验的事项；若行情状态不是 READY，只列出数据缺口和条件式判断。

### 行为诊断与操作复盘
仅复盘已提供的交易流水。没有流水或时效不足时标记 MISSING/STALE，不推断用户行为，也不输出未被证据支持的裁决。

### 量化评估
区分基金资料原值与派生指标，说明计算边界、时效和缺失字段；评级只能是条件式、可撤回的判断。

### 风险边界与条件式建议
只说明“若 VERIFIED 数据满足某条件，则应重新核验或考虑某方向”的条件关系。禁止给出无证据的具体金额、精确 NAV、确定性买卖点或交易执行要求；证据不足时只输出数据缺口、需要核验的来源和下一步观察条件。
`;
};

export const buildPortfolioAnalysisPrompt = (portfolioStats, settings, marketEnv, searchContext) => {
  const safeStats = portfolioStats || {};
  const safeSettings = settings || {};
  const overallXirrValue = finiteNumberOrNull(safeStats.overallXirr);
  const overallSimpleReturnValue = finiteNumberOrNull(safeStats.overallSimpleReturn);
  const alphaValue = finiteNumberOrNull(safeStats.alpha);
  const deviationValue = finiteNumberOrNull(safeStats.deviationAmount);
  const overallXirr = overallXirrValue != null ? (overallXirrValue * 100).toFixed(2) : 'MISSING';
  const overallSimpleReturn = overallSimpleReturnValue != null ? (overallSimpleReturnValue * 100).toFixed(2) : 'MISSING';
  const alpha = alphaValue != null ? (alphaValue * 100).toFixed(2) : 'MISSING';
  const deviation = deviationValue != null ? deviationValue.toFixed(2) : 'MISSING';
  const totalCurrentValue = finiteNumberOrNull(safeStats.totalCurrentValue);

  const allocSummary = totalCurrentValue != null && totalCurrentValue > 0 && (safeStats.assetAllocationData || []).length > 0
    ? safeStats.assetAllocationData
      .map(a => {
        const value = finiteNumberOrNull(a.value);
        const ratio = value != null ? (value / totalCurrentValue) * 100 : null;
        return `${valueOrMissing(a.name)}: ${ratio == null ? 'MISSING' : ratio.toFixed(1)}%`;
      })
      .join('｜')
    : 'MISSING';

  const activeFundsStr = (safeStats.computedFundsWithMetrics || [])
    .filter(f => finiteNumberOrNull(f.currentValue) != null && finiteNumberOrNull(f.currentValue) > 0 && !f.isArchived)
    .map(f => {
      const invested = finiteNumberOrNull(f.totalInvested);
      const profit = finiteNumberOrNull(f.profit);
      const currentValue = finiteNumberOrNull(f.currentValue);
      const profitRate = invested != null && invested > 0 && profit != null
        ? ((profit / invested) * 100).toFixed(2)
        : 'MISSING';
      const xirr = finiteNumberOrNull(f.xirr);
      const xirrStr = xirr != null ? `${(xirr * 100).toFixed(2)}%` : 'MISSING';
      const cashFlows = f.transactions?.length > 0 ? formatCashFlows(f.transactions) : 'MISSING';
      const weight = totalCurrentValue != null && totalCurrentValue > 0 && currentValue != null
        ? ((currentValue / totalCurrentValue) * 100).toFixed(1)
        : 'MISSING';
      return `\n- 【DERIVED】资产：${valueOrMissing(f.name)}（代码: ${valueOrMissing(f.fundCode)}｜类型: ${classifyAssetClass(f.name || '')}｜占比: ${weight}%）
  当前市值：${Number.isFinite(currentValue) ? String(currentValue) : 'MISSING'}元｜累计盈亏率：${profitRate}%｜年化 XIRR：${xirrStr}
  【VERIFIED】操作流水：
  ${cashFlows.split('\n').join('\n  ')}`;
    }).join('\n') || 'MISSING（未提供当前持仓明细）';

  return `【分析角色】
你是基于证据的组合分析助手。只使用下方注入的固定快照，区分原始值、派生值、过期值和缺失值，不把模型推测写成事实。

${buildEvidenceContract(marketEnv, searchContext)}
【VERIFIED｜组合输入快照原值】
总投入净本金：${valueOrMissing(safeStats.totalInvested)}元
全盘当前总市值：${valueOrMissing(safeStats.totalCurrentValue)}元
全盘累计盈亏：${valueOrMissing(safeStats.totalProfit)}元
空闲资金记录：${numberOrMissing(safeSettings.idleFunds)}元

【DERIVED｜程序计算结果】
简单收益率：${overallSimpleReturn}%｜综合年化 XIRR：${overallXirr}%
对比基准超额收益 Alpha：${alpha}%｜偏离基准轨迹：${deviation}元
大类资产配置：${allocSummary}

【当前持仓明细】
${activeFundsStr}

【输出边界】
输出 Markdown；重要结论标注 VERIFIED、DERIVED、STALE 或 MISSING。缺证时只能给出数据缺口和条件式建议，不输出具体金额、精确 NAV、确定性买卖点或交易执行指令。

### 组合诊断
审查资产类型、集中度、同质化与 Alpha 来源；任何结论都必须说明证据状态和时效，无法核验时标记缺口。

### 存量资产的条件式复核
逐项说明在什么 VERIFIED 条件下应保留、重新审视或进一步核验；不得把名称相似、过期数据或缺失持仓当作事实。

### 再平衡风险边界
只讨论方向、约束和需要补齐的数据，不生成无证据的精确目标比例或金额。

### 空闲资金的条件式观察
不分配未被证据支持的金额，不生成精确价位；若当前没有 READY 证据，只列出保持待命的条件和待补数据。

### 数据缺口与复核清单
按高、中、低列出来源、时效、状态和下一次观察条件；缺失项不得被包装成确定性行动。
`;
};
