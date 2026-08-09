import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FundTable } from '../components/Dashboard/FundTable';

describe('FundTable action tooltips', () => {
  const fund = {
    id: 'fund-1',
    name: '测试基金',
    fundCode: '000001',
    mode: 'manual',
    currentValue: 10000,
    netInvested: 8000,
    holdingWeight: 0.2,
    profit: 2000,
    profitWeight: 0.15,
    xirr: 0.1,
    simpleReturn: 0.25,
  };

  const renderTable = () => render(<FundTable
    sortedFunds={[fund]}
    fundTab="active"
    setFundTab={vi.fn()}
    setEditingFundId={vi.fn()}
    requestSort={vi.fn()}
    getSortIcon={() => null}
    handleViewProfile={vi.fn()}
    handleDeleteFund={vi.fn()}
    fundProfiles={{}}
    fundNavs={{}}
    fetchingNavCodes={{}}
    fetchFundNavManually={vi.fn()}
    onCaptureRect={vi.fn()}
  />);

  it('edit and delete buttons rely on the custom Tooltip only, without native title', () => {
    renderTable();

    const editButton = screen.getByRole('button', { name: '编辑资产 测试基金' });
    const deleteButton = screen.getByRole('button', { name: '删除资产 测试基金' });

    expect(editButton).not.toHaveAttribute('title');
    expect(deleteButton).not.toHaveAttribute('title');
  });
});
