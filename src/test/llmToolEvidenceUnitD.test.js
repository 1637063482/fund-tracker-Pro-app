// Unit D：读取、动作与市场复核持久化工具的证据和动作链路审计
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const firestoreSpies = vi.hoisted(() => ({
  collection: vi.fn((...parts) => ({ kind: 'collection', path: parts.join('/') })),
  doc: vi.fn((...parts) => ({ kind: 'doc', path: parts.join('/') })),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => ({}) })),
  getDocs: vi.fn(async () => ({ empty: true, docs: [] })),
  limit: vi.fn((value) => ({ kind: 'limit', value })),
  orderBy: vi.fn((...args) => ({ kind: 'orderBy', args })),
  query: vi.fn((...args) => ({ kind: 'query', args })),
  setDoc: vi.fn(async () => undefined),
  updateDoc: vi.fn(async () => undefined),
  where: vi.fn((...args) => ({ kind: 'where', args })),
}));

vi.mock('firebase/firestore', () => firestoreSpies);
vi.mock('../config/firebase', () => ({ db: { id: 'test-db' }, appId: 'test-app' }));
vi.mock('../utils/ai', () => ({ chatWithPortfolioAI: vi.fn() }));

// ---
import { handleLedgerTransaction, handleScoreRecord } from '../components/Chat/actionHandlers';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';
import { ToolRegistry } from '../utils/ai/tools/registry';
import { runChatPipeline } from '../utils/ai/pipelines/chat-pipeline';

const UNIT_D_TOOLS = [
  'get_market_opportunities',
  'upsert_market_opportunities',
  'update_ledger',
  'manage_plan_todo',
  'update_decision_memo',
  'get_fund_transaction_history',
  'get_recent_scores',
  'store_scoring_snapshot',
];

const firestoreContext = { db: { id: 'test-db' }, appId: 'test-app', userId: 'user-1' };
const settings = { maxToolLoops: 4 };

const transaction = { id: 'tx-1', date: '2026-08-28', amountRaw: '1000', type: 'buy' };

const validOpportunity = {
  opportunityKey: 'theme-tech',
  title: '科技主题观察',
  targetType: 'THEME',
  strategy: '成长风格',
  status: 'WATCHING',
  rationale: '趋势尚待确认',
  evidenceSummary: '行情 fixture',
  counterEvidence: '广度不足',
  entryWindow: '回撤后',
  entryTrigger: '广度连续改善',
  invalidation: '跌破前低',
  dataAsOf: '2026-08-30T07:00:00.000Z',
  permissionAtDecision: 'NEUTRAL',
  priority: 'medium',
};

const validAssessment = {
  permission: 'NEUTRAL',
  equityCeilingPct: 8,
  currentEquityPct: 6,
  allowNewRisk: true,
  dataAsOf: '2026-08-28T07:00:00.000Z',
  outlook7d: { scenario: 'RANGE', confidence: 'MEDIUM', rationale: '区间震荡', invalidation: '放量破位' },
  outlook20d: { scenario: 'RISK_ON', confidence: 'LOW', rationale: '估值改善', invalidation: '趋势转弱' },
  evidence: '日线与广度',
  counterEvidence: '成交额不足',
  dataGaps: '微观结构缺口',
  recommendedPace: '分两次',
  changeTriggers: '广度连续改善',
  entryPlaybook: {
    posture: 'WAIT_FOR_TRIGGER',
    rationale: '等待确认',
    noChaseRule: '不追高',
    nextReviewTrigger: '2026-09-01 收盘复核',
    plans: [{
      target: '红利低波风格',
      targetType: 'MARKET',
      action: 'REENTER',
      entryWindow: '回撤至均线',
      trigger: '许可允许新增风险且广度改善',
      amountPlan: '分两次',
      invalidation: '跌破前低',
      expiry: '2026-09-01 收盘前',
    }],
  },
  evidenceSources: [{ source: '行情 fixture', asOf: '2026-08-28T07:00:00.000Z', url: '', role: 'SUPPORT' }],
};

