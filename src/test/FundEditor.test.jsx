import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FundEditor } from '../components/Fund/FundEditor';

const makeFund = (id, name, overrides = {}) => ({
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
  ...overrides,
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

  it('commits SmartInput changes immediately even if save is clicked without blurring first', () => {
    const onSave = vi.fn();
    const fund = makeFund('fund-manual', '手动测试基', {
      currentValueRaw: '1000',
      transactions: [{ id: 'tx-1', date: '2026-01-10', amountRaw: '800', type: 'buy' }],
    });

    render(
      <FundEditor
        fund={fund}
        onSave={onSave}
        onCancel={vi.fn()}
        fundNavs={{}}
        fetchNavManually={vi.fn()}
      />,
    );

    const valueInput = screen.getByPlaceholderText('请输入现在的账面总价值，支持简单公式如 =10000+500');
    const txInput = screen.getByPlaceholderText('输入金额 (绝对值即可)');

    fireEvent.focus(valueInput);
    fireEvent.change(valueInput, { target: { value: '2500' } });
    fireEvent.focus(txInput);
    fireEvent.change(txInput, { target: { value: '1200' } });

    fireEvent.click(screen.getByRole('button', { name: '确认保存' }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toMatchObject({
      currentValueRaw: '2500',
      transactions: [expect.objectContaining({ amountRaw: '1200' })],
    });
  });

  it('preserves lastNavDate and exitValue when editing and saving a fund', () => {
    const onSave = vi.fn();
    const fund = makeFund('fund-auto', '自动测试基', {
      mode: 'auto',
      fundCode: '005827',
      shares: 0,
      lastNav: 1.65,
      lastNavDate: '12-09',
      exitValue: 3210.5,
      isArchived: true,
    });

    render(
      <FundEditor
        fund={fund}
        onSave={onSave}
        onCancel={vi.fn()}
        fundNavs={{}}
        fetchNavManually={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '确认保存' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      lastNav: 1.65,
      lastNavDate: '12-09',
      exitValue: 3210.5,
    }));
  });
});
