import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MarketOpportunityPool, getActiveMarketOpportunities } from '../components/Chat/MarketOpportunityPool';

describe('MarketOpportunityPool', () => {
  const activeOpportunity = {
    id: 'technology-pullback',
    title: '科技回撤观察',
    targetType: 'THEME',
    status: 'WATCHING',
    entryTrigger: '估值回落后广度改善',
    updatedAt: '2026-08-04T15:00:00+08:00',
    priority: 'high',
  };

  it('reads active opportunities from independent records rather than todo plans', () => {
    const records = [
      activeOpportunity,
      { id: 'invalidated', title: '已失效机会', status: 'INVALIDATED' },
    ];

    expect(getActiveMarketOpportunities(records)).toEqual([activeOpportunity]);

    render(
      <MarketOpportunityPool
        isOpen
        onClose={() => {}}
        opportunities={records}
        todos={[
          { id: 'legacy-todo', type: 'ai_plan', marketOpportunity: true, actionType: 'observe', isCompleted: false, fundName: '旧版待办机会' },
        ]}
      />,
    );

    expect(screen.getByText('科技回撤观察')).toBeInTheDocument();
    expect(screen.queryByText('旧版待办机会')).not.toBeInTheDocument();
  });

  it('keeps every active lifecycle state, including an enterable opportunity', () => {
    const records = [
      activeOpportunity,
      { id: 'armed', title: '红利低波等待确认', status: 'ARMED' },
      { id: 'enterable', title: '可考虑首笔介入', status: 'ENTERABLE' },
    ];

    expect(getActiveMarketOpportunities(records).map(item => item.status)).toEqual([
      'ENTERABLE', 'ARMED', 'WATCHING',
    ]);
  });

  it('shows a clear empty state when there is no active opportunity', () => {
    render(<MarketOpportunityPool isOpen onClose={() => {}} opportunities={[]} />);

    expect(screen.getByText('暂无活跃市场机会')).toBeInTheDocument();
  });
});
