import { describe, expect, it, vi } from 'vitest';

import {
  CIO_RISK_POLICY_PROMPT,
  EQUITY_RISK_PERMISSIONS,
  getEquityRiskPermission,
  normalizeMarketAssessment,
} from '../utils/ai/market-policy';
import { TOOL_LABELS } from '../utils/ai/providers/shared';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

describe('equity market risk policy', () => {
  it('keeps the user-approved 12% equity hard cap in the most permissive state', () => {
    expect(getEquityRiskPermission('TREND_ALLOWED')).toMatchObject({
      code: 'TREND_ALLOWED',
      equityCeilingPct: 12,
      allowNewRisk: true,
    });
    expect(Math.max(...EQUITY_RISK_PERMISSIONS.map(item => item.equityCeilingPct))).toBe(12);
  });

  it('does not permit new equity risk in blocked or defensive states', () => {
    expect(getEquityRiskPermission('BLOCK').allowNewRisk).toBe(false);
    expect(getEquityRiskPermission('DEFENSIVE').allowNewRisk).toBe(false);
  });

  it('does not silently substitute an unknown permission', () => {
    expect(getEquityRiskPermission('UNKNOWN')).toBeNull();
  });

  it('clamps a persisted assessment to its permission ceiling and the absolute 12% cap', () => {
    expect(normalizeMarketAssessment({
      permission: 'NEUTRAL',
      equityCeilingPct: 99,
      allowNewRisk: true,
      dataAsOf: '2026-08-02T15:00:00+08:00',
      outlook7d: { scenario: 'RANGE', confidence: 'MEDIUM', rationale: '广度分化', invalidation: '跌破前低' },
      outlook20d: { scenario: 'RISK_ON', confidence: 'LOW', rationale: '估值较低', invalidation: '趋势转弱' },
      evidence: '日线与广度',
      counterEvidence: '成交额不足',
      dataGaps: '无历史微观数据',
      recommendedPace: '分两次',
      changeTriggers: '广度连续改善',
      entryPlaybook: {
        posture: 'WAIT_FOR_TRIGGER',
        rationale: '不追高，等待确认。',
        noChaseRule: '未回踩确认时新增风险为0。',
        nextReviewTrigger: '回撤至关键区间后复核。',
        plans: [{
          target: '权益资产', targetType: 'MARKET', action: 'WAIT',
          entryWindow: '回撤至关键区间', trigger: '广度改善',
          amountPlan: '新增风险为0，确认后分批', invalidation: '跌破前低', expiry: '下次收盘复核前',
        }],
      },
      evidenceSources: [{ source: '市场雷达', asOf: '2026-08-02T15:00:00+08:00', url: '', role: 'SUPPORT' }],
    })).toMatchObject({
      permission: 'NEUTRAL',
      equityCeilingPct: 8,
      allowNewRisk: true,
    });
    expect(normalizeMarketAssessment({ permission: 'UNKNOWN' })).toBeNull();
  });

  it('keeps every permission and ceiling visible to the system prompt', () => {
    for (const permission of EQUITY_RISK_PERMISSIONS) {
      expect(CIO_RISK_POLICY_PROMPT).toContain(permission.code);
      expect(CIO_RISK_POLICY_PROMPT).toContain(`${permission.equityCeilingPct}%`);
    }
  });

  it('requires an auditable market assessment rather than the legacy scorecard snapshot', () => {
    const snapshotTool = defineTools({}).find(tool => tool.function.name === 'store_scoring_snapshot');
    const schema = snapshotTool.function.parameters;

    expect(schema.required).toContain('marketAssessment');
    expect(schema.properties.marketAssessment.required).toEqual(expect.arrayContaining([
      'permission', 'equityCeilingPct', 'allowNewRisk', 'dataAsOf',
      'outlook7d', 'outlook20d', 'evidence', 'counterEvidence', 'dataGaps',
      'recommendedPace', 'changeTriggers', 'entryPlaybook', 'evidenceSources',
    ]));
    expect(schema.properties.marketAssessment.properties.equityCeilingPct.maximum).toBe(12);
    expect(schema.properties.marketAssessment.properties.entryPlaybook.properties.plans.items.properties.targetType.enum).toEqual(['MARKET']);
    expect(schema.properties.marketAssessment.properties.outlook7d.required).toEqual([
      'scenario', 'confidence', 'rationale', 'invalidation',
    ]);
    expect(schema.properties.marketAssessment.properties.evidenceSources.items.required).toEqual([
      'source', 'asOf', 'url', 'role',
    ]);
    expect(snapshotTool.function.description).toContain('市场复核快照');
    expect(snapshotTool.function.description).toContain('决策摘要');
    expect(snapshotTool.function.description).not.toContain('双核打分');

    const microstructureTool = defineTools({}).find(tool => tool.function.name === 'get_market_microstructure');
    expect(microstructureTool.function.description).not.toContain('必调');
    expect(microstructureTool.function.description).not.toContain('F3');
    expect(TOOL_LABELS.get_recent_scores).toContain('市场复核');
    expect(TOOL_LABELS.store_scoring_snapshot).toContain('市场复核');
  });

  it('labels GC001 and GC007 as exchange-repo proxies rather than interbank DR rates', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        liquidity: {
          ON_level: 'normal', ON_rate: 1.2, ON_change_bp: 1,
          DR007_proxy_level: 'normal', DR007_proxy_rate: 1.8, DR007_change_bp: 2,
        },
        derivatives: {}, overall_signal: 'N/A',
      }),
    }));
    try {
      const result = await HANDLER_MAP.get('get_market_microstructure')({
        args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
      });
      const tool = defineTools({}).find(item => item.function.name === 'get_market_microstructure');
      expect(result.output).toContain('交易所回购代理');
      expect(result.output).not.toContain('银行间流动性');
      expect(result.output).not.toContain('银行间 DR007');
      expect(tool.function.description).toContain('交易所回购代理');
      expect(tool.function.description).not.toContain('银行间流动性');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('requires a verifiable fund candidate before creating a market opportunity plan', () => {
    const tools = defineTools({ serperApiKey: 'test-key' });
    const candidateSearch = tools.find(tool => tool.function.name === 'search_fund_products');
    const todoTool = tools.find(tool => tool.function.name === 'manage_plan_todo');

    expect(candidateSearch.function.description).toContain('基金代码');
    expect(candidateSearch.function.description).toContain('来源 URL');
    expect(todoTool.function.parameters.properties.plans.items.properties.marketOpportunity).toEqual({ type: 'boolean' });
    expect(TOOL_LABELS.search_fund_products).toContain('候选基金');
  });

  it('requires action cards to declare pipeline evidence dependencies', () => {
    const tools = defineTools({});
    const todoSchema = tools.find(tool => tool.function.name === 'manage_plan_todo')
      .function.parameters.properties.plans.items;
    const memoSchema = tools.find(tool => tool.function.name === 'update_decision_memo')
      .function.parameters;
    const snapshotSchema = tools.find(tool => tool.function.name === 'store_scoring_snapshot')
      .function.parameters;

    expect(todoSchema.required).toEqual(expect.arrayContaining(['evidenceMode', 'evidenceRefs']));
    expect(todoSchema.properties.evidenceMode.enum).toEqual(['READY_BACKED', 'DATA_GAP']);
    expect(todoSchema.properties.evidenceMode.description).toContain('候选待办卡');
    expect(todoSchema.properties.evidenceMode.description).toContain('不代表交易授权');
    expect(todoSchema.properties.evidenceRefs.items).toEqual({ type: 'string' });
    expect(memoSchema.required).toEqual(expect.arrayContaining(['evidenceMode', 'evidenceRefs']));
    expect(memoSchema.properties.evidenceMode.description).toContain('备忘录候选卡');
    expect(snapshotSchema.required).toContain('evidenceRefs');
  });

  it('separates market opportunity records from user todo plans', () => {
    const tools = defineTools({ serperApiKey: 'test-key' });
    const readOpportunities = tools.find(tool => tool.function.name === 'get_market_opportunities');
    const writeOpportunities = tools.find(tool => tool.function.name === 'upsert_market_opportunities');

    expect(readOpportunities.function.description).toContain('独立市场机会');
    expect(writeOpportunities.function.description).toContain('不创建待办');
    const opportunitySchema = writeOpportunities.function.parameters.properties.opportunities.items;
    expect(opportunitySchema.required).toEqual(expect.arrayContaining([
      'opportunityKey', 'title', 'targetType', 'status', 'entryTrigger', 'invalidation', 'dataAsOf',
    ]));
    expect(opportunitySchema.properties.status.enum).toEqual([
      'WATCHING', 'ARMED', 'ENTERABLE', 'INVALIDATED', 'DISMISSED',
    ]);
  });

  it('blocks a market opportunity from being written as a buy plan', async () => {
    const result = await HANDLER_MAP.get('manage_plan_todo')({
      args: { plans: [{ marketOpportunity: true, tradeDirection: 'buy', fundCode: '000001', fundName: '候选基金' }] },
    });

    expect(result.pendingActions).toEqual([]);
    expect(result.output).toContain('只能创建观察计划');
  });
});
