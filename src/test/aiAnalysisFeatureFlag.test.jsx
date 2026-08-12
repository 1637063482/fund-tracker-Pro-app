// AI 分析入口功能开关测试
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const analysisSpies = vi.hoisted(() => ({
  fund: vi.fn(),
  portfolio: vi.fn(),
}));

const coreBoundarySpies = vi.hoisted(() => ({
  fetchSnapshot: vi.fn(),
  persistSnapshot: vi.fn(),
  tavily: vi.fn(),
  orchestrator: vi.fn(),
}));

vi.mock('../utils/ai', () => ({
  analyzeFundWithAI: analysisSpies.fund,
  analyzePortfolioWithAI: analysisSpies.portfolio,
}));

vi.mock('../utils/ai/market-snapshot', () => ({
  fetchQuantitativeSnapshot: coreBoundarySpies.fetchSnapshot,
  persistQuantitativeSnapshot: coreBoundarySpies.persistSnapshot,
}));

vi.mock('../utils/ai/search-engines', () => ({
  fetchTavilySearch: coreBoundarySpies.tavily,
}));

vi.mock('../utils/ai/orchestrator', () => ({
  orchestratorChat: coreBoundarySpies.orchestrator,
}));

vi.mock('../hooks/useFocusTrap', () => ({
  useFocusTrap: () => ({ current: null }),
}));

vi.mock('../hooks/useModalAnimation', () => ({
  useModalAnimation: () => ({
    isOpen: true,
    open: vi.fn(),
    close: vi.fn(),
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

import { FundProfileModal } from '../components/Fund/FundProfileModal';
import { PortfolioAnalysisModal } from '../components/Portfolio/PortfolioAnalysisModal';
import { analyzeFundWithAI, analyzePortfolioWithAI } from '../utils/ai/core';
import { ENABLE_AI_ANALYSIS_REGENERATION } from '../config/featureFlags';

const settings = {
  animationSpeed: 1,
  aiProvider: 'openai',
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

describe('AI analysis regeneration feature flag', () => {
  beforeEach(() => {
    analysisSpies.fund.mockReset();
    analysisSpies.portfolio.mockReset();
    analysisSpies.fund.mockResolvedValue('new fund report');
    analysisSpies.portfolio.mockResolvedValue('new portfolio report');
    coreBoundarySpies.fetchSnapshot.mockReset().mockResolvedValue({ marketText: '', text: '' });
    coreBoundarySpies.persistSnapshot.mockReset().mockResolvedValue({ persisted: false });
    coreBoundarySpies.tavily.mockReset().mockResolvedValue('');
    coreBoundarySpies.orchestrator.mockReset().mockResolvedValue('report');
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('external request must not happen'); }));
  });

  it('keeps the deployment default closed and blocks direct analysis services before prefetch', async () => {
    expect(ENABLE_AI_ANALYSIS_REGENERATION).toBe(false);

    const fundError = await analyzeFundWithAI({ tavilyApiKey: 'tavily-key' }, fund, profile).catch(value => value);
    const portfolioError = await analyzePortfolioWithAI({ tavilyApiKey: 'tavily-key' }, portfolioStats, []).catch(value => value);

    expect(fundError).toMatchObject({ code: 'AI_ANALYSIS_DISABLED' });
    expect(portfolioError).toMatchObject({ code: 'AI_ANALYSIS_DISABLED' });
    expect(coreBoundarySpies.fetchSnapshot).not.toHaveBeenCalled();
    expect(coreBoundarySpies.tavily).not.toHaveBeenCalled();
    expect(coreBoundarySpies.orchestrator).not.toHaveBeenCalled();
  });

  it('keeps both one-click analysis entry points disabled by default', () => {
    render(
      <>
        <FundProfileModal
          fund={fund}
          profile={profile}
          marketData={[]}
          settings={settings}
          onClose={vi.fn()}
        />
        <PortfolioAnalysisModal
          portfolioStats={portfolioStats}
          settings={settings}
          marketData={[]}
          fundProfiles={{}}
          onClose={vi.fn()}
        />
      </>,
    );

    expect(screen.getAllByText(/分析链路维护中/)).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '分析链路维护中' }));
    fireEvent.click(screen.getByRole('button', { name: '全盘分析链路维护中' }));

    expect(analysisSpies.fund).not.toHaveBeenCalled();
    expect(analysisSpies.portfolio).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('keeps cached single-fund and portfolio reports readable while regeneration is disabled', () => {
    render(
      <>
        <FundProfileModal
          fund={fund}
          profile={profile}
          marketData={[]}
          settings={{ ...settings, ntfyTopic: 'test-topic' }}
          cachedReport={{ kind: 'fund', key: '000001', text: 'cached fund report' }}
          onClose={vi.fn()}
        />
        <PortfolioAnalysisModal
          portfolioStats={portfolioStats}
          settings={{ ...settings, ntfyTopic: 'test-topic' }}
          marketData={[]}
          cachedReport={{ kind: 'portfolio', key: 'portfolio', text: 'cached portfolio report' }}
          onClose={vi.fn()}
        />
      </>,
    );

    expect(screen.getAllByTestId('report')).toHaveLength(2);
    expect(screen.getByText('cached fund report')).toBeInTheDocument();
    expect(screen.getByText('cached portfolio report')).toBeInTheDocument();
  });

});
