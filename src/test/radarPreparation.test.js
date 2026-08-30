// 大盘雷达准备阶段的有界等待与降级测试
import { afterEach, describe, expect, it, vi } from 'vitest';

import { orchestratorChat } from '../utils/ai/orchestrator';

const snapshot = {
  schemaVersion: 'quantitative_snapshot.v2',
  status: 'READY',
  text: 'RADAR_MARKET_SNAPSHOT',
  marketText: 'RADAR_MARKET_SNAPSHOT',
  datasets: { market: { status: 'READY' } },
  evidence: [{ status: 'READY', data: { dataset: 'market.snapshot' } }],
};

const portfolioStats = {
  monthsLeft: 12,
  requiredMonthly: 1000,
  alpha: 0.01,
  deviationAmount: 0,
  totalCurrentValue: 100000,
  totalProfit: 1000,
  overallXirr: 0.08,
  overallSimpleReturn: 0.01,
};

const baseInput = (testRuntimeDeps, overrides = {}) => ({
  settings: {
    aiProvider: 'openai',
    openaiApiKey: 'offline-test-key',
    openaiModel: 'offline-test-model',
    maxToolLoops: 1,
  },
  portfolioStats,
  chatHistory: [],
  newMessage: '请分析当前大盘并给出后续观察框架',
  marketData: 'FETCH_NOW',
  todos: [],
  memos: [],
  useWebSearch: false,
  testRuntimeDeps,
  radarTimeouts: {
    quantitativeMs: 20,
    persistenceMs: 20,
    overnightMs: 20,
  },
  ...overrides,
});

const settleWithin = async (promise, timeoutMs = 100) => {
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
  });
  const result = await Promise.race([
    promise.then(value => ({ timedOut: false, value }), error => ({ timedOut: false, error })),
    timeout,
  ]);
  clearTimeout(timer);
  return result;
};

describe('radar preparation bounded stages', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('enters the provider when non-core snapshot persistence never settles', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'RADAR_PROVIDER_REACHED' } }] }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const persist = vi.fn((_value, _context, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('persistence stage aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }));
    const pending = orchestratorChat(baseInput({
      fetchQuantitativeSnapshot: vi.fn().mockResolvedValue(snapshot),
      persistQuantitativeSnapshot: persist,
      fetchOvernightMarketEvidence: vi.fn().mockResolvedValue({ lines: [], evidence: [] }),
    }, { signal: controller.signal, newMessage: '正式复核当前大盘并保存复核记录' }));

    const outcome = settleWithin(pending, 100);
    await vi.advanceTimersByTimeAsync(100);
    const result = await outcome;

    expect(result.timedOut).toBe(false);
    expect(fetchSpy).toHaveBeenCalled();
    expect(persist).toHaveBeenCalledOnce();
    controller.abort();
  });

  it('enters the provider when overnight evidence never settles', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'RADAR_PROVIDER_REACHED_AFTER_OVERNIGHT_GAP' } }] }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const overnight = vi.fn((_settings, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('overnight stage aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }));
    const pending = orchestratorChat(baseInput({
      fetchQuantitativeSnapshot: vi.fn().mockResolvedValue(snapshot),
      persistQuantitativeSnapshot: vi.fn().mockResolvedValue({ persisted: true }),
      fetchOvernightMarketEvidence: overnight,
    }, { signal: controller.signal }));

    const outcome = settleWithin(pending, 100);
    await vi.advanceTimersByTimeAsync(100);
    const result = await outcome;

    expect(result.timedOut).toBe(false);
    expect(fetchSpy).toHaveBeenCalled();
    expect(overnight).toHaveBeenCalledOnce();
    controller.abort();
  });

  it('enters the provider with a non-READY radar snapshot when the core stage times out', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'RADAR_PROVIDER_REACHED_AFTER_SNAPSHOT_GAP' } }] }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const fetchSnapshot = vi.fn((_settings, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('quantitative stage aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }));
    const pending = orchestratorChat(baseInput({
      fetchQuantitativeSnapshot: fetchSnapshot,
      persistQuantitativeSnapshot: vi.fn().mockResolvedValue({ persisted: false }),
      fetchOvernightMarketEvidence: vi.fn().mockResolvedValue({ lines: [], evidence: [] }),
    }, { signal: controller.signal }));

    const outcome = settleWithin(pending, 100);
    await vi.advanceTimersByTimeAsync(100);
    const result = await outcome;

    expect(result.timedOut).toBe(false);
    expect(fetchSpy).toHaveBeenCalled();
    const requestBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(JSON.stringify(requestBody.messages)).toContain('RADAR_QUANTITATIVE_SNAPSHOT_TIMEOUT');
    expect(JSON.stringify(requestBody.messages)).toContain('RADAR_PREFETCH_STATUS=MISSING');
    controller.abort();
  });

  it('preserves caller cancellation instead of degrading an aborted radar request', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const fetchSnapshot = vi.fn((_settings, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('request cancelled');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }));

    const pending = orchestratorChat(baseInput({
      fetchQuantitativeSnapshot: fetchSnapshot,
      persistQuantitativeSnapshot: vi.fn(),
      fetchOvernightMarketEvidence: vi.fn(),
    }, { signal: controller.signal }));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchSnapshot).toHaveBeenCalledOnce();
    expect(fetchSnapshot.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
