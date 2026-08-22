// 市场复核历史读取的空状态与证据合同测试
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
});