const validSnapshotArgs = {
  date: '2026-08-30',
  reviewType: 'CLOSE_OFFICIAL',
  evidenceMode: 'READY_BACKED',
  previousPermission: 'NONE',
  permissionChanged: false,
  changeReason: '首条收盘复核',
  evidenceRefs: ['market-read'],
  marketAssessment: validAssessment,
};

const expectNativeEvidence = result => {
  expect(result.evidence?.length).toBeGreaterThan(0);
  result.evidence.forEach(item => {
    expect(validateEvidenceEnvelope(item)).toEqual({ valid: true, errors: [] });
  });
};

const makePipelineAdapter = responses => ({
  provider: 'test',
  buildRequest: () => ({ body: { messages: [] } }),
  executeOnce: vi.fn(async () => responses.shift()),
  hasToolCalls: data => data?.kind === 'tool',
  extractToolCalls: data => {
    if (data?.kind !== 'tool') return [];
    const isLedger = data.id === 'ledger-call';
    return [{
      id: data.id,
      name: isLedger ? 'update_ledger' : 'get_fund_transaction_history',
      args: isLedger
          ? {
            actions: [{
              fundCode: '000001', fundName: '测试基金', amount: 1000, actionType: 'buy',
              evidenceMode: 'READY_BACKED', evidenceRefs: ['history-call'],
            }],
          }
          : { fundCode: '000001' },
    }];
  },
  parseText: data => data?.text || '',
  parseReasoning: data => data?.reasoning || '',
  applyToolResults: (body, channel, data) => {
    body.messages.push({ role: 'tool', content: channel.get(data.id) });
  },
});

const makePipelineContext = () => ({
  settings,
  portfolioStats: {
    computedFundsWithMetrics: [{
      fundCode: '000001', name: '测试基金', transactions: [transaction],
      currentValue: 1000, profit: 0, netInvested: 1000,
    }],
  },
  systemPrompt: '',
  stateWrapper: '',
  history: [],
  toolRegistry: new ToolRegistry({}),
});

beforeEach(() => {
  Object.values(firestoreSpies).forEach(spy => spy.mockClear());
  firestoreSpies.getDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
  firestoreSpies.getDocs.mockResolvedValue({ empty: true, docs: [] });
  firestoreSpies.setDoc.mockResolvedValue(undefined);
  firestoreSpies.updateDoc.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Unit D: definition to handler dynamic inventory', () => {
  it('exposes each scoped tool through the definition and HANDLER_MAP seams', () => {
    const definitions = defineTools({});
    const names = new Set(definitions.map(item => item.function.name));

    UNIT_D_TOOLS.forEach(name => {
      expect(names.has(name)).toBe(true);
      expect(HANDLER_MAP.get(name)).toEqual(expect.any(Function));
    });
  });
});

