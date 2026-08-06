import { describe, expect, it } from 'vitest';

import { buildFullSystemPrompt } from '../utils/ai/prompts/system';

describe('market review system prompt', () => {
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

  it('requires a future entry playbook and a no-chase rule instead of a bare wait recommendation', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('entryPlaybook');
    expect(prompt).toContain('禁止追高');
    expect(prompt).toContain('入场窗口');
  });

  it('requires proactive opportunities to use one bounded and verified fund research chain', () => {
    const prompt = buildFullSystemPrompt();

    expect(prompt).toContain('机会方向→候选代码→批量数据→历史/风险→一次横向对比');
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
});
