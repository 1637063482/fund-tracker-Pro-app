// Unit E：市场复核与机会池 Action dispatcher 的受控持久化审计
import { beforeEach, describe, expect, it, vi } from 'vitest';

const firestoreSpies = vi.hoisted(() => ({
  collection: vi.fn((...parts) => ({ kind: 'collection', path: parts.join('/') })),
  doc: vi.fn((...parts) => ({ kind: 'doc', path: parts.join('/') })),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => ({}) })),
  getDocs: vi.fn(async () => ({ empty: true, docs: [] })),
  limit: vi.fn(value => ({ kind: 'limit', value })),
  orderBy: vi.fn((...args) => ({ kind: 'orderBy', args })),
  query: vi.fn((...args) => ({ kind: 'query', args })),
  setDoc: vi.fn(async () => undefined),
  updateDoc: vi.fn(async () => undefined),
  where: vi.fn((...args) => ({ kind: 'where', args })),
}));

vi.mock('firebase/firestore', () => firestoreSpies);
vi.mock('../config/firebase', () => ({ db: { id: 'unit-e-db' }, appId: 'unit-e-app' }));
vi.mock('../utils/ai', () => ({ chatWithPortfolioAI: vi.fn() }));

// ---
import { dispatchAction, handleScoreRecord } from '../components/Chat/actionHandlers';

const user = { uid: 'unit-e-user' };

const assessment = {
  permission: 'NEUTRAL',
  equityCeilingPct: 8,
  currentEquityPct: 6,
  allowNewRisk: true,
  dataAsOf: '2026-08-30T07:00:00.000Z',
  outlook7d: { scenario: 'RANGE', confidence: 'MEDIUM', rationale: '区间震荡', invalidation: '放量破位' },
  outlook20d: { scenario: 'RISK_ON', confidence: 'LOW', rationale: '估值改善', invalidation: '趋势转弱' },
  evidence: '日线与广度',
  counterEvidence: '成交额不足',
  dataGaps: '微观结构缺口',
  recommendedPace: '分两次',
  changeTriggers: '广度连续改善',
  entryPlaybook: {
    posture: 'WAIT_FOR_TRIGGER', rationale: '等待确认', noChaseRule: '不追高',
    nextReviewTrigger: '2026-09-01 收盘复核',
    plans: [{
      target: '红利低波风格', targetType: 'MARKET', action: 'REENTER',
      entryWindow: '回撤至均线', trigger: '许可允许新增风险且广度改善', amountPlan: '分两次',
      invalidation: '跌破前低', expiry: '2026-09-01 收盘前',
    }],
  },
  evidenceSources: [{ source: '行情 fixture', asOf: '2026-08-30T07:00:00.000Z', url: '', role: 'SUPPORT' }],
};

const createSetMessages = initial => {
  let messages = initial;
  const setMessages = vi.fn(updater => {
    messages = typeof updater === 'function' ? updater(messages) : updater;
    return messages;
  });
  return { setMessages, getMessages: () => messages };
};

