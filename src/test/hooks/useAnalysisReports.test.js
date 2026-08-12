// AI 分析历史报告 Hook 测试
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const daoSpies = vi.hoisted(() => ({
  getAll: vi.fn(),
  save: vi.fn(),
}));

vi.mock('../../services/firestoreDao', () => ({
  analysisReportsDao: daoSpies,
}));

vi.mock('../../config/firebase', () => ({ db: {} }));

import { analysisReportsDao } from '../../services/firestoreDao';
import { useAnalysisReports } from '../../hooks/useAnalysisReports';

describe('useAnalysisReports', () => {
  let emitReports;

  beforeEach(() => {
    emitReports = null;
    daoSpies.getAll.mockReset().mockImplementation((_userId, onData) => {
      emitReports = onData;
      return vi.fn();
    });
    daoSpies.save.mockReset().mockResolvedValue(undefined);
  });

  it('subscribes to the owner cache and returns reports by kind and key', () => {
    const { result } = renderHook(() => useAnalysisReports({ uid: 'user-1' }));

    act(() => {
      emitReports({
        fund_000001: { id: 'fund_000001', kind: 'fund', key: '000001', text: 'fund report' },
        portfolio: { id: 'portfolio', kind: 'portfolio', key: 'portfolio', text: 'portfolio report' },
      });
    });

    expect(analysisReportsDao.getAll).toHaveBeenCalledWith('user-1', expect.any(Function));
    expect(result.current.getReport('fund', '000001')).toMatchObject({ text: 'fund report' });
    expect(result.current.getReport('portfolio', 'portfolio')).toMatchObject({ text: 'portfolio report' });
  });

  it('saves a report with an owner-scoped stable document id', async () => {
    const { result } = renderHook(() => useAnalysisReports({ uid: 'user-1' }));

    await act(async () => {
      await expect(result.current.saveReport('fund', '000001', 'new report')).resolves.toBe(true);
    });

    expect(analysisReportsDao.save).toHaveBeenCalledWith(
      'user-1',
      'fund_000001',
      expect.objectContaining({ kind: 'fund', key: '000001', text: 'new report', generatedAt: expect.any(String) }),
    );
  });

  it('reports persistence failure without claiming the cache was saved', async () => {
    daoSpies.save.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useAnalysisReports({ uid: 'user-1' }));

    await act(async () => {
      await expect(result.current.saveReport('portfolio', 'portfolio', 'report')).resolves.toBe(false);
    });
  });
});
