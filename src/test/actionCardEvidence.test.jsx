// AI 降级证据动作卡片的用户确认提示测试
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// ---
import { ActionCard } from '../components/Chat/ActionCard';

describe('ActionCard degraded evidence', () => {
  it('shows that a degraded amount todo only creates a confirmation-gated plan', () => {
    render(
      <ActionCard
        action={{
          cardId: 'degraded-buy',
          status: 'pending',
          toolType: 'todo',
          manageType: 'add',
          fundCode: '000001',
          fundName: '测试基金',
          tradeDirection: 'buy',
          amount: 3000,
          condition: '达到条件后由用户确认',
          evidenceMode: 'DATA_GAP',
          evidenceStatus: 'DEGRADED',
          requiresConfirmation: true,
        }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('数据未完全就绪，仅创建待办，确认不代表已交易')).toBeInTheDocument();
  });
});
