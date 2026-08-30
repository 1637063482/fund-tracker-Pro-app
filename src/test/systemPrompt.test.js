// AI 运行时 Prompt 的市场复核与禁用指标安全边界测试
import { describe, expect, it } from 'vitest';

// ---
import { buildFundAnalysisPrompt, buildPortfolioAnalysisPrompt } from '../utils/ai/prompts/analysis';
import { buildInspectionPrompt } from '../utils/ai/prompts/inspection';
import {
  buildFullSystemPrompt,
  buildMarketDecisionSystemPrompt,
  buildProviderSystemPrompt,
} from '../utils/ai/prompts/system';
import { buildLatestStateWrapper } from '../utils/ai/prompts/wrapper';
import { defineTools } from '../utils/ai/tools-definitions';
import { TOOL_LABELS } from '../utils/ai/providers/shared';

describe('market review system prompt', () => {
  it('keeps the system prompt tool total aligned with the registered definitions', () => {
    const prompt = buildFullSystemPrompt();
    const definitions = defineTools({ serperApiKey: 'test', tavilyApiKey: 'test', exaApiKey: 'test' });

    expect(definitions).toHaveLength(27);
    expect(definitions.every(tool => Boolean(TOOL_LABELS[tool.function.name]))).toBe(true);
    expect(prompt).toContain('共 27 个工具');
    expect(prompt).not.toContain('共 26 个工具');
    expect(prompt).toContain('versions 子集合');
    expect(prompt).toContain('不信任当前指针');
  });

  it('requires uncertainty framework for degraded or missing evidence', () => {
    const prompt = buildFullSystemPrompt();
    const facts = prompt.indexOf('已知事实');
    const blindSpots = prompt.indexOf('数据盲区');
    const ifThen = prompt.indexOf('If-Then');
    const invalidators = prompt.indexOf('失效条件');
    const verifyNext = prompt.indexOf('下一步验证');
    const confidence = prompt.indexOf('置信等级');

    expect(facts).toBeGreaterThanOrEqual(0);
    expect(blindSpots).toBeGreaterThan(facts);
    expect(ifThen).toBeGreaterThan(blindSpots);
    expect(invalidators).toBeGreaterThan(ifThen);
    expect(verifyNext).toBeGreaterThan(invalidators);
    expect(confidence).toBeGreaterThan(verifyNext);
    expect(prompt).toContain('不得把 DATA_GAP 描述成 READY');
    expect(prompt).toContain('不得输出数字概率');
  });

  it('treats prior model replies as reusable strategy context, not adversarial false facts', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('MODEL_HISTORY_CONTEXT');
    expect(prompt).toContain('HISTORICAL_STRATEGY_CONTEXT');
    expect(prompt).toContain('REVALIDATE_CURRENT_DATA');
    expect(prompt).not.toContain('MODEL_HISTORY_NOT_CURRENT_FACT');
    expect(prompt).not.toContain('HISTORICAL_MODEL_INFERENCE');
  });

  it('documents full capability routing without a lightweight or read-only tool mode', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('[CAPABILITY_ROUTING]');
    expect(prompt).toContain('完整上下文、完整数据和全部已注册工具');
    expect(prompt).not.toContain('MARKET_DECISION_ANALYSIS');
    expect(prompt).toContain('由用户人工确认或拒绝');
    expect(prompt).not.toContain('LIGHT_MARKET_OUTLOOK');
  });

  it('keeps the legacy market decision prompt as a non-restrictive compatibility alias', () => {
    const prompt = buildMarketDecisionSystemPrompt();

    expect(prompt).toContain('不再用于能力裁剪');
    expect(prompt).toContain('完整暴露所有已注册工具和数据');
    expect(prompt).not.toContain('不得因为用户没有显式写出“只读”');
    expect(prompt).toContain('MARKET_DECISION_ANALYSIS');
    expect(prompt).toContain('最小证据覆盖合同');
    expect(prompt).toContain('趋势（上证+成长代表，日/周结构）');
    expect(prompt).toContain('量价与宽度');
    expect(prompt).toContain('主力资金上下文');
    expect(prompt).toContain('近期正式复核历史');
    expect(prompt).toContain('宏观/跨资产/新闻按相关性调用');
    expect(prompt).toContain('POC/VA DISABLED 不得视为整体分析失败');
    expect(prompt).toContain('## 结论与当前姿态');
    expect(prompt).toContain('## 核心证据看板');
    expect(prompt).toContain('维度|数据|解读|证据状态');
    expect(prompt).toContain('## 未来 7 / 20 个交易日情景');
    expect(prompt).toContain('情景|触发条件|应对|失效条件|置信度');
    expect(prompt).toContain('## 对当前组合的含义与条件式行动');
    expect(prompt).toContain('## 反证、盲区与下一次复核触发');
    expect(prompt).toContain('不按工具轮数决定完成');
    expect(prompt).toContain('用户确认前不落地');
    expect(prompt).not.toContain('一轮并行调用已经覆盖上述可用证据时可以结束');
    expect(prompt).not.toContain('MARKET_DECISION_WRITE_TOOL_NOT_ALLOWED');
    expect(prompt).toContain('content 中不得出现 claims、proposedActions 或 evidenceRefs 字段');
  });

  it('gives DeepSeek direct GFM output instructions without the JSON envelope rule', () => {
    const prompt = buildProviderSystemPrompt('deepseek');

    expect(prompt).toContain('完整、可读的 GitHub-Flavored Markdown（GFM）');
    expect(prompt).toContain('本轮最终回答必须直接输出完整');
    expect(prompt).not.toContain('本轮最终回答必须是单个 JSON object');
    expect(prompt).not.toContain('JSON object');

    const analysisPrompt = buildProviderSystemPrompt('deepseek', '单基分析专用指令');
    expect(analysisPrompt).toContain('单基分析专用指令');
    expect(analysisPrompt).toContain('本轮最终回答必须直接输出完整');
    expect(analysisPrompt).not.toContain('JSON object');
  });

  it('uses the risk-permission boundary instead of the legacy additive scorecard', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('市场风险许可（CIO 边界，不是交易机器人）');
    expect(prompt).toContain('TREND_ALLOWED：12%');
    expect(prompt).not.toContain('F1+F2+F3+F4=35+25+25+15=100');
    expect(prompt).not.toContain('get_cross_asset_data空/异常→F4取7分中性');
    expect(prompt).not.toContain('F3强制归0');
    expect(prompt).not.toContain('动量修正(±10)');
    expect(prompt).not.toContain('评分单行压缩');
    expect(prompt).not.toContain('直接打分');
  });

  it('requires standard GFM tables instead of bare-pipe pseudo-columns for repeated output', () => {
    const prompt = buildFullSystemPrompt();
    const marketDecisionPrompt = buildMarketDecisionSystemPrompt();

    expect(prompt).toContain('多个可比对象或“证据看板/情景/操作”必须使用标准 GFM 表格');
    expect(prompt).toContain('表头行+---分隔行+数据行');
    expect(prompt).toContain('|基金/标的|操作|金额|理由|');
    expect(prompt).toContain('|---|---|---|---|');
    expect(prompt).toContain('|<名称>|<BUY/SELL/HOLD>|<金额或DATA_GAP>|<简短理由>|');
    expect(marketDecisionPrompt).toContain('|<维度>|<数据或DATA_GAP>|<支持/反证解读>|<READY/DEGRADED/MISSING>|');
    expect(marketDecisionPrompt).toContain('|<RISK_ON/RANGE/RISK_OFF>|<可观察触发>|<条件式应对>|<失效条件>|<LOW/MEDIUM/HIGH/UNKNOWN>|');
    expect(prompt).not.toContain('多基金操作建议单行:基金名|操作|金额|理由(≤10字)');
    expect(prompt).not.toContain('每行 | 分隔多个子项');
  });

  it('requires an explicit operating decision and change triggers rather than vague hold', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('不要只写“持有/观望”');
    expect(prompt).toContain('改变判断的触发条件');
  });

  it('requires a falsifiable 7- and 20-trading-day outlook for later review', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('7 个交易日');
    expect(prompt).toContain('20 个交易日');
    expect(prompt).toContain('失效条件');
    expect(prompt).toContain('outlook7d');
    expect(prompt).toContain('outlook20d');
    expect(prompt).toContain('evidenceSources');
  });

  it('keeps intraday alerts from upgrading risk and makes close reviews compare the prior official permission', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('INTRADAY_ALERT');
    expect(prompt).toContain('盘中预警不得提高');
    expect(prompt).toContain('CLOSE_OFFICIAL');
    expect(prompt).toContain('previousPermission');
  });

  it('requires an explicit radar readiness marker before treating the market block as injected', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('RADAR_PREFETCH_STATUS=READY');
    expect(prompt).toContain('RADAR_EVIDENCE_STATUS=MISSING');
  });

  it('describes six raw main-flow amounts as bounded context and removes Northbound runtime evidence', () => {
    const prompt = buildFullSystemPrompt();
    expect(prompt).toContain('MAIN_FUND_FLOW');
    expect(prompt).toContain('f135');
    expect(prompt).toContain('f136');
    expect(prompt).toContain('f137');
    expect(prompt).toContain('f138');
    expect(prompt).toContain('f139');
    expect(prompt).toContain('f140');
    expect(prompt).toContain('EASTMONEY_RAW_UNVERIFIED');
    expect(prompt).toContain('amountContextUsable');
    expect(prompt).toContain('可用于带盲区的上下文分析');
    expect(prompt).toContain('不可用于评分');
    expect(prompt).toContain('不可用于交易动作');
    expect(prompt).toContain('DEGRADED_CONTEXT_ONLY');
    expect(prompt).not.toContain('NORTHBOUND_DAILY_TURNOVER');
    expect(prompt).not.toContain('北向');
    expect(prompt).not.toMatch(/f136[-–]f140.*北向|北向.*f136[-–]f140/i);
  });

  it('describes Archive MAIN_FUND_FLOW as six raw fields with context-only limits', () => {
    const tool = defineTools({}).find(item => item.function.name === 'get_archive_market_history');
    expect(tool.function.description).toContain('f135');
    expect(tool.function.description).toContain('f136');
    expect(tool.function.description).toContain('f137');
    expect(tool.function.description).toContain('f138');
    expect(tool.function.description).toContain('f139');
    expect(tool.function.description).toContain('f140');
    expect(tool.function.description).toContain('上下文');
    expect(tool.function.description).not.toContain('NORTHBOUND_DAILY_TURNOVER');
  });

  it('requires a future entry playbook and a no-chase rule instead of a bare wait recommendation', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('entryPlaybook');
    expect(prompt).toContain('禁止追高');
    expect(prompt).toContain('入场窗口');
  });

  it('requires write tools to reference actual read-tool call ids', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('evidenceRefs');
    expect(prompt).toContain('call.id');
    expect(prompt).toContain('READY_BACKED');
    expect(prompt).toContain('DATA_GAP');
  });

  it('describes degraded todo and memo cards as confirmation-gated candidates', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('候选 TODO/MEMO 卡');
    expect(prompt).toContain('TODO 可以包含金额');
    expect(prompt).toContain('必须显式标记 DATA_GAP/盲区/条件');
    expect(prompt).toContain('只能在用户确认后创建待办');
    expect(prompt).toContain('不代表交易授权，不得自动记账或执行');
    expect(prompt).toContain('真实 ledger/交易写入仍 fail-closed');
    expect(prompt).toContain('备忘录也必须明确盲区');
    expect(prompt).not.toContain('证据非 READY 时，卡片只能记录盲区、复核条件或观察动作，不得包含买卖金额');
  });

  it('stages full market review evidence and keeps expected boundaries non-blocking', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('首轮只取趋势（日线/周线）、匹配估值、近期正式复核和机会池');
    expect(prompt).toContain('先读取首轮结果，再按当前论点分轮补充辅助证据');
    expect(prompt).toContain('每个补证轮次优先只补一类');
    expect(prompt).toContain('若另一个核心结论仍明确依赖其他证据，可进入下一轮');
    expect(prompt).toContain('不得限制最终分析深度');
    expect(prompt).not.toContain('按当前论点至多补充一类辅助证据');
    expect(prompt).toContain('新闻仅在用户询问事件/政策/新闻，或核心数据出现需要解释的异常时调用');
    expect(prompt).toContain('跨资产/债券仅当论点确实依赖汇率、商品或利率时调用');
    expect(prompt).toContain('未调用不等于 DATA_GAP');
    expect(prompt).toContain('DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE');
    expect(prompt).toContain('NEWS_CONTEXT_ONLY');
    expect(prompt).toContain('DEGRADED 只限制依赖该证据的硬许可或精确金额');
    expect(prompt).toContain('READY K线仍可支持 If-Then');
    expect(prompt).toContain('完成市场复核后必须调用 store_scoring_snapshot 保存 snapshot');
    expect(prompt).toContain('必须通过 manage_plan_todo 生成待用户确认的观察/复核卡片');
    expect(prompt).toContain('必须通过 update_decision_memo 生成待确认的策略备忘候选');
    expect(prompt).toContain('不得声称已执行');
    expect(prompt).toContain('第11条的7/20观察/复核卡片是例外');
    expect(prompt).toContain('证据非 READY 时卡片可以保留带金额的待确认候选');
    expect(prompt).toContain('必须显式标记 DATA_GAP/盲区/复核条件');
    expect(prompt).toContain('真实 ledger/交易写入仍 fail-closed');
    expect(prompt).not.toContain('证据非 READY 时卡片只能记录盲区/复核条件，不带买卖金额');
  });

  it('requires proactive opportunities to use one bounded and verified fund research chain', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('机会方向→候选代码→批量数据→原始历史序列→一次基础资料横向对比');
    expect(prompt).toContain('get_market_opportunities');
    expect(prompt).toContain('upsert_market_opportunities');
    expect(prompt).toContain('不设置固定数量上限');
    expect(prompt).toContain('不得用 manage_plan_todo 承载市场机会');
    expect(prompt).toContain('今日新机会扫描');
    expect(prompt).toContain('今日无新增机会');
    expect(prompt).toContain('未保存候选');
    expect(prompt).toContain('不得因机会池读取失败而跳过当天的新机会扫描');
    expect(prompt).toContain('不得自动记账');
    expect(prompt).toContain('DATA_GAP');
  });

  it('does not advertise disabled financial metrics or let the model reconstruct them', () => {
    const systemPrompt = buildFullSystemPrompt();
    const fundPrompt = buildFundAnalysisPrompt({}, {}, {}, '', '');
    const portfolioPrompt = buildPortfolioAnalysisPrompt({}, {}, '', '');
    const toolText = defineTools({}).map(tool => tool.function.description).join('\n');
    const promptText = `${systemPrompt}\n${fundPrompt}\n${portfolioPrompt}`;

    expect(promptText).toContain('DISABLED');
    expect(promptText).toContain('不得用 execute_javascript、心算或改名近似重新构造');
    expect(promptText).not.toMatch(/信用利差方向|利差收窄|利差走阔|金叉|死叉|背离|Value Area|筹码|NAV水平相关性|相关性：|信息比率|\bIR\b/);
    expect(promptText).toContain('POC/VA 继续禁用');
    expect(promptText).toContain('至少20个同日收益率样本');
    expect(toolText).toContain('DISABLED');
    expect(toolText).toContain('不得重建任何已禁用的金融派生指标');
    expect(toolText).not.toMatch(/相关性计算|相关性分析/);
  });

  it('keeps the runtime inspection request inside the same disabled-metric boundary', () => {
    const inspectionPrompt = buildInspectionPrompt();

    expect(inspectionPrompt).toContain('市场风险许可');
    expect(inspectionPrompt).toContain('ATR/RSI');
    expect(inspectionPrompt).toContain('DATA_GAP');
    expect(inspectionPrompt).not.toMatch(/完整打分|得分矩阵|年筹码|筹码验证|筹码支撑|MDD|信息比率|\bIR\b|MACD|POC|Value Area|相关性矩阵/);
  });

  it('labels the goal-relative return gap accurately in the latest-state wrapper', () => {
    const wrapper = buildLatestStateWrapper('', '', {
      monthsLeft: 12,
      requiredMonthly: 0,
      alpha: 0.02,
      deviationAmount: 10,
      totalCurrentValue: 100,
      totalProfit: 0,
      overallXirr: 0.07,
      overallSimpleReturn: 0.05,
    }, {
      idleFunds: 0,
      targetAmount: 1000,
      targetAnnualRate: 5,
    }, '', '', '', '检查组合');

    expect(wrapper).toContain('年化XIRR相对目标差: 2.00%');
    expect(wrapper).not.toMatch(/\bAlpha\b/);
  });

  it('injects dynamic answer-contract state into the latest wrapper', () => {
    const wrapper = buildLatestStateWrapper('', '', {
      totalProfit: 0,
      alpha: 0,
      deviationAmount: 0,
      totalCurrentValue: 0,
      overallXirr: 0,
      overallSimpleReturn: 0,
    }, {}, '', '', '', '请给出条件式分析');

    expect(wrapper).toContain('ANSWER_CONTRACT');
    expect(wrapper).toContain('claims');
    expect(wrapper).toContain('evidenceRefs');
    expect(wrapper).toContain('正文逐字保留');
  });

  it('teaches scoped evidence references for entity and field-level claims', () => {
    const prompt = buildFullSystemPrompt();
    const wrapper = buildLatestStateWrapper('', '', {
      totalProfit: 0,
      alpha: 0,
      deviationAmount: 0,
      totalCurrentValue: 0,
      overallXirr: 0,
      overallSimpleReturn: 0,
    }, {}, '', '', '', 'scope');

    expect(prompt).toContain('entityRefs');
    expect(prompt).toContain('fieldRefs');
    expect(wrapper).toContain('entityRefs');
    expect(wrapper).toContain('fieldRefs');
  });
});