describe('Unit D: market opportunity read and write', () => {
  it('confirms an empty active opportunity array as the current empty state', async () => {
    firestoreSpies.getDocs.mockResolvedValue({ empty: true, docs: [] });

    const result = await HANDLER_MAP.get('get_market_opportunities')({ firestoreContext });

    expect(result.output).toContain('没有活跃机会');
    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      reason: null,
      data: { opportunities: [], querySucceeded: true, historyComplete: true },
      source: 'Firestore market_opportunities',
      unit: 'NOT_APPLICABLE',
      grain: 'market_opportunity_history',
      entityRefs: [],
      qualityFlags: ['CONFIRMED_EMPTY_STATE'],
    });
    expectNativeEvidence(result);
    expect(firestoreSpies.collection).toHaveBeenCalledWith(
      firestoreContext.db, 'artifacts', 'test-app', 'users', 'user-1', 'market_opportunities',
    );
    expect(firestoreSpies.setDoc).not.toHaveBeenCalled();
  });

  it('returns a traceable active opportunity record without converting it into a trade action', async () => {
    firestoreSpies.getDocs.mockResolvedValue({
      empty: false,
      docs: [{ id: 'theme-tech', data: () => validOpportunity }],
    });

    const result = await HANDLER_MAP.get('get_market_opportunities')({ firestoreContext });

    expect(result.output).toContain('1 条活跃记录');
    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      data: { opportunities: [expect.objectContaining({ opportunityKey: 'theme-tech' })], querySucceeded: true },
      effectiveAvailableAt: expect.any(String),
      unit: 'NOT_APPLICABLE',
      grain: 'market_opportunity_history',
      entityRefs: ['theme-tech'],
      fieldRefs: expect.arrayContaining(['status', 'entryTrigger', 'invalidation', 'dataAsOf']),
    });
    expectNativeEvidence(result);
  });

  it.each([
    [{ opportunities: [] }, 'EMPTY_MARKET_OPPORTUNITIES'],
    [{ opportunities: [{ ...validOpportunity, status: 'UNKNOWN' }] }, 'INVALID_MARKET_OPPORTUNITY_STATUS'],
    [{ opportunities: [{ ...validOpportunity, opportunityKey: 'bad key' }] }, 'INVALID_MARKET_OPPORTUNITY_KEY'],
    [{ opportunities: [{ ...validOpportunity, targetType: 'FUND', fundCode: '', fundName: '' }] }, 'MISSING_MARKET_OPPORTUNITY_FUND_IDENTITY'],
    [{ opportunities: [{ ...validOpportunity, status: 'ENTERABLE', targetType: 'FUND', fundCode: '000001', fundName: '测试基金', permissionAtDecision: 'BLOCK' }] }, 'MARKET_OPPORTUNITY_PERMISSION_BLOCKED'],
    [{ opportunities: [{ ...validOpportunity, status: 'ENTERABLE', targetType: 'THEME', permissionAtDecision: 'NEUTRAL' }] }, 'MARKET_OPPORTUNITY_TARGET_NOT_FUND'],
  ])('keeps the true validation reason for an upsert failure (%s)', async (args, reason) => {
    const result = await HANDLER_MAP.get('upsert_market_opportunities')({ args });

    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason });
    expectNativeEvidence(result);
  });

  it('creates a non-trading market record candidate and preserves every opportunity field', async () => {
    const result = await HANDLER_MAP.get('upsert_market_opportunities')({
      args: { opportunities: [validOpportunity] },
      toolCallId: 'opportunity-write',
    });

    expect(result.output).toContain('不会创建待办、记账或下单');
    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'market_opportunity_record',
      opportunities: [validOpportunity],
    })]);
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      data: { actionType: 'market_opportunity_record', actionCount: 1 },
      unit: 'NOT_APPLICABLE',
      grain: 'action_request',
    });
    expectNativeEvidence(result);
  });
});

