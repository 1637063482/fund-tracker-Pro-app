// 资产删除失败处理测试
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/firestoreDao', () => ({
  fundsDao: {
    getAll: vi.fn(() => vi.fn()),
    delete: vi.fn(),
  },
}));

vi.mock('../../config/firebase', () => ({ db: {} }));

import { fundsDao } from '../../services/firestoreDao';
import { useFirestoreFunds } from '../../hooks/useFirestoreFunds';

describe('useFirestoreFunds', () => {
  afterEach(() => vi.clearAllMocks());

  it('keeps the confirmation state and reports failure when deletion fails', async () => {
    fundsDao.delete.mockRejectedValueOnce(new Error('offline'));
    const user = { uid: 'user-1' };
    const { result } = renderHook(() => useFirestoreFunds(user));

    act(() => {
      result.current.handleDeleteFund('fund-1');
    });

    let deleted;
    await act(async () => {
      deleted = await result.current.confirmDeleteFund();
    });

    expect(deleted).toBe(false);
    expect(result.current.deleteConfirm).toEqual({ id: 'fund-1' });
  });
});
