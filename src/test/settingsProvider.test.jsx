// AI provider settings coverage
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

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

import { ProxySettingsModal } from '../components/Settings/ProxySettingsModal';

describe('AI provider settings', () => {
  it('exposes OpenAI model and API key fields for the OpenAI provider', () => {
    render(
      <ProxySettingsModal
        settings={{ aiProvider: 'openai', openaiApiKey: '', openaiModel: 'gpt-4o' }}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByPlaceholderText('输入 OpenAI API Key')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('gpt-4o')).toBeInTheDocument();
  });
});