describe('Unit D: ledger action and NAV fail-closed boundary', () => {
  it('requires a declared read dependency in the ledger schema', () => {
    const ledgerSchema = defineTools({}).find(item => item.function.name === 'update_ledger')
      .function.parameters.properties.actions.items;

    expect(ledgerSchema.required).toEqual(expect.arrayContaining(['evidenceMode', 'evidenceRefs']));
    expect(ledgerSchema.properties.evidenceMode.enum).toEqual(['READY_BACKED', 'DATA_GAP']);
    expect(ledgerSchema.properties.evidenceRefs.minItems).toBe(1);
  });

  it('requires a stable transactionId when generating a deletion card', async () => {
    const ledgerSchema = defineTools({}).find(item => item.function.name === 'update_ledger')
      .function.parameters.properties.actions.items;
    expect(ledgerSchema.properties.transactionId).toMatchObject({ type: 'string' });

    const result = await HANDLER_MAP.get('update_ledger')({
      args: {
        actions: [{
          fundCode: '000001', amount: 1000, actionType: 'delete',
          evidenceMode: 'READY_BACKED', evidenceRefs: ['history-call'],
        }],
      },
      toolCallId: 'ledger-delete',
    });

    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'MISSING_LEDGER_TRANSACTION_ID' });
    expectNativeEvidence(result);
  });

  it('returns an action receipt and a user-confirmation ledger card', async () => {
    const result = await HANDLER_MAP.get('update_ledger')({
      args: {
        actions: [{
          fundCode: '000001', fundName: '测试基金', amount: 1000, actionType: 'buy',
          evidenceMode: 'READY_BACKED', evidenceRefs: ['nav-read'],
        }],
      },
      toolCallId: 'ledger-write',
    });

    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'ledger', fundCode: '000001', amount: 1000,
      evidenceMode: 'READY_BACKED', evidenceRefs: ['nav-read'],
      requiresConfirmation: true, actionReceipt: 'ledger-write',
    })]);
    expect(result.evidence[0]).toMatchObject({
      status: 'READY', data: { actionType: 'ledger', actionCount: 1 },
      grain: 'action_request',
    });
    expectNativeEvidence(result);
  });

  it('persists the verified unitNav, sharesDelta and fee on a new ledger transaction', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ contents: JSON.stringify({ data: { fund_derived: { unit_nav: '1.25' } } }) }),
    }));

    await handleLedgerTransaction({
      action: {
        fundCode: '000001', actionType: 'buy', amount: 1000,
        evidenceMode: 'READY_BACKED', evidenceRefs: ['nav-read'],
      },
      formData: { date: '2026-08-30', fee: 12, shares: '4' },
      user: { uid: 'user-1' }, settings: {},
    });

    const storedFund = firestoreSpies.setDoc.mock.calls[0][1];
    expect(storedFund.transactions[0]).toMatchObject({
      amountRaw: '1000', type: 'buy', unitNav: 1.25, sharesDelta: 4, fee: 12,
    });
    expect(storedFund).toMatchObject({
      shares: 4,
      lastNav: 1.25,
      currentValue: 5,
      currentValueRaw: '5',
    });
  });

  it('updates currentValue and currentValueRaw when buying into an existing auto fund', async () => {
    const fundRef = { id: 'fund-ref-existing' };
    firestoreSpies.getDocs.mockResolvedValue({
      empty: false,
      docs: [{
        ref: fundRef,
        data: () => ({
          fundCode: '000001',
          mode: 'auto',
          shares: 10,
          currentValue: 10,
          currentValueRaw: '10',
          transactions: [],
        }),
      }],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ contents: JSON.stringify({ data: { fund_derived: { unit_nav: '1.25' } } }) }),
    }));

    await handleLedgerTransaction({
      action: {
        fundCode: '000001', actionType: 'buy', amount: 1000,
        evidenceMode: 'READY_BACKED', evidenceRefs: ['nav-read'],
      },
      formData: { date: '2026-08-30', fee: 0, shares: '4' },
      user: { uid: 'user-1' }, settings: {},
    });

    expect(firestoreSpies.updateDoc).toHaveBeenCalledWith(fundRef, expect.objectContaining({
      shares: 14,
      lastNav: 1.25,
      currentValue: 17.5,
      currentValueRaw: '17.5',
    }));
  });

  it('returns native evidence instead of silently producing a card without ledger dependencies', async () => {
    const result = await HANDLER_MAP.get('update_ledger')({
      args: { actions: [{ fundCode: '000001', amount: 1000, actionType: 'buy' }] },
      toolCallId: 'ledger-write',
    });

    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'INVALID_LEDGER_EVIDENCE_ARGS' });
    expectNativeEvidence(result);
  });

  it('keeps the real ledger card after a READY read dependency completes in the pipeline', async () => {
    const adapter = makePipelineAdapter([
      { kind: 'tool', id: 'history-call' },
      { kind: 'tool', id: 'ledger-call' },
      { kind: 'final', text: '已生成待确认记账卡。' },
    ]);

    const result = await runChatPipeline(adapter, makePipelineContext());

    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'ledger', evidenceRefs: ['history-call'], evidenceStatus: 'READY',
      actionReceipt: 'ledger-call', requiresConfirmation: true,
    })]);
  });

  it('rejects a buy when NAV cannot be verified and performs no persistent write', async () => {
    const fundRef = { id: 'fund-ref' };
    firestoreSpies.getDocs.mockResolvedValue({
      empty: false,
      docs: [{ ref: fundRef, data: () => ({ fundCode: '000001', transactions: [], shares: 0 }) }],
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('NAV source unavailable')));

    await expect(handleLedgerTransaction({
      action: { fundCode: '000001', actionType: 'buy', amount: 1000, evidenceMode: 'READY_BACKED' },
      formData: {}, user: { uid: 'user-1' }, settings: {},
    })).rejects.toMatchObject({ code: 'MISSING_TRANSACTION_NAV' });
    expect(firestoreSpies.updateDoc).not.toHaveBeenCalled();
    expect(firestoreSpies.setDoc).not.toHaveBeenCalled();
  });

  it('rejects deletion when the target lacks historical NAV/shares instead of using lastNav', async () => {
    const fundRef = { id: 'fund-ref' };
    firestoreSpies.getDocs.mockResolvedValue({
      empty: false,
      docs: [{ ref: fundRef, data: () => ({
        fundCode: '000001', transactions: [{ ...transaction, id: 'legacy-tx' }], shares: 10, lastNav: 9,
      }) }],
    });

    await expect(handleLedgerTransaction({
      action: { fundCode: '000001', actionType: 'delete', transactionId: 'legacy-tx', amount: 1000 },
      formData: {}, user: { uid: 'user-1' }, settings: {},
    })).rejects.toMatchObject({ code: 'MISSING_TRANSACTION_NAV' });
    expect(firestoreSpies.updateDoc).not.toHaveBeenCalled();
    expect(firestoreSpies.setDoc).not.toHaveBeenCalled();
  });

  it('deletes the exact transactionId when transaction amounts repeat', async () => {
    const fundRef = { id: 'fund-ref' };
    const olderBuy = { id: 'tx-old', date: '2026-08-01', amountRaw: '1000', type: 'buy', unitNav: 2, sharesDelta: 500, fee: 0 };
    const newerSell = { id: 'tx-new', date: '2026-08-02', amountRaw: '1000', type: 'sell', unitNav: 4, sharesDelta: 250, fee: 0 };
    firestoreSpies.getDocs.mockResolvedValue({
      empty: false,
      docs: [{ ref: fundRef, data: () => ({
        fundCode: '000001', transactions: [olderBuy, newerSell], shares: 750, lastNav: 99,
      }) }],
    });

    await handleLedgerTransaction({
      action: { fundCode: '000001', actionType: 'delete', transactionId: 'tx-old', amount: 1000 },
      formData: {}, user: { uid: 'user-1' }, settings: {},
    });

    expect(firestoreSpies.updateDoc).toHaveBeenCalledWith(fundRef, {
      transactions: [newerSell], shares: 250,
    });
  });

  it('reverts a new transaction with its stored sharesDelta rather than current lastNav', async () => {
    const fundRef = { id: 'fund-ref' };
    const storedTransaction = {
      id: 'tx-new', date: '2026-08-02', amountRaw: '1000', type: 'buy', unitNav: 2, sharesDelta: 500, fee: 10,
    };
    firestoreSpies.getDocs.mockResolvedValue({
      empty: false,
      docs: [{ ref: fundRef, data: () => ({
        fundCode: '000001', transactions: [storedTransaction], shares: 500, lastNav: 99,
      }) }],
    });

    await handleLedgerTransaction({
      action: { fundCode: '000001', actionType: 'delete', transactionId: 'tx-new', amount: 1000 },
      formData: {}, user: { uid: 'user-1' }, settings: {},
    });

    expect(firestoreSpies.updateDoc).toHaveBeenCalledWith(fundRef, {
      transactions: [], shares: 0,
    });
  });
});

