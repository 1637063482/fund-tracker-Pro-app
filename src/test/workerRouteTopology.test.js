// 单一 Cloudflare Worker URL 的受保护路由拓扑与鉴权契约测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const microstructureBridge = vi.hoisted(() => ({
  fetchMicrostructure: vi.fn(),
}));

vi.mock('../my-cors-proxy', () => microstructureBridge);

// ---
import worker from '../worker';

const sharedSecret = 'shared-secret';
const workerUrl = 'https://worker.example';

const makeEnv = (overrides = {}) => ({
  SYNC_SECRET: sharedSecret,
  BOND_CREDIT_SPREAD_SECRET: sharedSecret,
  FUND_DB: { put: vi.fn(), ...overrides.FUND_DB },
  ...overrides,
});

const makeRequest = (path, init = {}) => new Request(`${workerUrl}${path}`, init);

beforeEach(() => {
  microstructureBridge.fetchMicrostructure.mockReset();
  microstructureBridge.fetchMicrostructure.mockResolvedValue({
    overall_signal: 'DATA_GAP',
    timestamp: '2026-08-21T00:00:00.000Z',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('single Worker URL route topology', () => {
  it('reaches bond credit spreads, microstructure, and sync through the same URL', async () => {
    const upstreamFetch = vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => '' });
    vi.stubGlobal('fetch', upstreamFetch);
    const env = makeEnv();

    const creditResponse = await worker.fetch(
      makeRequest('/api/bond-credit-spreads', { headers: { Authorization: `Bearer ${sharedSecret}` } }),
      env,
      {},
    );
    const microstructureResponse = await worker.fetch(
      makeRequest('/api/market-microstructure', { headers: { Authorization: `Bearer ${sharedSecret}` } }),
      env,
      {},
    );
    const syncResponse = await worker.fetch(
      makeRequest('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncSecret: sharedSecret, funds: [], settings: {}, portfolioStats: {} }),
      }),
      env,
      {},
    );

    expect(creditResponse.status).toBe(502);
    expect(microstructureResponse.status).toBe(200);
    expect(syncResponse.status).toBe(200);
    expect(microstructureBridge.fetchMicrostructure).toHaveBeenCalledTimes(1);
    expect(env.FUND_DB.put).toHaveBeenCalledTimes(1);
    expect(upstreamFetch).toHaveBeenCalled();
  });

  it('fails closed when the shared secret is not configured', async () => {
    const upstreamFetch = vi.fn();
    vi.stubGlobal('fetch', upstreamFetch);

    const creditResponse = await worker.fetch(
      makeRequest('/api/bond-credit-spreads'),
      { FUND_DB: { put: vi.fn() } },
      {},
    );
    const microstructureResponse = await worker.fetch(
      makeRequest('/api/market-microstructure'),
      { FUND_DB: { put: vi.fn() } },
      {},
    );
    const syncResponse = await worker.fetch(
      makeRequest('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncSecret: sharedSecret, funds: [], settings: {}, portfolioStats: {} }),
      }),
      { FUND_DB: { put: vi.fn() } },
      {},
    );

    expect(creditResponse.status).toBe(503);
    expect(microstructureResponse.status).toBe(503);
    expect(syncResponse.status).toBe(503);
    expect(microstructureBridge.fetchMicrostructure).not.toHaveBeenCalled();
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it('does not write sync data when both the environment and request secrets are missing', async () => {
    const put = vi.fn();
    const response = await worker.fetch(
      makeRequest('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ funds: [], settings: {}, portfolioStats: {} }),
      }),
      { FUND_DB: { put } },
      {},
    );

    expect(response.status).toBe(503);
    expect(put).not.toHaveBeenCalled();
  });

  it('does not expose the manual cron runner as a public route', async () => {
    const runInspection = vi.spyOn(worker, 'runInspection');

    const response = await worker.fetch(makeRequest('/api/test_cron'), makeEnv(), {});

    expect(response.status).toBe(404);
    expect(runInspection).not.toHaveBeenCalled();
    runInspection.mockRestore();
  });

  it('keeps scheduled() on the production inspection path', async () => {
    const runInspection = vi.spyOn(worker, 'runInspection').mockResolvedValue('ok');
    const waitUntil = vi.fn();
    const env = makeEnv();

    await worker.scheduled({}, env, { waitUntil });

    expect(runInspection).toHaveBeenCalledWith(env, false, null);
    expect(waitUntil).toHaveBeenCalledOnce();
    runInspection.mockRestore();
  });

  it('rejects incorrect Authorization or sync credentials before dispatch', async () => {
    const upstreamFetch = vi.fn();
    vi.stubGlobal('fetch', upstreamFetch);
    const env = makeEnv();

    const creditResponse = await worker.fetch(
      makeRequest('/api/bond-credit-spreads', { headers: { Authorization: 'Bearer wrong-secret' } }),
      env,
      {},
    );
    const microstructureResponse = await worker.fetch(
      makeRequest('/api/market-microstructure', { headers: { Authorization: 'Bearer wrong-secret' } }),
      env,
      {},
    );
    const syncResponse = await worker.fetch(
      makeRequest('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncSecret: 'wrong-secret', funds: [], settings: {}, portfolioStats: {} }),
      }),
      env,
      {},
    );

    expect(creditResponse.status).toBe(401);
    expect(microstructureResponse.status).toBe(401);
    expect(syncResponse.status).toBe(401);
    expect(microstructureBridge.fetchMicrostructure).not.toHaveBeenCalled();
    expect(upstreamFetch).not.toHaveBeenCalled();
    expect(env.FUND_DB.put).not.toHaveBeenCalled();
  });
});
