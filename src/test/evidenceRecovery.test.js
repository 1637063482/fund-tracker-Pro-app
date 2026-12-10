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

  it('passes a distinct attempt signal to retry, fallback and parsing while retaining the caller signal as metadata', async () => {
    const controller = new AbortController();
    const calls = [];
    const primary = vi.fn(({ signal }) => {
      calls.push({ signal });
      throw new Error('primary unavailable');
    });
    const fallback = vi.fn(({ signal }) => {
      calls.push({ signal });
      return { value: 'ok', status: 'READY' };
    });

    await runBoundedRecovery({
      primary: source('primary', primary),
      fallback: source('fallback', fallback),
      signal: controller.signal,
      parse: vi.fn(async (payload, { signal }) => {
        calls.push({ signal });
        return payload;
      }),
    });

    expect(calls).toHaveLength(4);
    expect(calls.every(({ signal }) => signal !== controller.signal)).toBe(true);
    expect(calls[0].signal).not.toBe(calls[1].signal);
    expect(calls[1].signal).not.toBe(calls[2].signal);
    expect(calls[2].signal).toBe(calls[3].signal);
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
    const primary = vi.fn(({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const fallback = vi.fn().mockResolvedValue({ value: 'fallback-value', status: 'READY' });

    try {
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
      expect(primary).toHaveBeenCalledTimes(2);
      expect(fallback).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts a timed-out primary attempt before starting retry or fallback', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const active = new Set();
    const activeAtStart = [];
    const attempts = [];
    const primary = vi.fn(({ signal, callerSignal }) => new Promise((resolve, reject) => {
      const attempt = { signal, callerSignal, settled: false };
      attempts.push(attempt);
      activeAtStart.push(active.size);
      active.add(attempt);
      const settle = () => {
        if (attempt.settled) return;
        attempt.settled = true;
        active.delete(attempt);
        reject(signal.reason);
      };
      signal.addEventListener('abort', settle, { once: true });
    }));
    const fallback = vi.fn().mockResolvedValue({ value: 'fallback', status: 'READY' });

    try {
      const pending = runBoundedRecovery({
        primary: source('primary', primary),
        fallback: source('fallback', fallback),
        signal: controller.signal,
        timeoutMs: 10,
      });
      await vi.advanceTimersByTimeAsync(35);

      await expect(pending).resolves.toMatchObject({
        status: 'READY', source: 'fallback', fallbackUsed: true, attemptCount: 3,
      });
      expect(primary).toHaveBeenCalledTimes(2);
      expect(fallback).toHaveBeenCalledOnce();
      expect(activeAtStart).toEqual([0, 0]);
      expect(attempts).toHaveLength(2);
      expect(attempts.every(({ signal, callerSignal, settled }) => (
        signal.aborted && settled && callerSignal === controller.signal
      ))).toBe(true);
      expect(attempts[0].signal).not.toBe(attempts[1].signal);
      expect(active.size).toBe(0);
    } finally {
      controller.abort(new DOMException('cancelled', 'AbortError'));
      vi.useRealTimers();
    }
  });

  it('propagates caller abort immediately without starting retry or fallback', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const primary = vi.fn(() => new Promise(() => {}));
    const fallback = vi.fn();
    let settled = false;

    try {
      const pending = runBoundedRecovery({
        primary: source('primary', primary),
        fallback: source('fallback', fallback),
        signal: controller.signal,
        timeoutMs: 1000,
      });
      pending.catch(() => { settled = true; });
      controller.abort(new DOMException('cancelled', 'AbortError'));
      for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();

      expect(settled).toBe(true);
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(primary).toHaveBeenCalledOnce();
      expect(fallback).not.toHaveBeenCalled();
    } finally {
      controller.abort(new DOMException('cancelled', 'AbortError'));
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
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