describe('Unit D: todo and decision memo contracts', () => {
  it('keeps a verified todo as a confirmation candidate with native action evidence', async () => {
    const result = await HANDLER_MAP.get('manage_plan_todo')({
      args: {
        plans: [{
          manageType: 'add', fundCode: '000001', fundName: '测试基金', tradeDirection: 'observe',
          condition: '2026-09-01 收盘复核', evidenceMode: 'READY_BACKED', evidenceRefs: ['market-read'],
        }],
      },
    });

    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'todo', fundCode: '000001', evidenceRefs: ['market-read'],
    })]);
    expect(result.evidence[0]).toMatchObject({ status: 'READY', data: { actionType: 'todo' }, grain: 'action_request' });
    expectNativeEvidence(result);
  });

  it('rejects a malformed memo coreLogic contract with a native reason', async () => {
    const result = await HANDLER_MAP.get('update_decision_memo')({
      args: {
        target: 'GLOBAL_MARKET', targetName: '市场', decisionType: 'GLOBAL_MACRO',
        coreLogic: { date: '2026-08-30' }, evidenceMode: 'DATA_GAP', evidenceRefs: ['market-read'],
      },
    });

    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'INVALID_MEMO_CORE_LOGIC_ARGS' });
    expectNativeEvidence(result);
  });

  it('uses the schema field target in the memo evidence receipt and preserves an absolute-date memo', async () => {
    const result = await HANDLER_MAP.get('update_decision_memo')({
      args: {
        target: 'GLOBAL_MARKET', targetName: '市场', decisionType: 'GLOBAL_MACRO',
        coreLogic: '日期：2026-08-30 收盘\n市场许可：NEUTRAL | 上限8% | 等待广度确认',
        evidenceMode: 'DATA_GAP', evidenceRefs: ['market-read'],
      },
    });

    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'memo', target: 'GLOBAL_MARKET', targetName: '市场', requiresConfirmation: true,
    })]);
    expect(result.evidence[0]).toMatchObject({
      status: 'READY', data: { actionType: 'memo', target: 'GLOBAL_MARKET', targetName: '市场' },
      grain: 'action_request',
    });
    expectNativeEvidence(result);
  });
});

