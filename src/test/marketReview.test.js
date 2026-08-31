import { describe, expect, it } from 'vitest';

import {
  buildMarketReviewDigest,
  classifySnapshotForArchive,
  getDailyMarketReviewId,
  isActiveMarketSession,
  normalizeMarketReviewTiming,
  normalizeMarketReview,
  selectLatestMarketReviews,
} from '../utils/ai/market-policy';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const makeAssessment = (permission = 'NEUTRAL') => ({
  permission,
  equityCeilingPct: permission === 'DEFENSIVE' ? 5 : 8,
  allowNewRisk: permission !== 'DEFENSIVE',
  dataAsOf: '2026-08-02T15:00:00+08:00',
  outlook7d: { scenario: 'RANGE', confidence: 'MEDIUM', rationale: '广度分化', invalidation: '跌破前低' },
  outlook20d: { scenario: 'RISK_ON', confidence: 'LOW', rationale: '估值较低', invalidation: '趋势转弱' },
  evidence: '日线与广度',
  counterEvidence: '成交额不足',
  dataGaps: '无历史微观数据',
  recommendedPace: '分两次',
  changeTriggers: '广度连续改善',
  evidenceSources: [{ source: '市场雷达', asOf: '2026-08-02T15:00:00+08:00', url: '', role: 'SUPPORT' }],
  entryPlaybook: {
    posture: 'WAIT_FOR_TRIGGER',
    rationale: '当前不追高，等待回撤或确认。',
    noChaseRule: '指数快速上冲但未回踩确认时，新增风险为 0。',
    nextReviewTrigger: '回撤至关键区间或广度连续两日改善后复核。',
    plans: [{
      target: '红利低波风格',
      targetType: 'MARKET',
      action: 'REENTER',
      entryWindow: '基金净值回撤至 MA20 附近',
      trigger: '市场许可允许新增风险且广度改善',
      amountPlan: '分两次，每次不超过可用风险预算的一半',
      invalidation: '跌破前低且广度继续恶化',
      expiry: '下次收盘正式复核前有效',
    }],
  },
});