beforeEach(() => {
  Object.values(firestoreSpies).forEach(spy => spy.mockClear());
  firestoreSpies.getDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
  firestoreSpies.getDocs.mockResolvedValue({ empty: true, docs: [] });
  firestoreSpies.setDoc.mockResolvedValue(undefined);
});
describe('Unit E: market-review and opportunity action dispatch', () => {
  it('routes market_opportunity_record to its own persistence path instead of the ledger', async () => {
    const { setMessages, getMessages } = createSetMessages([{
      role: 'assistant', isAction: true, actions: [{ cardId: 'op-card', status: 'pending' }],
    }]);
    const opportunity = {
      opportunityKey: 'theme-tech', title: '科技主题观察', targetType: 'THEME', strategy: '成长风格',
      status: 'WATCHING', rationale: '趋势尚待确认', evidenceSummary: '行情 fixture', counterEvidence: '广度不足',
      entryWindow: '回撤后', entryTrigger: '广度连续改善', invalidation: '跌破前低',
      dataAsOf: '2026-08-30T07:00:00.000Z', permissionAtDecision: 'NEUTRAL', priority: 'medium',
    };

    await dispatchAction({
      toolType: 'market_opportunity_record', opportunities: [opportunity], cardId: 'op-card',
    }, null, { setMessages, user, signal: null, activeConvId: 'unit-e-conv' });

    expect(firestoreSpies.collection).not.toHaveBeenCalledWith(
      expect.anything(), 'artifacts', 'unit-e-app', 'users', 'unit-e-user', 'funds',
    );
    expect(firestoreSpies.setDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('market_opportunities/theme-tech') }),
      expect.objectContaining({ opportunityKey: 'theme-tech', entryTrigger: '广度连续改善' }),
      { merge: true },
    );
    expect(getMessages()[0].actions[0]).toMatchObject({ cardId: 'op-card', status: 'completed' });
  });

  it('preserves the complete market-review field chain through the score dispatcher', async () => {
    const { setMessages } = createSetMessages([]);
    const reviewAssessment = { ...assessment, dataAsOf: '2026-08-28T07:00:00.000Z' };
    const action = {
      toolType: 'score_record', date: '2026-08-28', reviewType: 'CLOSE_OFFICIAL',
      evidenceMode: 'READY_BACKED', evidenceStatus: 'READY', evidenceRefs: ['market-read'],
      previousPermission: 'DEFENSIVE', permissionChanged: true, changeReason: '许可恢复',
      marketAssessment: reviewAssessment,
      evidenceTrace: [{ callId: 'market-read', status: 'READY', reason: null, source: 'fixture' }],
    };

    await dispatchAction(action, null, { setMessages, user, signal: null, activeConvId: 'unit-e-conv' });

    const assessmentWrite = firestoreSpies.setDoc.mock.calls.find(call => (
      String(call[0]?.path || '').includes('market_assessments/2026-08-28')
    ));
    expect(assessmentWrite).toBeTruthy();
    expect(assessmentWrite[1]).toMatchObject({
      previousPermission: 'NONE',
      permissionChanged: false,
      evidenceMode: 'READY_BACKED',
      evidenceStatus: 'READY',
      evidenceRefs: ['market-read'],
      decisionSummary: expect.objectContaining({
        permission: 'NEUTRAL', previousPermission: 'NONE',
        outlook7d: reviewAssessment.outlook7d, outlook20d: reviewAssessment.outlook20d,
        entryPlaybook: reviewAssessment.entryPlaybook, dataAsOf: reviewAssessment.dataAsOf,
        evidence: reviewAssessment.evidence, counterEvidence: reviewAssessment.counterEvidence,
        dataGaps: reviewAssessment.dataGaps, recommendedPace: reviewAssessment.recommendedPace,
        changeTriggers: reviewAssessment.changeTriggers,
      }),
    });
  });

  it('normalizes a non-trading-day intraday request to the latest ready close before persistence', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T02:00:00.000Z'));

    try {
      await handleScoreRecord({
        action: {
          toolType: 'score_record', date: '2026-08-30', reviewType: 'INTRADAY_ALERT',
          evidenceMode: 'READY_BACKED', evidenceStatus: 'READY', evidenceRefs: ['market-read'],
          previousPermission: 'NONE', permissionChanged: false, changeReason: '周末复核',
          evidenceTrace: [{
            callId: 'market-read', toolName: 'get_market_historical_intraday', status: 'READY',
            observedAt: '2026-08-28T07:00:00.000Z',
          }],
          marketAssessment: { ...assessment, dataAsOf: '2026-08-28T07:00:00.000Z' },
        },
        user,
      });

      const assessmentWrite = firestoreSpies.setDoc.mock.calls.find(call => (
        String(call[0]?.path || '').includes('market_assessments/')
      ));
      expect(assessmentWrite).toBeTruthy();
      expect(assessmentWrite[0].path).toContain('market_assessments/2026-08-28');
      expect(assessmentWrite[1]).toMatchObject({
        date: '2026-08-28',
        reviewType: 'CLOSE_OFFICIAL',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('downgrades a formally requested close when runtime evidence is degraded', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T02:00:00.000Z'));

    try {
      await handleScoreRecord({
        action: {
          toolType: 'score_record', date: '2026-08-30', reviewType: 'CLOSE_OFFICIAL',
          evidenceMode: 'READY_BACKED', evidenceStatus: 'DEGRADED', evidenceRefs: ['missing-market'],
          previousPermission: 'NONE', permissionChanged: false, changeReason: '关键行情缺失',
          evidenceTrace: [{ callId: 'missing-market', status: 'MISSING', reason: 'SOURCE_UNAVAILABLE' }],
          marketAssessment: { ...assessment, dataAsOf: '2026-08-28T07:00:00.000Z' },
        },
        user,
      });

      const assessmentWrite = firestoreSpies.setDoc.mock.calls.find(call => (
        String(call[0]?.path || '').includes('market_assessments/')
      ));
      expect(assessmentWrite).toBeTruthy();
      expect(assessmentWrite[0].path).toContain('market_assessments/2026-08-30__degraded__');
      expect(assessmentWrite[1]).toMatchObject({
        date: '2026-08-30',
        reviewType: 'DEGRADED_ATTEMPT',
        requestedReviewType: 'CLOSE_OFFICIAL',
        evidenceStatus: 'DEGRADED',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('stores a degraded score attempt without promoting it to official permission history', async () => {
    await handleScoreRecord({
      action: {
        toolType: 'score_record', date: '2026-08-30', createdAt: '2026-08-30T08:00:00.000Z',
        reviewType: 'DEGRADED_ATTEMPT', requestedReviewType: 'CLOSE_OFFICIAL',
        evidenceMode: 'DATA_GAP', evidenceStatus: 'DEGRADED', evidenceRefs: ['missing-market'],
        previousPermission: 'DEFENSIVE',
        assessmentContext: {
          previousPermission: 'DEFENSIVE', permission: 'NEUTRAL', outlook7d: assessment.outlook7d,
          outlook20d: assessment.outlook20d, entryPlaybook: assessment.entryPlaybook,
          dataAsOf: assessment.dataAsOf, evidence: assessment.evidence,
          counterEvidence: assessment.counterEvidence, dataGaps: assessment.dataGaps,
          recommendedPace: assessment.recommendedPace, changeTriggers: assessment.changeTriggers,
        },
      },
      user,
    });

    const stored = firestoreSpies.setDoc.mock.calls[0][1];
    expect(stored).toMatchObject({
      reviewType: 'DEGRADED_ATTEMPT', evidenceMode: 'DATA_GAP', evidenceStatus: 'DEGRADED',
      assessmentContext: {
        previousPermission: 'DEFENSIVE', permission: 'NEUTRAL',
        outlook7d: assessment.outlook7d, outlook20d: assessment.outlook20d,
        entryPlaybook: assessment.entryPlaybook, dataAsOf: assessment.dataAsOf,
        evidence: assessment.evidence, counterEvidence: assessment.counterEvidence,
        dataGaps: assessment.dataGaps, recommendedPace: assessment.recommendedPace,
        changeTriggers: assessment.changeTriggers,
      },
    });
    expect(stored).not.toHaveProperty('decisionSummary.permission');
  });
});
