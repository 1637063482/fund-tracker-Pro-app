// AI 分析 modal 在测试开关开启时的入口集成测试
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const analysisSpies = vi.hoisted(() => ({
  fund: vi.fn(),
  portfolio: vi.fn(),
}));

const modalSpies = vi.hoisted(() => ({
  close: vi.fn(),
}));

vi.mock('../utils/ai', () => ({
  analyzeFundWithAI: analysisSpies.fund,
  analyzePortfolioWithAI: analysisSpies.portfolio,
}));

vi.mock('../hooks/useFocusTrap', () => ({
  useFocusTrap: () => ({ current: null }),
}));

vi.mock('../hooks/useModalAnimation', () => ({
  useModalAnimation: () => ({
    isOpen: true,
    open: vi.fn(),
    close: modalSpies.close,
    overlayStyle: {},
    backdropStyle: {},
    panelStyle: {},
    overlayRef: { current: null },
    backdropRef: { current: null },
    panelRef: { current: null },
    ariaHidden: false,
  }),
}));

vi.mock('../utils/renderMarkdown', () => ({
  renderMarkdown: value => <div data-testid="report">{value}</div>,
}));

vi.mock('../utils/feishuMarkdown', () => ({
  toFeishuMarkdown: value => value,
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  getDocs: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(),
}));

let FundProfileModal;
let PortfolioAnalysisModal;

const settings = {
  animationSpeed: 1,
  aiProvider: 'openai',
  aiApiKey: 'test-key',
  openaiApiKey: 'test-key',
};

const fund = { fundCode: '000001', name: '测试基金', currentValue: 100 };
const profile = {
  fd_name: '测试基金',
  type_desc: '混合型',
  sec_header_base_data: [],
  fund_derived: {},
};
const portfolioStats = {
  computedFundsWithMetrics: [],
  totalCurrentValue: 100,
  totalInvested: 100,
  totalProfit: 0,
  overallXirr: 0,
  overallSimpleReturn: 0,
  alpha: 0,
  deviationAmount: 0,
  assetAllocationData: [],
};

describe('analysis modal integration with the test flag enabled', () => {
  beforeAll(async () => {
    vi.stubEnv('VITE_ENABLE_AI_ANALYSIS_REGENERATION', 'true');
    ({ FundProfileModal } = await import('../components/Fund/FundProfileModal'));
    ({ PortfolioAnalysisModal } = await import('../components/Portfolio/PortfolioAnalysisModal'));
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    analysisSpies.fund.mockReset();
    analysisSpies.portfolio.mockReset();
    modalSpies.close.mockReset();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });

  it('shows the single-fund report after the enabled entry succeeds', async () => {
    analysisSpies.fund.mockResolvedValue('fund report');

    render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={settings}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /召唤/ }));
    await waitFor(() => expect(screen.getByTestId('report')).toHaveTextContent('fund report'));
    expect(analysisSpies.fund).toHaveBeenCalledTimes(1);
  });

  it('keeps an existing report renderable, pushable, and closable after generation', async () => {
    analysisSpies.fund.mockResolvedValue('cached fund report');
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ code: 0 }) });
    vi.stubGlobal('fetch', fetchSpy);

    render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={{ ...settings, ntfyTopic: 'test-topic' }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /召唤/ }));
    await waitFor(() => expect(screen.getByTestId('report')).toHaveTextContent('cached fund report'));
    fireEvent.click(screen.getByRole('button', { name: '一键推送到手机' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('dialog').querySelector('button'));
    expect(modalSpies.close).toHaveBeenCalledTimes(1);
  });

  it('shows the portfolio report after the enabled entry succeeds', async () => {
    analysisSpies.portfolio.mockResolvedValue('portfolio report');

    render(
      <PortfolioAnalysisModal
        portfolioStats={portfolioStats}
        settings={settings}
        marketData={[]}
        fundProfiles={{}}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /立即唤醒/ }));
    await waitFor(() => expect(screen.getByTestId('report')).toHaveTextContent('portfolio report'));
    expect(analysisSpies.portfolio).toHaveBeenCalledTimes(1);
  });

  it('surfaces provider and degraded-snapshot failures in both entry paths', async () => {
    analysisSpies.fund.mockRejectedValue(new Error('前置行情 DEGRADED：market data missing'));
    const { unmount } = render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={settings}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /召唤/ }));
    expect(await screen.findByText(/前置行情 DEGRADED/)).toBeInTheDocument();
    unmount();

    analysisSpies.portfolio.mockRejectedValue(new Error('provider unavailable'));
    render(
      <PortfolioAnalysisModal
        portfolioStats={portfolioStats}
        settings={settings}
        marketData={[]}
        fundProfiles={{}}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /立即唤醒/ }));
    expect(await screen.findByText(/provider unavailable/)).toBeInTheDocument();
  });
});
