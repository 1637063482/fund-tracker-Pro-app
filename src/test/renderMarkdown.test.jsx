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

describe('Markdown tables', () => {
  it('keeps body rows in the table when trailing pipes are omitted', () => {
    const markdown = [
      '## Core evidence board',
      '',
      '| Metric | Trend |',
      '| --- | --- |',
      '| NAV | Up',
      '| Risk | Down',
    ].join('\n');

    const { container } = render(<>{renderMarkdown(markdown)}</>);
    const table = container.querySelector('table');

    expect(table).not.toBeNull();
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(table.querySelector('tbody')).toHaveTextContent('NAV');
    expect(table.querySelector('tbody')).toHaveTextContent('Up');
    expect([...container.querySelectorAll('p')].some((paragraph) =>
      paragraph.textContent?.includes('| NAV | Up'),
    )).toBe(false);

    const printDocument = new DOMParser().parseFromString(renderMarkdownForPrint(markdown), 'text/html');
    expect(printDocument.querySelectorAll('table tbody tr')).toHaveLength(2);
    expect(printDocument.querySelector('tbody')?.textContent).toContain('NAV');
  });

  it('accepts tables without either outer pipe', () => {
    const markdown = [
      'Metric | Trend',
      '--- | ---',
      'NAV | Up',
      'Risk | Down',
    ].join('\n');

    const { container } = render(<>{renderMarkdown(markdown)}</>);
    const table = container.querySelector('table');

    expect(table).not.toBeNull();
    expect(table.querySelectorAll('thead th')).toHaveLength(2);
    expect(table.querySelectorAll('tbody td')).toHaveLength(4);
    expect(table.querySelector('tbody')).toHaveTextContent('Risk');
  });

  it('keeps pipe prose as a paragraph when no separator follows it', () => {
    const { container } = render(<>{renderMarkdown('A | B\nC | D')}</>);

    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelector('p')).toHaveTextContent('A | B');
    expect(container.querySelector('p')).toHaveTextContent('C | D');
  });

  it('keeps long Chinese evidence tables readable in chat and print output', () => {
    const markdown = [
      '## 核心证据看板',
      '',
      '| 证据项 | 当前结论 | 关键证据 | 风险提示 |',
      '| --- | --- | --- | --- |',
      '| 宏观环境 | 维持观察 | 市场宽度与成交额尚未同步改善，仍需等待后续交易日确认 | 数据完整性不足时不要将观察结果写成确定性结论',
      '| 估值水平 | 暂不追高 | 估值分位仍处于历史中枢附近，缺少趋势反转的独立确认 | 证据不足时保留观察状态并记录待补数据',
    ].join('\n');

    const { container } = render(<>{renderMarkdown(markdown)}</>);
    const table = container.querySelector('table');
    const header = table?.querySelector('th');
    const cell = table?.querySelector('tbody td');

    expect(table).not.toBeNull();
    expect(table).toHaveClass('table-fixed');
    expect(table?.className).toContain('min-w-[36rem]');
    expect(header).toHaveClass('whitespace-normal', 'break-words', '[overflow-wrap:anywhere]');
    expect(header).not.toHaveClass('whitespace-nowrap');
    expect(cell).toHaveClass('whitespace-normal', 'break-words', '[overflow-wrap:anywhere]');
    expect(table?.closest('div')).toHaveClass('overflow-x-auto');

    const printDocument = new DOMParser().parseFromString(renderMarkdownForPrint(markdown), 'text/html');
    const printTable = printDocument.querySelector('table');
    const printHeaderStyle = printTable?.querySelector('th')?.getAttribute('style') || '';
    const printCellStyle = printTable?.querySelector('td')?.getAttribute('style') || '';

    expect(printTable?.getAttribute('style')).toContain('min-width:36rem');
    expect(printTable?.getAttribute('style')).toContain('table-layout:fixed');
    expect(printHeaderStyle).toContain('white-space:normal');
    expect(printHeaderStyle).toContain('overflow-wrap:anywhere');
    expect(printCellStyle).toContain('overflow-wrap:anywhere');
  });
});

describe('Markdown reasoning compatibility', () => {
  it('renders explicit reasoning in collapsed panel without parsing content', () => {
    render(<>{renderMarkdown('Visible answer text remains available.', null, 'Private reasoning marker')}</>);

    const reasoningToggle = screen.getByRole('button', { name: /AI/ });
    expect(reasoningToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Visible answer text remains available.')).toBeInTheDocument();
    expect(screen.queryByText('Private reasoning marker')).not.toBeInTheDocument();

    fireEvent.click(reasoningToggle);

    expect(reasoningToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Private reasoning marker')).toBeInTheDocument();
  });

  it('renders legacy embedded thinking without rewriting stored message', () => {
    const legacy = '### AI reasoning\n<div class="legacy-thinking">LEGACY_REASONING_MARKER</div>\n\nPublic legacy answer that remains visible.';
    const { container } = render(<>{renderMarkdown(legacy)}</>);

    expect(screen.getByText('Public legacy answer that remains visible.')).toBeInTheDocument();
    expect(screen.queryByText('LEGACY_REASONING_MARKER')).not.toBeInTheDocument();
    expect(container.textContent).toContain('Public legacy answer');
  });

  it('excludes reasoning from share and print output', () => {
    const legacy = '### AI reasoning\n<div class="legacy-thinking">PRINT_REASONING_MARKER</div>\n\nPublic printable answer with enough text.';

    expect(renderMarkdownForPrint(legacy)).toContain('Public printable answer with enough text.');
    expect(renderMarkdownForPrint(legacy)).not.toContain('PRINT_REASONING_MARKER');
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
