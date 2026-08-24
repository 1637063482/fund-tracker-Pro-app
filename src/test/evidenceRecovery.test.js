// 证据恢复合同、重试上限、来源 provenance 与取消链路测试
import { describe, expect, it, vi } from 'vitest';

import {
  runBoundedRecovery,
  validateEquivalentContract,
} from '../utils/ai/evidence/recovery';

const contract = {
  entity: 'index:000300',
  fields: ['price', 'observedAt'],
  unit: 'INDEX_POINT',
  observedAt: 'source-observation-time',
  usage: ['MARKET_PERMISSION', 'PRECISION_TRADE'],
};

const source = (name, run, sourceContract = contract) => ({
  name,
  contract: sourceContract,
  run,
});

describe('bounded evidence recovery', () => {
  it('rejects fallback with different entity unit or observed-time contract', async () => {
    const mismatches = [
      { ...contract, entity: 'index:399001' },
      { ...contract, unit: 'CNY_PER_USD' },
      { ...contract, observedAt: 'publication-time' },
      { ...contract, usage: ['CONTEXT_ONLY'] },
    ];

    mismatches.forEach(candidate => {
      const result = validateEquivalentContract(contract, candidate);
      expect(result).toMatchObject({ valid: false });
      expect(result.errors.length).toBeGreaterThan(0);
    });

    await expect(runBoundedRecovery({
      primary: source('primary', vi.fn()),
      fallback: source('mismatched', vi.fn(), { ...contract, unit: 'CNY_PER_USD' }),
    })).rejects.toMatchObject({ code: 'RECOVERY_CONTRACT_MISMATCH' });
  });

  it('accepts exactly one declared equivalent fallback', async () => {
    const primary = vi.fn().mockRejectedValue(new Error('primary unavailable'));
    const fallback = vi.fn().mockResolvedValue({ value: { price: 4000 }, status: 'READY' });

    const result = await runBoundedRecovery({
      primary: source('primary-index', primary),
      fallback: source('declared-equivalent-index', fallback),
      parse: vi.fn(async payload => payload),
    });

    expect(primary).toHaveBeenCalledTimes(2);
    expect(fallback).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      status: 'READY',
      source: 'declared-equivalent-index',
      recovered: true,
      retried: true,
      fallbackUsed: true,
      attemptCount: 3,
    });
    expect(result.value).toEqual({ value: { price: 4000 }, status: 'READY' });
    expect(result.attempts).toHaveLength(3);
    expect(result.attempts.every(attempt => (
      attempt.source && attempt.status && Number.isFinite(attempt.durationMs)
    ))).toBe(true);
  });

  it('passes one caller AbortSignal through retry, fallback and parsing', async () => {
    const controller = new AbortController();
    const signals = [];
    const primary = vi.fn(({ signal }) => {
      signals.push(signal);
      throw new Error('primary unavailable');
    });
    const fallback = vi.fn(({ signal }) => {
      signals.push(signal);
      return { value: 'ok', status: 'READY' };
    });

    await runBoundedRecovery({
      primary: source('primary', primary),
      fallback: source('fallback', fallback),
      signal: controller.signal,
      parse: vi.fn(async (payload, { signal }) => {
        signals.push(signal);
        return payload;
      }),
    });

    expect(signals).toHaveLength(4);
    expect(signals.every(signal => signal === controller.signal)).toBe(true);
  });

  it('does not retry a successful primary and never runs more than one fallback', async () => {
    const primary = vi.fn().mockResolvedValue({ value: 7, status: 'READY' });
    const fallback = vi.fn();

    const result = await runBoundedRecovery({
      primary: source('primary', primary),
      fallback: source('fallback', fallback),
      parse: vi.fn(async payload => payload),
    });

    expect(primary).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'READY', source: 'primary', recovered: false,
      retried: false, fallbackUsed: false, attemptCount: 1,
    });

    await expect(runBoundedRecovery({
      primary: source('primary', vi.fn().mockRejectedValue(new Error('down'))),
      fallback: [source('fallback-1', vi.fn()), source('fallback-2', vi.fn())],
    })).rejects.toMatchObject({ code: 'RECOVERY_FALLBACK_LIMIT' });
  });

  it('uses an independent timeout per attempt while preserving the real final status', async () => {
    vi.useFakeTimers();
    const primary = vi.fn(() => new Promise(() => {}));
    const retry = primary;
    const fallback = vi.fn().mockResolvedValue({ value: 'fallback-value', status: 'READY' });

    const pending = runBoundedRecovery({
      primary: source('primary', primary),
      fallback: source('fallback', fallback),
      timeoutMs: 10,
      parse: vi.fn(async payload => payload),
    });
    await vi.advanceTimersByTimeAsync(30);

    await expect(pending).resolves.toMatchObject({
      status: 'READY', source: 'fallback', fallbackUsed: true, attemptCount: 3,
    });
    expect(retry).toHaveBeenCalledTimes(2);
    expect(fallback).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('aborts primary, retry, fallback and parsing without a provider-style error', async () => {
    const controller = new AbortController();
    const calls = [];
    const primary = vi.fn(({ signal }) => {
      calls.push(signal);
      controller.abort(new DOMException('cancelled', 'AbortError'));
      return Promise.reject(new DOMException('cancelled', 'AbortError'));
    });
    const fallback = vi.fn(() => {
      throw new Error('fallback must not run');
    });
    const parse = vi.fn(async (_payload, { signal }) => {
      calls.push(signal);
      return _payload;
    });

    await expect(runBoundedRecovery({
      primary: source('primary', primary),
      fallback: source('fallback', fallback),
      signal: controller.signal,
      parse,
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(primary).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
    expect(calls[0]?.aborted).toBe(true);
  });
});
