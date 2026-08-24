import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderMarkdown, renderMarkdownForPrint } from '../utils/renderMarkdown';

describe('Markdown chart images', () => {
  it('preserves a QuickChart URL with date labels without injecting percentage-format spans', () => {
    const config = {
      type: 'line',
      data: { labels: ['2026-08-02'], datasets: [{ label: '净值', data: [1.02] }] },
    };
    const chartUrl = `https://quickchart.io/chart?c=${encodeURIComponent(JSON.stringify(config))}`;
    const { container } = render(<>{renderMarkdown(`![趋势图](${chartUrl})`)}</>);
    const image = container.querySelector('img');

    expect(image).toHaveAttribute('src', chartUrl);
    expect(image.getAttribute('src')).not.toContain('<span');
  });

  it('preserves the same URL when generating print HTML', () => {
    const config = {
      type: 'line',
      data: { labels: ['2026-08-02'], datasets: [{ label: '净值', data: [1.02] }] },
    };
    const chartUrl = `https://quickchart.io/chart?c=${encodeURIComponent(JSON.stringify(config))}`;

    expect(renderMarkdownForPrint(`![趋势图](${chartUrl})`)).toContain(`src="${chartUrl}"`);
  });
});

describe('Markdown evidence diagnostics', () => {
  it('keeps evidence issue details collapsed until the user expands them', () => {
    render(<>{renderMarkdown([
      '条件式分析仍然可见。',
      '',
      '### ⚠️ 证据缺口（1）',
      '以下工具未达到 READY：',
      '- `get_macro_data` · MISSING · MISSING_CPI · fixture source',
    ].join('\n'))}</>);

    expect(screen.getByText('条件式分析仍然可见。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /证据缺口（1）/ })).toBeInTheDocument();
    expect(screen.queryByText(/MISSING_CPI/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /证据缺口（1）/ }));

    expect(screen.getByText(/MISSING_CPI/)).toBeInTheDocument();
  });

  it('keeps the full answer visible and collapses the structured claim audit by default', () => {
    const answerContract = {
      claims: [{
        id: 'claim-1',
        text: '精确金额缺少可核验来源。',
        supportStatus: 'UNSUPPORTED',
        uncertainty: 'HIGH',
        evidenceRefs: [{ callId: 'market-1', domain: 'market', status: 'MISSING' }],
        invalidators: ['行情源恢复并完成复核'],
      }],
    };

    render(<>{renderMarkdown('完整回答：不建议买入1000元。', answerContract)}</>);

    expect(screen.getByText('完整回答：不建议买入1000元。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /主张证据审计/ })).toBeInTheDocument();
    expect(screen.queryByText(/行情源恢复并完成复核/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /主张证据审计/ }));

    expect(screen.getByText(/MISSING/)).toBeInTheDocument();
    expect(screen.getByText(/行情源恢复并完成复核/)).toBeInTheDocument();
  });
});
