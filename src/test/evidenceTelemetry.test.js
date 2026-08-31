// 隐私安全证据遥测事件、日聚合与滚动 SLO reducer 测试
import { describe, expect, it, vi } from 'vitest';

import {
  buildEvidenceTelemetryEvent,
  emitEvidenceTelemetry,
  reduceEvidenceDaily,
  reduceRollingSlo,
} from '../utils/ai/evidence/telemetry';

const event = (overrides = {}) => buildEvidenceTelemetryEvent({
  route: 'chat',
  toolName: 'get_market_snapshot',
  domain: 'core',
  finalStatus: 'READY',
  reasonCode: null,
  source: 'https://quotes.example.test/api/market',
  durationMs: 100,
  attemptCount: 1,
  retried: false,
  fallbackUsed: false,
  recovered: false,
  cancelled: false,
  createdAt: '2026-08-25T01:00:00.000Z',
  ...overrides,
});

describe('privacy-safe evidence telemetry', () => {
  it('writes only the metadata allowlist and normalizes source without retaining URL query or key', () => {
    const result = event();

    expect(result).toMatchObject({
      route: 'chat',
      toolName: 'get_market_snapshot',
      domain: 'core',
      finalStatus: 'READY',
      source: 'quotes_example_test',
      durationMs: 100,
      attemptCount: 1,
      retried: false,
      fallbackUsed: false,
      recovered: false,
      cancelled: false,
      createdAt: '2026-08-25T01:00:00.000Z',
    });
    expect(result.expiresAt).toBe('2026-09-24T01:00:00.000Z');
    expect(() => event({ expiresAt: '2026-09-25T01:00:00.000Z' })).toThrow(/TELEMETRY_/);
    expect(Object.keys(result).sort()).toEqual([
      'attemptCount', 'cancelled', 'createdAt', 'domain', 'durationMs',
      'expiresAt', 'fallbackUsed', 'finalStatus', 'reasonCode', 'recovered',
      'retried', 'route', 'source', 'toolName',
    ].sort());
    expect(JSON.stringify(result)).not.toContain('api_key');
    expect(JSON.stringify(result)).not.toContain('https://');
    expect(() => event({ source: 'https://quotes.example.test/api/market?api_key=never-store' }))
      .toThrow(/TELEMETRY_/);
    expect(() => event({ source: 'fund-019354-source' })).toThrow(/TELEMETRY_/);
  });

  it('rejects sensitive or unknown input instead of silently preserving it', () => {
    const sensitiveFields = [
      'prompt', 'question', 'answer', 'reasoning', 'claimText', 'portfolio',
      'amount', 'fundCode', 'rawPayload', 'memo', 'todo', 'argsSummary',
    ];

    sensitiveFields.forEach(field => {
      expect(() => event({ [field]: 'do-not-store' })).toThrow(/TELEMETRY_/);
    });
    expect(() => event({ reasonCode: 'claim text' })).toThrow(/TELEMETRY_/);
    expect(() => event({ sourceUrl: 'https://quotes.example.test/?key=secret' }))
      .toThrow(/TELEMETRY_/);
  });

  it('reduces daily metadata while excluding cancelled, disabled, non-trading and optional-unreferenced events', () => {
    const daily = reduceEvidenceDaily([
      event({ finalStatus: 'READY', durationMs: 50 }),
      event({ finalStatus: 'MIXED', durationMs: 150 }),
      event({ finalStatus: 'MISSING', reasonCode: 'SOURCE_MISSING', durationMs: 300 }),
      event({ finalStatus: 'ERROR', reasonCode: 'SOURCE_ERROR', durationMs: 400 }),
      event({ finalStatus: 'MISSING', domain: 'optional', reasonCode: 'OPTIONAL_UNREFERENCED' }),
      event({ finalStatus: 'ERROR', reasonCode: 'NON_TRADING_SKIP' }),
      event({ finalStatus: 'DISABLED', reasonCode: 'FEATURE_DISABLED' }),
      event({ finalStatus: 'CANCELLED', cancelled: true, reasonCode: 'USER_CANCELLED' }),
    ], { dayKey: '2026-08-25', expiresAt: '2027-02-21T00:00:00.000Z' });

    expect(daily).toMatchObject({
      dayKey: '2026-08-25',
      eventCount: 8,
      coreEligibleCount: 4,
      coreReadyMixedCount: 2,
      coreMissingErrorCount: 2,
      unexpectedFailureCount: 2,
      optionalUnreferencedCount: 1,
      nonTradingSkipCount: 1,
      disabledCount: 1,
      cancelledCount: 1,
      durationMsP50: 225,
      durationMsP95: 400,
    });
    expect(daily.coreReadyMixedRate).toBe(0.5);
    expect(daily.coreMissingErrorRate).toBe(0.5);
    expect(daily.recoverySuccessRate).toBeNull();
    expect(daily.cancellationRate).toBe(0.125);
  });

  it('counts provider and proxy errors as unexpected core failures while keeping optional-ready out of the core denominator', () => {
    const daily = reduceEvidenceDaily([
      event({ finalStatus: 'ERROR', reasonCode: 'PROVIDER_FORMAT_ERROR' }),
      event({ finalStatus: 'ERROR', reasonCode: 'PROXY_ERROR' }),
      event({ domain: 'optional', finalStatus: 'ERROR', reasonCode: 'OPTIONAL_SOURCE_ERROR' }),
      event({ domain: 'optional', finalStatus: 'READY' }),
      event({ domain: 'optional', finalStatus: 'MISSING', reasonCode: 'OPTIONAL_SOURCE_MISSING' }),
      event({ domain: 'optional', finalStatus: 'MISSING', reasonCode: 'OPTIONAL_UNREFERENCED' }),
    ], { dayKey: '2026-08-25' });

    expect(daily).toMatchObject({
      providerFormatErrorCount: 1,
      proxyErrorCount: 1,
      coreEligibleCount: 4,
      coreMissingErrorCount: 4,
      unexpectedFailureCount: 4,
      optionalUnreferencedCount: 1,
    });
    expect(daily.coreReadyMixedCount).toBe(0);
  });

  it('does not claim exact daily percentiles from a summary-only rolling window', () => {
    const result = reduceRollingSlo([{
      dayKey: '2026-08-25',
      isTradingDay: true,
      aggregate: {
        dayKey: '2026-08-25',
        eventCount: 2,
        coreEligibleCount: 2,
        coreReadyMixedCount: 2,
        coreMissingErrorCount: 0,
        durationMsP50: 100,
        durationMsP95: 200,
      },
    }], { windowSize: 1 });

    expect(result.durationMsP50).toBeNull();
    expect(result.durationMsP95).toBeNull();
  });

  it('does not combine event-level percentiles with summary-only days', () => {
    const result = reduceRollingSlo([
      {
        dayKey: '2026-08-24',
        isTradingDay: true,
        events: [event({ createdAt: '2026-08-24T01:00:00.000Z', durationMs: 100 })],
      },
      {
        dayKey: '2026-08-25',
        isTradingDay: true,
        aggregate: {
          dayKey: '2026-08-25', eventCount: 1,
          coreEligibleCount: 1, coreReadyMixedCount: 1,
          durationMsP50: 200, durationMsP95: 200,
        },
      },
    ], { windowSize: 2 });

    expect(result.durationMsP50).toBeNull();
    expect(result.durationMsP95).toBeNull();
  });

  it('derives the default daily expiry from the latest event timestamp', () => {
    const daily = reduceEvidenceDaily([
      event({ createdAt: '2026-08-25T01:00:00.000Z' }),
    ], {
      dayKey: '2026-08-25',
      now: new Date('2026-08-25T04:00:00.000Z'),
    });

    expect(daily.updatedAt).toBe('2026-08-25T01:00:00.000Z');
    expect(daily.expiresAt).toBe('2027-02-21T01:00:00.000Z');
  });

  it('uses only supplied valid trading days and reports, without fabricating, the 20-day SLO window', () => {
    const days = Array.from({ length: 20 }, (_, index) => ({
      dayKey: `2026-08-${String(index + 1).padStart(2, '0')}`,
      isTradingDay: true,
      events: [event({
        createdAt: `2026-08-${String(index + 1).padStart(2, '0')}T01:00:00.000Z`,
        durationMs: index + 1,
        finalStatus: index === 19 ? 'MISSING' : 'READY',
        reasonCode: index === 19 ? 'SOURCE_MISSING' : null,
      })],
    }));
    days.splice(5, 0, {
      dayKey: '2026-08-06-weekend',
      isTradingDay: false,
      events: [event({ finalStatus: 'ERROR', reasonCode: 'NON_TRADING_SKIP' })],
    });

    const result = reduceRollingSlo(days, { windowSize: 20 });

    expect(result).toMatchObject({
      windowSize: 20,
      windowComplete: true,
      tradingDayCount: 20,
      dayKeys: expect.arrayContaining(['2026-08-01', '2026-08-20']),
      coreEligibleCount: 20,
      coreReadyMixedCount: 19,
      coreMissingErrorCount: 1,
      unexpectedFailureCount: 1,
    });
    expect(result.coreReadyMixedRate).toBe(0.95);
    expect(result.coreMissingErrorRate).toBe(0.05);
    expect(result.sloGate).toMatchObject({
      readyMixedPass: true,
      missingErrorPass: false,
    });
    expect(result.recoverySuccessRate).toBeNull();
    expect(result.durationMsP50).toBeGreaterThan(0);
    expect(result.durationMsP95).toBeGreaterThan(result.durationMsP50);
  });

  it('persists only the built event and daily delta through the owner-scoped DAO', async () => {
    const dao = {
      recordEvent: vi.fn().mockResolvedValue({ id: 'event-1' }),
      mergeDailyAggregate: vi.fn().mockResolvedValue(undefined),
      cleanupExpired: vi.fn().mockResolvedValue({ skipped: false }),
    };
    const result = await emitEvidenceTelemetry({
      firestoreContext: { db: {}, appId: 'test-app', userId: 'owner-1' },
      dao,
      event: event({ reasonCode: 'SOURCE_TIMEOUT', retried: true, recovered: true }),
      now: new Date('2026-08-25T02:00:00.000Z'),
    });

    expect(result).toMatchObject({ persisted: true, dayKey: '2026-08-25' });
    expect(dao.recordEvent).toHaveBeenCalledWith('owner-1', expect.objectContaining({
      reasonCode: 'SOURCE_TIMEOUT', recovered: true,
    }));
    expect(dao.recordEvent.mock.calls[0][1]).not.toHaveProperty('argsSummary');
    expect(dao.mergeDailyAggregate).toHaveBeenCalledWith('owner-1', '2026-08-25', expect.objectContaining({
      eventCount: 1, recoveredCount: 1,
    }));
    expect(dao.cleanupExpired).toHaveBeenCalledOnce();
  });

  it('fails open with a controlled code when telemetry persistence fails', async () => {
    const warn = console.warn;
    const calls = [];
    console.warn = (...args) => calls.push(args);
    try {
      const options = {
        firestoreContext: { db: {}, appId: 'test-app', userId: 'owner-1' },
        dao: {
          recordEvent: vi.fn().mockRejectedValue(Object.assign(new Error('prompt must never log'), { code: 'permission-denied' })),
          mergeDailyAggregate: vi.fn(),
          cleanupExpired: vi.fn(),
        },
        event: event(),
      };
      const result = await emitEvidenceTelemetry(options);
      const repeatedResult = await emitEvidenceTelemetry(options);
      expect(result).toMatchObject({ persisted: false, errorCode: 'permission-denied', warningEmitted: true });
      expect(repeatedResult).toMatchObject({ persisted: false, errorCode: 'permission-denied', warningEmitted: false });
      expect(calls).toHaveLength(1);
      expect(JSON.stringify(calls)).not.toContain('prompt must never log');
    } finally {
      console.warn = warn;
    }
  });

  it.each([
    ['recordEvent', Object.assign(new Error('prompt must never log'), { code: 'already-exists' })],
    ['mergeDailyAggregate', Object.assign(new Error('answer must never log'), { code: 'failed-precondition' })],
    ['cleanupExpired', Object.assign(new Error('raw payload must never log'), { code: 'failed-precondition' })],
  ])('reports the failing persistence stage for %s', async (failureStage, error) => {
    const dao = {
      recordEvent: vi.fn().mockResolvedValue({ id: 'event-1' }),
      mergeDailyAggregate: vi.fn().mockResolvedValue(undefined),
      cleanupExpired: vi.fn().mockResolvedValue({ skipped: false }),
    };
    dao[failureStage].mockRejectedValue(error);

    const result = await emitEvidenceTelemetry({
      firestoreContext: { db: {}, appId: 'test-app', userId: 'owner-1' },
      dao,
      event: event(),
    });

    expect(result).toMatchObject({
      persisted: false,
      errorCode: error.code,
      failureStage,
    });
    expect(JSON.stringify(result)).not.toMatch(/prompt|answer|raw payload/i);
  });

  it('does not persist after caller cancellation', async () => {
    const controller = new AbortController();
    controller.abort(new DOMException('cancelled', 'AbortError'));
    const dao = {
      recordEvent: vi.fn(),
      mergeDailyAggregate: vi.fn(),
      cleanupExpired: vi.fn(),
    };

    await expect(emitEvidenceTelemetry({
      firestoreContext: { db: {}, appId: 'test-app', userId: 'owner-1' },
      dao,
      event: event(),
      signal: controller.signal,
    })).resolves.toMatchObject({ persisted: false, skipped: true });
    expect(dao.recordEvent).not.toHaveBeenCalled();
  });
});
