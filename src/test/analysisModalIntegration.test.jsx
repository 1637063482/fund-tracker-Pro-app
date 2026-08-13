// AI 分析 modal 在测试开关开启时的入口集成测试
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const analysisSpies = vi.hoisted(() => ({
  fund: vi.fn(),
  portfolio: vi.fn(),
}));

const modalSpies = vi.hoisted(() => ({
  close: vi.fn(),
  open: vi.fn(),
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
    open: (...args) => modalSpies.open(...args),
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

const createDeferred = () => {
  let resolve;
  const promise = new Promise(resolvePromise => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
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
    modalSpies.open.mockReset();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });

  it('shows the single-fund report after the enabled entry succeeds', async () => {
    analysisSpies.fund.mockResolvedValue('fund report');
    const saveReport = vi.fn().mockResolvedValue(true);

    render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={settings}
        onSaveReport={saveReport}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /召唤/ }));
    await waitFor(() => expect(screen.getByTestId('report')).toHaveTextContent('fund report'));
    expect(analysisSpies.fund).toHaveBeenCalledTimes(1);
    expect(saveReport).toHaveBeenCalledWith('fund', '000001', 'fund report');
  });

  it('accepts the provider-specific OpenAI key without the legacy aiApiKey field', async () => {
    analysisSpies.fund.mockResolvedValue('openai report');

    render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={{ ...settings, aiApiKey: '', openaiApiKey: 'openai-key' }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /召唤/ }));
    await waitFor(() => expect(screen.getByTestId('report')).toHaveTextContent('openai report'));
    expect(analysisSpies.fund).toHaveBeenCalledTimes(1);
  });

  it('shows the configured OpenAI and custom provider labels in the analysis action', () => {
    const { unmount } = render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={settings}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /OpenAI/ })).toBeInTheDocument();
    unmount();

    render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={{
          ...settings,
          aiProvider: 'custom_local',
          customAiProviders: [{ id: 'custom_local', name: 'Local LLM', key: 'custom-key' }],
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Local LLM/ })).toBeInTheDocument();
  });

  it('allows cancelling an in-flight single-fund analysis request', async () => {
    let resolveAnalysis;
    analysisSpies.fund.mockImplementation((_settings, _fund, _profile, _marketData, options) => {
      resolveAnalysis = options.signal;
      return new Promise(() => {});
    });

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
    await waitFor(() => expect(resolveAnalysis).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: '取消分析' }));

    expect(resolveAnalysis.aborted).toBe(true);
    expect(screen.getByText(/分析已取消/)).toBeInTheDocument();
  });

  it('keeps the latest single-fund request loading when an older request settles', async () => {
    const firstRequest = createDeferred();
    const secondRequest = createDeferred();
    analysisSpies.fund
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);

    render(
      <FundProfileModal
        fund={fund}
        profile={profile}
        marketData={[]}
        settings={settings}
        onClose={vi.fn()}
      />,
    );

    const runButton = screen.getByRole('button', { name: /召唤/ });
    await act(async () => {
      runButton.click();
      runButton.click();
    });
    expect(analysisSpies.fund).toHaveBeenCalledTimes(2);

    await act(async () => firstRequest.resolve('stale report'));

    expect(screen.getByRole('button', { name: '取消分析' })).toBeInTheDocument();
    await act(async () => secondRequest.resolve('fresh report'));
    expect(await screen.findByTestId('report')).toHaveTextContent('fresh report');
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
    const saveReport = vi.fn().mockResolvedValue(true);

    render(
      <PortfolioAnalysisModal
        portfolioStats={portfolioStats}
        settings={settings}
        marketData={[]}
        onSaveReport={saveReport}
        fundProfiles={{}}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /立即唤醒/ }));
    await waitFor(() => expect(screen.getByTestId('report')).toHaveTextContent('portfolio report'));
    expect(analysisSpies.portfolio).toHaveBeenCalledTimes(1);
    expect(saveReport).toHaveBeenCalledWith('portfolio', 'portfolio', 'portfolio report');
  });

  it('keeps the latest portfolio request loading when an older request settles', async () => {
    const firstRequest = createDeferred();
    const secondRequest = createDeferred();
    analysisSpies.portfolio
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);

    render(
      <PortfolioAnalysisModal
        portfolioStats={portfolioStats}
        settings={settings}
        marketData={[]}
        fundProfiles={{}}
        onClose={vi.fn()}
      />,
    );

    const runButton = screen.getByRole('button', { name: /立即唤醒/ });
    await act(async () => {
      runButton.click();
      runButton.click();
    });
    expect(analysisSpies.portfolio).toHaveBeenCalledTimes(2);

    await act(async () => firstRequest.resolve('stale portfolio report'));

    expect(screen.getByRole('button', { name: '取消分析' })).toBeInTheDocument();
    await act(async () => secondRequest.resolve('fresh portfolio report'));
    expect(await screen.findByTestId('report')).toHaveTextContent('fresh portfolio report');
  });

  it('does not reopen the portfolio modal when only the trigger rectangle changes', () => {
    const firstTriggerRect = { left: 10, top: 20, width: 120, height: 40 };
    const nextTriggerRect = { left: 80, top: 120, width: 160, height: 48 };
    const props = {
      portfolioStats,
      settings,
      marketData: [],
      fundProfiles: {},
      onClose: vi.fn(),
    };

    const { rerender } = render(<PortfolioAnalysisModal {...props} triggerRect={firstTriggerRect} />);
    expect(modalSpies.open).toHaveBeenCalledTimes(1);

    rerender(<PortfolioAnalysisModal {...props} triggerRect={nextTriggerRect} />);

    expect(modalSpies.open).toHaveBeenCalledTimes(1);
  });

  it('surfaces provider and degraded-snapshot failures in both entry paths', async () => {
    analysisSpies.fund.mockRejectedValue(Object.assign(new Error('前置行情 DEGRADED：market data missing'), {
      code: 'AI_MARKET_DATA_UNAVAILABLE',
      status: 'DEGRADED',
      reason: 'market data missing',
    }));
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
    expect(await screen.findByRole('alert')).toHaveTextContent(/行情数据 DEGRADED/);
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