describe('Unit D: transaction and recent review reads', () => {
  it('does not treat an empty transaction array as complete history', async () => {
    const result = await HANDLER_MAP.get('get_fund_transaction_history')({
      args: { fundCode: '000001' },
      portfolioStats: { computedFundsWithMetrics: [{
        fundCode: '000001', name: '测试基金', transactions: [], currentValue: 100, profit: 0, netInvested: 100,
      }] },
    });

    expect(result.output).toContain('流水为空');
    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({
      status: 'MISSING', reason: 'EMPTY_TRANSACTION_HISTORY',
      data: { fundCode: '000001', transactions: [], historyComplete: false },
      unit: 'CNY', grain: 'fund_transaction_ledger', entityRefs: ['000001'],
    });
    expectNativeEvidence(result);
  });

  it('returns a traceable non-empty transaction read with explicit field coverage', async () => {
    const result = await HANDLER_MAP.get('get_fund_transaction_history')({
      args: { fundCode: '000001' },
      portfolioStats: { computedFundsWithMetrics: [{
        fundCode: '000001', name: '测试基金', transactions: [transaction], currentValue: 1000, profit: 0, netInvested: 1000,
      }] },
    });

    expect(result.evidence[0]).toMatchObject({
      status: 'READY', data: { fundCode: '000001', transactions: [transaction], historyComplete: true },
      unit: 'CNY', grain: 'fund_transaction_ledger', entityRefs: ['000001'],
      fieldRefs: expect.arrayContaining(['transactions', 'currentValue', 'profit', 'netInvested']),
    });
    expectNativeEvidence(result);
  });

  it('keeps recent-score history read-only and makes a successful empty query explicit', async () => {
    firestoreSpies.getDocs.mockResolvedValue({ empty: true, docs: [] });

    const result = await HANDLER_MAP.get('get_recent_scores')({ args: { days: 5 }, firestoreContext });

    expect(result.pendingActions).toEqual([]);
    expect(result.evidence[0]).toMatchObject({
      status: 'READY', data: { reviews: [], previousPermission: 'NONE', querySucceeded: true },
      grain: 'market_review_history', entityRefs: [],
    });
    expectNativeEvidence(result);
    expect(firestoreSpies.setDoc).not.toHaveBeenCalled();
    expect(firestoreSpies.updateDoc).not.toHaveBeenCalled();
  });
});

