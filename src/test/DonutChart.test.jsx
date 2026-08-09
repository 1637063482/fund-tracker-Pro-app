import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DonutChart } from '../components/UI/DonutChart';

describe('DonutChart hover tooltip', () => {
  it('renders only the custom tooltip and not the native SVG title', () => {
    const { container } = render(<DonutChart data={[{ name: 'A', value: 100 }, { name: 'B', value: 100 }]} />);

    expect(container.querySelector('title')).toBeNull();

    fireEvent.mouseEnter(container.querySelector('path'));
    expect(screen.getByText('A: ¥100.00 (50.00%)')).toBeInTheDocument();
  });

  it('shows the percentage when hovering a legend item without empty parentheses', () => {
    render(<DonutChart data={[{ name: 'A', value: 100 }, { name: 'B', value: 100 }]} />);

    fireEvent.mouseEnter(screen.getByText('A'));
    expect(screen.getByText('A: 50.00%')).toBeInTheDocument();
  });
});
