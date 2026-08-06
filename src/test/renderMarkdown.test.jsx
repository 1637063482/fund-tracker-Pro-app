import { render } from '@testing-library/react';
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
