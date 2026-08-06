import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FundEditor } from '../components/Fund/FundEditor';

const makeFund = (id, name) => ({
  id,
  name,
  transactions: [],
  currentValueRaw: '100',
  mode: 'manual',
  fundCode: '',
  shares: '',
  isArchived: false,
  redemptionFees: {},
  assetAllocation: {},
});

describe('FundEditor', () => {
  it('switches the displayed fund when the selected fund changes', async () => {
    const firstFund = makeFund('fund-a', '基金 A');
    const secondFund = makeFund('fund-b', '基金 B');
    const props = {
      onSave: vi.fn(),
      onCancel: vi.fn(),
      fundNavs: {},
      fetchNavManually: vi.fn(),
    };
    const { container, rerender } = render(<FundEditor {...props} fund={firstFund} />);
    const getNameInput = () => container.querySelector('input:not([type="checkbox"])');

    expect(getNameInput()).toHaveValue('基金 A');

    rerender(<FundEditor {...props} fund={secondFund} />);

    await waitFor(() => expect(getNameInput()).toHaveValue('基金 B'));
  });
});
