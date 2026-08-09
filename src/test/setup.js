// Test setup
import { vi } from 'vitest';
import '@testing-library/jest-dom';

// Mock ResizeObserver so components can measure their container in jsdom.
// Reports a 600px wide frame, matching the two-column archive trend layout.
class ResizeObserverMock {
  constructor(callback) {
    this.callback = callback;
  }

  observe(target) {
    this.callback([{ target, contentRect: { width: 600, height: 300 } }]);
  }

  unobserve() {}

  disconnect() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

// Mock Firebase
vi.mock('../config/firebase', () => ({
  db: {},
  appId: 'test-app-id',
  auth: {}
}));
