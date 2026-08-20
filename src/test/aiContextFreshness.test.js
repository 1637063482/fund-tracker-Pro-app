// AI 上下文分域新鲜度合同测试
import { describe, expect, it } from 'vitest';

// ---
import { assessContextFreshness, createContextFreshness, formatContextFreshness } from '../utils/ai/context-manager';
import { clearDataCache, getDataCache } from '../utils/ai/precompute';

describe('AI context freshness', () => {
  it('keeps observed, fetched, and stale timestamps distinct per context domain', () => {
    const freshness = createContextFreshness({
      domain: 'NAV',
      observedAt: '2026-08-13T06:59:00.000Z',
      fetchedAt: '2026-08-13T07:00:00.000Z',
      ttlMs: 5 * 60 * 1000,
      now: '2026-08-13T07:03:00.000Z',
    });

    expect(freshness).toEqual({
      domain: 'NAV',
      status: 'READY',
      observedAt: '2026-08-13T06:59:00.000Z',
      fetchedAt: '2026-08-13T07:00:00.000Z',
      effectiveAvailableAt: null,
      staleAfter: '2026-08-13T07:04:00.000Z',
      source: 'UNKNOWN',
      sourceDate: null,
      coverage: 1,
      qualityFlags: [],
    });
    expect(formatContextFreshness(freshness)).toContain('NAV: READY');
    expect(formatContextFreshness(freshness)).toContain('effectiveAvailableAt=MISSING');
  });

  it('preserves source times but marks expired context STALE', () => {
    const freshness = createContextFreshness({
      domain: 'MARKET',
      observedAt: '2026-08-13T06:59:00.000Z',
      fetchedAt: '2026-08-13T07:00:00.000Z',
      ttlMs: 60 * 1000,
      now: '2026-08-13T07:02:00.000Z',
    });

    expect(freshness).toMatchObject({
      domain: 'MARKET',
      status: 'STALE',
      observedAt: '2026-08-13T06:59:00.000Z',
      fetchedAt: '2026-08-13T07:00:00.000Z',
    });
    expect(assessContextFreshness({ ...freshness, status: 'READY' }, '2026-08-13T07:03:00.000Z').status).toBe('STALE');
  });

  it('marks context stale at the exact staleAfter boundary', () => {
    const staleAfter = '2026-08-13T07:01:00.000Z';
    const freshness = createContextFreshness({
      domain: 'MARKET',
      observedAt: '2026-08-13T06:59:00.000Z',
      fetchedAt: '2026-08-13T07:00:00.000Z',
      staleAfter,
      now: staleAfter,
    });

    expect(freshness.status).toBe('STALE');
    expect(assessContextFreshness({ ...freshness, status: 'READY' }, staleAfter).status).toBe('STALE');
  });

  it('does not share an untyped global cache timestamp across ledger, NAV, and market domains', () => {
    const nav = createContextFreshness({ domain: 'NAV', fetchedAt: '2026-08-13T07:00:00.000Z', ttlMs: 300000 });
    const market = createContextFreshness({ domain: 'MARKET', fetchedAt: '2026-08-13T07:01:00.000Z', ttlMs: 60000 });
    const ledger = createContextFreshness({ domain: 'PORTFOLIO_LEDGER', fetchedAt: '2026-08-13T07:02:00.000Z', ttlMs: null });

    expect(new Set([nav.domain, market.domain, ledger.domain]).size).toBe(3);
    expect(nav.staleAfter).not.toBe(market.staleAfter);
    expect(ledger.staleAfter).toBeNull();
  });

  it('degrades a newly fetched NAV when its market observation time is unknown', () => {
    const freshness = createContextFreshness({
      domain: 'NAV',
      fetchedAt: '2026-08-13T07:00:00.000Z',
      source: '蛋卷基金',
      sourceDate: '08-12',
      ttlMs: 300000,
    });

    expect(freshness).toMatchObject({ status: 'DEGRADED', source: '蛋卷基金', sourceDate: '08-12', observedAt: null });
    expect(formatContextFreshness(freshness)).toContain('source=蛋卷基金');
  });

  it('labels NAV-derived portfolio values as a portfolio NAV snapshot rather than index valuation', () => {
    clearDataCache();
    const cache = getDataCache({
      totalCurrentValue: 100,
      computedFundsWithMetrics: [{
        currentValue: 100,
        isArchived: false,
        fundCode: '000001',
        navEvidence: {
          source: 'verified',
          sourceDate: '2026-08-13',
          observedAt: '2026-08-13T06:59:00.000Z',
          fetchedAt: '2026-08-13T07:00:00.000Z',
          effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
          staleAfter: '2026-08-17T07:00:00.000Z',
        },
        transactions: [{ date: '2026-08-12' }],
      }],
    }, { idleFunds: 0, targetAnnualRate: 5 });

    expect(cache.freshnessByDomain.nav).toMatchObject({ domain: 'NAV', fetchedAt: '2026-08-13T07:00:00.000Z', source: 'verified' });
    expect(cache.freshnessByDomain.nav.staleAfter).toBe('2026-08-17T07:00:00.000Z');
    expect(cache.freshnessByDomain.portfolioNavSnapshot).toMatchObject({
      domain: 'PORTFOLIO_NAV_SNAPSHOT', observedAt: '2026-08-13T06:59:00.000Z',
    });
    expect(cache.freshnessByDomain).not.toHaveProperty('portfolioMarkToMarket');
    expect(cache.freshnessByDomain).not.toHaveProperty('valuation');
    expect(cache.freshnessByDomain.portfolioLedger).toMatchObject({ domain: 'PORTFOLIO_LEDGER', observedAt: '2026-08-12T00:00:00.000Z' });
    clearDataCache();
  });

  it('anchors NAV freshness to the source observation instead of fetch time', () => {
    const freshness = createContextFreshness({
      domain: 'NAV',
      observedAt: '2026-08-13T06:59:00.000Z',
      fetchedAt: '2026-08-13T07:30:00.000Z',
      ttlMs: 5 * 60 * 1000,
      now: '2026-08-13T07:01:00.000Z',
    });

    expect(freshness.staleAfter).toBe('2026-08-13T07:04:00.000Z');
    expect(freshness.status).toBe('READY');
  });

  it('does not count a navEvidence object with missing times as covered', () => {
    clearDataCache();
    const cache = getDataCache({
      totalCurrentValue: 200,
      computedFundsWithMetrics: [
        { currentValue: 100, fundCode: '000001', navEvidence: { source: 'legacy', observedAt: null, fetchedAt: null } },
        {
          currentValue: 100,
          fundCode: '000002',
          navEvidence: {
            source: 'verified', sourceDate: '2026-08-13', observedAt: '2026-08-13T06:00:00.000Z',
            fetchedAt: '2026-08-13T07:00:00.000Z', effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
            staleAfter: '2026-08-17T06:00:00.000Z',
          },
        },
      ],
    }, { idleFunds: 0, targetAnnualRate: 5 });

    expect(cache.freshnessByDomain.nav).toMatchObject({ status: 'DEGRADED', coverage: 0.5 });
    expect(cache.freshnessByDomain.nav.qualityFlags).toContain('PARTIAL_FUND_COVERAGE');
    expect(cache.freshnessByDomain.nav.source).toBe('verified');
    clearDataCache();
  });

  it('does not count manual valuations in the NAV coverage denominator', () => {
    clearDataCache();
    const cache = getDataCache({
      totalCurrentValue: 200,
      computedFundsWithMetrics: [
        { mode: 'manual', currentValue: 100, fundCode: 'manual-1' },
        {
          mode: 'auto',
          currentValue: 100,
          fundCode: '000001',
          shares: 10,
          navEvidence: {
            source: 'verified',
            sourceDate: '2026-08-19',
            observedAt: '2026-08-19T07:00:00.000Z',
            fetchedAt: '2026-08-19T07:01:00.000Z',
            effectiveAvailableAt: '2026-08-19T07:01:00.000Z',
            staleAfter: '2026-12-31T07:00:00.000Z',
          },
        },
      ],
    }, { idleFunds: 0, targetAnnualRate: 5 });

    expect(cache.freshnessByDomain.nav).toMatchObject({ status: 'READY', coverage: 1 });
    expect(cache.freshnessByDomain.portfolioNavSnapshot).toMatchObject({ status: 'READY', coverage: 1 });
    clearDataCache();
  });

  it('keeps a zero-valued auto holding in the NAV coverage denominator', () => {
    clearDataCache();
    const cache = getDataCache({
      totalCurrentValue: 100,
      computedFundsWithMetrics: [
        { mode: 'auto', currentValue: 0, fundCode: '000002', shares: 10, navEvidence: null },
        {
          mode: 'auto',
          currentValue: 100,
          fundCode: '000001',
          shares: 10,
          navEvidence: {
            source: 'verified',
            sourceDate: '2026-08-19',
            observedAt: '2026-08-19T07:00:00.000Z',
            fetchedAt: '2026-08-19T07:01:00.000Z',
            effectiveAvailableAt: '2026-08-19T07:01:00.000Z',
            staleAfter: '2026-12-31T07:00:00.000Z',
          },
        },
      ],
    }, { idleFunds: 0, targetAnnualRate: 5 });

    expect(cache.freshnessByDomain.nav).toMatchObject({ status: 'DEGRADED', coverage: 0.5 });
    expect(cache.freshnessByDomain.nav.qualityFlags).toContain('PARTIAL_FUND_COVERAGE');
    clearDataCache();
  });
});