describe('market review metadata', () => {
  it('allows intraday alerts only during an active A-share session', () => {
    expect(isActiveMarketSession(new Date('2026-08-28T02:00:00.000Z'))).toBe(true);
    expect(isActiveMarketSession(new Date('2026-08-28T04:00:00.000Z'))).toBe(false);
    expect(isActiveMarketSession(new Date('2026-08-30T02:00:00.000Z'))).toBe(false);
  });

  it('keeps an intraday alert during an active session but converts it to the latest close afterwards', () => {
    const activeReview = normalizeMarketReviewTiming({
      date: '2026-08-28', reviewType: 'INTRADAY_ALERT',
      evidenceMode: 'READY_BACKED', evidenceStatus: 'READY',
      evidenceTrace: [{ status: 'READY', observedAt: '2026-08-28T02:00:00.000Z' }],
      marketAssessment: { dataAsOf: '2026-08-28T02:00:00.000Z' },
    }, new Date('2026-08-28T02:30:00.000Z'));
    expect(activeReview).toMatchObject({ date: '2026-08-28', reviewType: 'INTRADAY_ALERT' });

    const afterCloseReview = normalizeMarketReviewTiming({
      date: '2026-08-28', reviewType: 'INTRADAY_ALERT',
      evidenceMode: 'READY_BACKED', evidenceStatus: 'READY',
      evidenceTrace: [{ status: 'READY', observedAt: '2026-08-28T07:00:00.000Z' }],
      marketAssessment: { dataAsOf: '2026-08-28T07:00:00.000Z' },
    }, new Date('2026-08-28T08:00:00.000Z'));
    expect(afterCloseReview).toMatchObject({ date: '2026-08-28', reviewType: 'CLOSE_OFFICIAL' });
  });

  it('degrades an after-hours intraday request when no READY close evidence exists', () => {
    const review = normalizeMarketReviewTiming({
      date: '2026-08-28', reviewType: 'INTRADAY_ALERT',
      evidenceMode: 'READY_BACKED', evidenceStatus: 'READY',
      evidenceTrace: [{ status: 'READY', observedAt: '2026-08-28T06:00:00.000Z' }],
      marketAssessment: { dataAsOf: '2026-08-28T06:00:00.000Z' },
    }, new Date('2026-08-28T08:00:00.000Z'));
    expect(review).toMatchObject({ date: '2026-08-28', reviewType: 'DEGRADED_ATTEMPT' });
  });

  it('keeps a close review official when non-ready evidence is explicitly optional context', () => {
    const review = normalizeMarketReviewTiming({
      date: '2026-08-28', reviewType: 'CLOSE_OFFICIAL',
      evidenceMode: 'READY_BACKED', evidenceStatus: 'READY',
      evidenceTrace: [
        { status: 'READY', requiredFor: ['MARKET_PERMISSION'], observedAt: '2026-08-28T07:00:00.000Z' },
        {
          status: 'DEGRADED', requiredFor: ['OPTIONAL_CONTEXT'], reason: 'MISSING_PREVIOUS_CLOSE',
          observedAt: '2026-08-28T07:00:00.000Z',
        },
      ],
      marketAssessment: { dataAsOf: '2026-08-28T07:00:00.000Z' },
    }, new Date('2026-08-28T08:00:00.000Z'));

    expect(review).toMatchObject({ date: '2026-08-28', reviewType: 'CLOSE_OFFICIAL' });
  });

  it('degrades a close review when non-ready core market evidence is referenced', () => {
    const review = normalizeMarketReviewTiming({
      date: '2026-08-28', reviewType: 'CLOSE_OFFICIAL',
      evidenceMode: 'READY_BACKED', evidenceStatus: 'READY',
      evidenceTrace: [
        { status: 'READY', requiredFor: ['MARKET_PERMISSION'], observedAt: '2026-08-28T07:00:00.000Z' },
        {
          status: 'DEGRADED', requiredFor: ['MARKET_PERMISSION'], reason: 'MISSING_MARKET',
          observedAt: '2026-08-28T07:00:00.000Z',
        },
      ],
      marketAssessment: { dataAsOf: '2026-08-28T07:00:00.000Z' },
    }, new Date('2026-08-28T08:00:00.000Z'));

    expect(review).toMatchObject({ date: '2026-08-28', reviewType: 'DEGRADED_ATTEMPT' });
  });

  it('uses the review date as the single document ID for both intraday and close reviews', () => {
    expect(getDailyMarketReviewId('2026-08-03')).toBe('2026-08-03');
  });

  it('keeps only the newest record for each date when reading pre-existing duplicated history', () => {
    const latest = selectLatestMarketReviews([
      { id: 'old-alert', date: '2026-08-02', createdAt: '2026-08-02T10:00:00+08:00' },
      { id: 'latest-close', date: '2026-08-02', createdAt: '2026-08-02T15:00:00+08:00' },
      { id: 'prior-close', date: '2026-08-01', createdAt: '2026-08-01T15:00:00+08:00' },
    ]);

    expect(latest.map(review => review.id)).toEqual(['latest-close', 'prior-close']);
  });

  it('does not let a degraded attempt replace a same-day formal review in history', () => {
    const latest = selectLatestMarketReviews([
      {
        id: 'official',
        date: '2026-08-02',
        createdAt: '2026-08-02T15:00:00+08:00',
        reviewType: 'CLOSE_OFFICIAL',
      },
      {
        id: 'degraded',
        date: '2026-08-02',
        createdAt: '2026-08-02T16:00:00+08:00',
        reviewType: 'DEGRADED_ATTEMPT',
        evidenceStatus: 'DEGRADED',
      },
    ]);

    expect(latest.map(review => review.id)).toEqual(['official']);
  });

  it('keeps a degraded attempt visible when no same-day formal review exists', () => {
    const latest = selectLatestMarketReviews([
      {
        id: 'degraded-only',
        date: '2026-08-03',
        createdAt: '2026-08-03T15:00:00+08:00',
        reviewType: 'DEGRADED_ATTEMPT',
        evidenceStatus: 'DEGRADED',
        assessmentContext: { dataGaps: '成交额尚未归档' },
      },
    ]);

    expect(latest.map(review => review.id)).toEqual(['degraded-only']);
  });

  it('builds a visible degraded digest instead of an empty history card', () => {
    const digest = buildMarketReviewDigest({
      date: '2026-08-03',
      createdAt: '2026-08-03T15:00:00+08:00',
      reviewType: 'DEGRADED_ATTEMPT',
      requestedReviewType: 'CLOSE_OFFICIAL',
      changeReason: '成交额官方归档缺失',
      assessmentContext: {
        dataAsOf: '2026-08-03',
        dataGaps: '成交额与量价分布未达到 READY',
        changeTriggers: '下一交易日补齐成交额后复核',
      },
    });

    expect(digest).toMatchObject({
      reviewType: 'DEGRADED_ATTEMPT',
      requestedReviewType: 'CLOSE_OFFICIAL',
      evidenceStatus: 'DEGRADED',
      dataGaps: '成交额与量价分布未达到 READY',
      changeTriggers: '下一交易日补齐成交额后复核',
    });
  });

  it('rejects an index observation from the trade-plan tool', async () => {
    const result = await HANDLER_MAP.get('manage_plan_todo')({
      args: {
        plans: [{
          manageType: 'add',
          fundCode: '000001',
          fundName: '上证指数',
          tradeDirection: 'observe',
          condition: '下一交易日收盘复核',
          requiresConfirmation: true,
        }],
      },
    });

    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({
      status: 'ERROR',
      reason: 'INDEX_TARGET_NOT_TRADEABLE',
    });
    expect(result.output).toContain('指数');
  });

  it('does not treat the mutual fund code 000001 as the index when its name is a fund', async () => {
    const result = await HANDLER_MAP.get('manage_plan_todo')({
      args: {
        plans: [{
          manageType: 'add',
          fundCode: '000001',
          fundName: '华夏成长混合',
          tradeDirection: 'observe',
          condition: '2026-08-31 收盘复核',
          requiresConfirmation: true,
        }],
      },
    });

    expect(result.pendingActions).toEqual([
      expect.objectContaining({ fundCode: '000001', fundName: '华夏成长混合', toolType: 'todo' }),
    ]);
  });

  it('projects a market review into a compact decision digest without source URLs or account totals', () => {
    const digest = buildMarketReviewDigest({
      date: '2026-08-03',
      createdAt: '2026-08-03T15:08:00+08:00',
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'NEUTRAL',
      permissionChanged: false,
      changeReason: 'no new traceable evidence',
      totalValue: 465000,
      totalProfit: 11139,
      overallXirr: 0.02,
      marketAssessment: makeAssessment(),
    });

    expect(digest).toMatchObject({
      date: '2026-08-03',
      reviewType: 'CLOSE_OFFICIAL',
      permission: 'NEUTRAL',
      equityCeilingPct: 8,
      allowNewRisk: true,
      outlook7d: { scenario: 'RANGE', confidence: 'MEDIUM' },
      outlook20d: { scenario: 'RISK_ON', confidence: 'LOW' },
      entryPlaybook: {
        posture: 'WAIT_FOR_TRIGGER',
        plans: [{ target: '红利低波风格', action: 'REENTER' }],
      },
    });
    expect(digest.evidenceSources).toEqual([{
      source: '市场雷达',
      asOf: '2026-08-02T15:00:00+08:00',
      role: 'SUPPORT',
    }]);
    expect(digest).not.toHaveProperty('marketAssessment');
    expect(digest).not.toHaveProperty('totalValue');
    expect(digest).not.toHaveProperty('totalProfit');
    expect(digest).not.toHaveProperty('overallXirr');
  });

  it('compacts long free text and caps plans and evidence sources for LLM history', () => {
    const assessment = makeAssessment();
    const review = {
      date: '2026-08-03',
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'NONE',
      permissionChanged: false,
      changeReason: 'reason '.repeat(200),
      marketAssessment: {
        ...assessment,
        evidence: 'evidence '.repeat(200),
        counterEvidence: 'counter '.repeat(200),
        dataGaps: 'gaps '.repeat(200),
        changeTriggers: 'triggers '.repeat(200),
        evidenceSources: Array.from({ length: 8 }, (_, index) => ({
          source: `source-${index}`,
          asOf: '2026-08-03',
          url: `https://example.com/${index}`,
          role: 'CONTEXT',
        })),
        entryPlaybook: {
          ...assessment.entryPlaybook,
          plans: Array.from({ length: 6 }, (_, index) => ({
            ...assessment.entryPlaybook.plans[0],
            target: `target-${index}`,
          })),
        },
      },
    };

    const digest = buildMarketReviewDigest(review);

    expect(digest.changeReason.length).toBeLessThanOrEqual(180);
    expect(digest.evidence.length).toBeLessThanOrEqual(180);
    expect(digest.counterEvidence.length).toBeLessThanOrEqual(180);
    expect(digest.dataGaps.length).toBeLessThanOrEqual(180);
    expect(digest.changeTriggers.length).toBeLessThanOrEqual(180);
    expect(digest.evidenceSources).toHaveLength(4);
    expect(digest.entryPlaybook.plans).toHaveLength(3);
    expect(digest.entryPlaybook.plans[0].entryWindow.length).toBeLessThanOrEqual(140);
  });

  it('rejects fund-specific plans from a market assessment', () => {
    const assessment = makeAssessment();
    assessment.entryPlaybook.plans[0].target = '019354 易方达平衡视野';
    assessment.entryPlaybook.plans[0].targetType = 'FUND';

    expect(normalizeMarketReview({
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'NEUTRAL',
      permissionChanged: false,
      changeReason: '市场许可维持',
      marketAssessment: assessment,
    })).toBeNull();
  });

  it('hides fund-specific plans from a previously stored decision summary', () => {
    const digest = buildMarketReviewDigest({
      decisionSummary: {
        date: '2026-08-04',
        permission: 'NEUTRAL',
        entryPlaybook: {
          posture: 'NO_CHASE',
          plans: [
            { target: '019354 易方达平衡视野', targetType: 'FUND', action: 'REDUCE' },
            { target: '005561 创金红利低波', targetType: 'MARKET', action: 'ADD' },
            { target: '科技成长风格', targetType: 'MARKET', action: 'WAIT' },
          ],
        },
      },
    });

    expect(digest.entryPlaybook.plans).toEqual([
      { target: '科技成长风格', targetType: 'MARKET', action: 'WAIT' },
    ]);
  });

  it('accepts a close-official review with an explicit comparison to the prior permission', () => {
    expect(normalizeMarketReview({
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'DEFENSIVE',
      permissionChanged: true,
      changeReason: '连续两日广度改善',
      marketAssessment: makeAssessment('NEUTRAL'),
    })).toMatchObject({
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'DEFENSIVE',
      permissionChanged: true,
      marketAssessment: { permission: 'NEUTRAL' },
    });
  });

  it('rejects an intraday alert that upgrades the previous risk permission', () => {
    expect(normalizeMarketReview({
      reviewType: 'INTRADAY_ALERT',
      previousPermission: 'NEUTRAL',
      permissionChanged: true,
      changeReason: '盘中反弹',
      marketAssessment: makeAssessment('OPPORTUNISTIC'),
    })).toBeNull();
  });

  it('uses the verified prior official permission instead of an LLM-supplied value', () => {
    expect(normalizeMarketReview({
      reviewType: 'INTRADAY_ALERT',
      previousPermission: 'NONE',
      permissionChanged: false,
      changeReason: '盘中反弹',
      marketAssessment: makeAssessment('OPPORTUNISTIC'),
    }, 'NEUTRAL')).toBeNull();
  });

  it('allows an intraday alert to reduce risk', () => {
    expect(normalizeMarketReview({
      reviewType: 'INTRADAY_ALERT',
      previousPermission: 'NEUTRAL',
      permissionChanged: true,
      changeReason: '收盘前跌破前低',
      marketAssessment: makeAssessment('DEFENSIVE'),
    })).toMatchObject({
      reviewType: 'INTRADAY_ALERT',
      permissionChanged: true,
      marketAssessment: { permission: 'DEFENSIVE', allowNewRisk: false },
    });
  });

  it('rejects a review that gives only a risk permission without a future entry playbook', () => {
    const assessment = makeAssessment();
    delete assessment.entryPlaybook;

    expect(normalizeMarketReview({
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'NEUTRAL',
      permissionChanged: false,
      changeReason: '没有新的可追溯证据',
      marketAssessment: assessment,
    })).toBeNull();
  });

  it('preserves a wait-for-trigger plan that defines a future entry window and no-chase rule', () => {
    expect(normalizeMarketReview({
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'NEUTRAL',
      permissionChanged: false,
      changeReason: '趋势未确认',
      marketAssessment: makeAssessment(),
    })).toMatchObject({
      marketAssessment: {
        entryPlaybook: {
          posture: 'WAIT_FOR_TRIGGER',
          noChaseRule: expect.stringContaining('新增风险为 0'),
          plans: [expect.objectContaining({ action: 'REENTER', targetType: 'MARKET' })],
        },
      },
    });
  });

  it('rejects a risk-reduction review that never defines a future re-entry or wait condition', () => {
    const assessment = makeAssessment('DEFENSIVE');
    assessment.entryPlaybook.posture = 'RISK_REDUCE';
    assessment.entryPlaybook.plans[0].action = 'REDUCE';

    expect(normalizeMarketReview({
      reviewType: 'CLOSE_OFFICIAL',
      previousPermission: 'NEUTRAL',
      permissionChanged: true,
      changeReason: '科技风险暴露需要降低',
      marketAssessment: assessment,
    })).toBeNull();
  });

  it('requires review metadata in the market snapshot tool contract', () => {
    const tool = defineTools({}).find(item => item.function.name === 'store_scoring_snapshot');

    expect(tool.function.parameters.required).toEqual(expect.arrayContaining([
      'reviewType', 'previousPermission', 'permissionChanged', 'changeReason', 'marketAssessment',
    ]));
    expect(tool.function.parameters.properties.evidenceMode.enum).toEqual(['READY_BACKED', 'DATA_GAP']);
    expect(tool.function.parameters.properties.marketAssessment.required).toContain('entryPlaybook');
  });

  it('reports a snapshot as pending persistence instead of claiming it is already saved', async () => {
    const result = await HANDLER_MAP.get('store_scoring_snapshot')({
      args: { reviewType: 'CLOSE_OFFICIAL' },
    });

    expect(result.output).toContain('待持久化');
    expect(result.output).not.toContain('已自动保存');
    expect(result.pendingActions).toEqual([
      expect.objectContaining({ toolType: 'score_record', reviewType: 'CLOSE_OFFICIAL' }),
    ]);
  });

  it('separates complete market reviews from legacy additive scorecards without deleting either', () => {
    expect(classifySnapshotForArchive({
      reviewType: 'CLOSE_OFFICIAL',
      marketAssessment: makeAssessment(),
    })).toBe('market_assessments');
    expect(classifySnapshotForArchive({
      equity: { F1: 12, F2: 8, F3: 3, F4: 6, final: 29 },
    })).toBe('legacy_scoring_snapshots');
  });
});