describe('Unit D: scoring snapshot persistence and degraded trace', () => {
  it('returns a complete snapshot candidate with all market-review fields intact', async () => {
    const result = await HANDLER_MAP.get('store_scoring_snapshot')({
      args: validSnapshotArgs,
      toolCallId: 'snapshot-call',
    });

    expect(result.pendingActions).toEqual([expect.objectContaining({
      toolType: 'score_record', reviewType: 'CLOSE_OFFICIAL', date: '2026-08-30',
      previousPermission: 'NONE', permissionChanged: false,
      evidenceRefs: ['market-read'],
      marketAssessment: expect.objectContaining({
        outlook7d: validAssessment.outlook7d,
        outlook20d: validAssessment.outlook20d,
        permission: 'NEUTRAL', changeTriggers: '广度连续改善',
      }),
    })]);
    expect(result.output).toContain('待持久化');
    expect(result.output).not.toContain('已保存到云端');
    expectNativeEvidence(result);
  });

  it('persists a complete close review with previous permission, scenarios and triggers', async () => {
    firestoreSpies.getDocs.mockResolvedValue({ empty: true, docs: [] });

    await handleScoreRecord({
      action: { ...validSnapshotArgs, evidenceStatus: 'READY', toolType: 'score_record' },
      user: { uid: 'user-1' },
    });

    expect(firestoreSpies.setDoc).toHaveBeenCalledOnce();
    const stored = firestoreSpies.setDoc.mock.calls[0][1];
    expect(stored).toMatchObject({
      date: '2026-08-28',
      reviewType: 'CLOSE_OFFICIAL', previousPermission: 'NONE', permissionChanged: false,
      decisionSummary: expect.objectContaining({
        permission: 'NEUTRAL', previousPermission: 'NONE',
        outlook7d: expect.objectContaining({ scenario: 'RANGE' }),
        outlook20d: expect.objectContaining({ scenario: 'RISK_ON' }),
        changeTriggers: '广度连续改善',
      }),
      audit: expect.objectContaining({
        marketAssessment: expect.objectContaining({
          permission: 'NEUTRAL', outlook7d: validAssessment.outlook7d, outlook20d: validAssessment.outlook20d,
        }),
      }),
    });
  });

  it('keeps the actual incomplete-review reason when formal snapshot persistence is rejected', async () => {
    await expect(handleScoreRecord({
      action: {
        ...validSnapshotArgs,
        marketAssessment: { permission: 'NEUTRAL' },
        evidenceStatus: 'READY', toolType: 'score_record',
      },
      user: { uid: 'user-1' },
    })).rejects.toMatchObject({ code: 'INCOMPLETE_MARKET_REVIEW' });
    expect(firestoreSpies.setDoc).not.toHaveBeenCalled();
  });

  it('retains 7/20 scenarios and triggers in a traceable degraded attempt without promoting it to official history', async () => {
    const degradedAction = {
      toolType: 'score_record',
      date: '2026-08-30', createdAt: '2026-08-30T08:00:00.000Z',
      reviewType: 'DEGRADED_ATTEMPT', requestedReviewType: 'CLOSE_OFFICIAL',
      changeReason: '行情缺口', evidenceStatus: 'DEGRADED', evidenceMode: 'DATA_GAP',
      evidenceRefs: ['market-read'],
      assessmentContext: {
        previousPermission: 'DEFENSIVE', permission: 'NEUTRAL',
        outlook7d: validAssessment.outlook7d, outlook20d: validAssessment.outlook20d,
        entryPlaybook: validAssessment.entryPlaybook,
        dataAsOf: validAssessment.dataAsOf, evidence: validAssessment.evidence,
        counterEvidence: validAssessment.counterEvidence, dataGaps: validAssessment.dataGaps,
        recommendedPace: validAssessment.recommendedPace, changeTriggers: validAssessment.changeTriggers,
      },
    };

    await handleScoreRecord({ action: degradedAction, user: { uid: 'user-1' } });

    const stored = firestoreSpies.setDoc.mock.calls[0][1];
    expect(stored).toMatchObject({
      reviewType: 'DEGRADED_ATTEMPT', previousPermission: null, permissionChanged: false,
      assessmentContext: {
        previousPermission: 'DEFENSIVE', permission: 'NEUTRAL',
        outlook7d: validAssessment.outlook7d,
        outlook20d: validAssessment.outlook20d,
        entryPlaybook: validAssessment.entryPlaybook,
        changeTriggers: '广度连续改善',
      },
    });
    expect(stored).not.toHaveProperty('decisionSummary.permission');
    expect(stored).not.toHaveProperty('marketAssessment.permission');
  });
});
