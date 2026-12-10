// 市场复核历史读取的空状态与证据合同测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const firestoreSpies = vi.hoisted(() => ({
  collection: vi.fn(() => ({ kind: 'collection' })),
  query: vi.fn(ref => ref),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  setDoc: vi.fn(),
  doc: vi.fn(),
}));

vi.mock('firebase/firestore', () => firestoreSpies);

// ---
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';

describe('recent market review evidence', () => {
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    vi.clearAllMocks();
    firestoreSpies.getDocs.mockResolvedValue({ docs: [], empty: true });
  });

  it('treats a successful empty official-history query as a READY first-review state', async () => {
    const result = await HANDLER_MAP.get('get_recent_scores')({
      args: { days: 10 },
      settings: {},
      firestoreContext: { db: {}, userId: 'user-1', appId: 'app-1' },
    });

    expect(firestoreSpies.limit).toHaveBeenCalledWith(20);
    expect(result.output).toContain('previousPermission=NONE');
    expect(result.output).toContain('首次');
    expect(result.evidence).toEqual([
      expect.objectContaining({
        status: 'READY',
        reason: null,
        data: expect.objectContaining({
          reviews: [],
          previousPermission: 'NONE',
        }),
      }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toMatchObject({ valid: true });
  });

  it('keeps recent-score reads side-effect free while returning computed review outcomes', async () => {
    const review = {
      date: '2026-08-01',
      createdAt: '2026-08-01T15:00:00.000Z',
      reviewType: 'CLOSE_OFFICIAL',
      decisionSummary: {
        date: '2026-08-01',
        previousPermission: 'NONE',
        permissionChanged: false,
        changeReason: '首轮复核',
        permission: 'NEUTRAL',
        equityCeilingPct: 8,
        allowNewRisk: true,
      },
    };
    const rows = Array.from({ length: 21 }, (_, index) => {
      const close = 100 + index;
      return [`2026-08-${String(index + 1).padStart(2, '0')}`, close, close, close, close, 1000];
    });
    firestoreSpies.getDocs.mockResolvedValue({
      docs: [{ id: 'review-1', ref: { id: 'review-1' }, data: () => review }],
      empty: false,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { sh000001: { day: rows } } }),
    }));

    const result = await HANDLER_MAP.get('get_recent_scores')({
      args: { days: 10 },
      settings: {},
      firestoreContext: { db: {}, userId: 'user-1', appId: 'app-1' },
    });

    expect(firestoreSpies.setDoc).not.toHaveBeenCalled();
    expect(firestoreSpies.limit).toHaveBeenCalledWith(20);
    expect(result.output).toContain('上次=NONE→许可=NEUTRAL');
    expect(result.output).toContain('T+7实际=+7%');
    expect(result.output).toContain('T+20实际=+20%');
    expect(result.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'READY',
        data: expect.objectContaining({ reviewId: 'review-1' }),
      }),
    ]));
  });
});
