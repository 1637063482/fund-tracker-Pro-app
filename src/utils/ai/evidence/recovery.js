// 有界证据恢复：合同等价校验、固定重试/备用上限与可取消执行器

const PRIMARY_RETRY_LIMIT = 1;
const FALLBACK_LIMIT = 1;
const DEFAULT_TIMEOUT_MS = 10000;
const SUCCESS_STATUSES = new Set(['READY', 'DEGRADED', 'STALE']);

const listValue = value => {
  if (Array.isArray(value)) return value;
  if (value == null || value === '') return [];
  return [value];
};

const normalizeList = value => [...new Set(listValue(value)
  .flatMap(item => typeof item === 'string' ? item.split(',') : [item])
  .map(item => String(item ?? '').trim())
  .filter(Boolean))].sort();

const normalizeFields = contract => {
  const value = contract?.fields ?? contract?.fieldSemantics ?? contract?.fieldNames;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value)
      .map(([key, semantics]) => `${key}:${String(semantics)}`)
      .sort();
  }
  return normalizeList(value);
};

const normalizeContract = contract => ({
  entity: String(contract?.entity ?? contract?.entityId ?? contract?.instrument ?? '').trim(),
  fields: normalizeFields(contract),
  unit: String(contract?.unit ?? contract?.units ?? '').trim(),
  observedAt: String(
    contract?.observedAt
      ?? contract?.observedTime
      ?? contract?.observationTime
      ?? contract?.observedTimeSemantics
      ?? '',
  ).trim(),
  usage: normalizeList(
    contract?.usage
      ?? contract?.allowedUses
      ?? contract?.usagePermissions
      ?? contract?.permittedUses,
  ),
});

export const normalizeEvidenceContract = normalizeContract;

export const validateEquivalentContract = (primaryContract, fallbackContract) => {
  const primary = normalizeContract(primaryContract);
  const fallback = normalizeContract(fallbackContract);
  const errors = [];

  if (!primary.entity || !fallback.entity) errors.push('ENTITY_REQUIRED');
  else if (primary.entity !== fallback.entity) errors.push('ENTITY_MISMATCH');

  if (primary.fields.length === 0 || fallback.fields.length === 0) errors.push('FIELDS_REQUIRED');
  else if (JSON.stringify(primary.fields) !== JSON.stringify(fallback.fields)) errors.push('FIELDS_MISMATCH');

  if (!primary.unit || !fallback.unit) errors.push('UNIT_REQUIRED');
  else if (primary.unit !== fallback.unit) errors.push('UNIT_MISMATCH');

  if (!primary.observedAt || !fallback.observedAt) errors.push('OBSERVED_TIME_REQUIRED');
  else if (primary.observedAt !== fallback.observedAt) errors.push('OBSERVED_TIME_MISMATCH');

  if (primary.usage.length === 0 || fallback.usage.length === 0) errors.push('USAGE_PERMISSION_REQUIRED');
  else if (JSON.stringify(primary.usage) !== JSON.stringify(fallback.usage)) errors.push('USAGE_PERMISSION_MISMATCH');

  return {
    valid: errors.length === 0,
    errors: [...new Set(errors)],
    primary,
    fallback,
  };
};

class RecoveryContractError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'RecoveryContractError';
    this.code = code;
  }
}

export { RecoveryContractError };

const createAbortError = reason => {
  if (reason?.name === 'AbortError') return reason;
  if (reason?.name === 'TimeoutError' || reason?.code === 'RECOVERY_ATTEMPT_TIMEOUT') return reason;
  const error = new Error('Evidence recovery cancelled');
  error.name = 'AbortError';
  if (reason !== undefined) error.cause = reason;
  return error;
};

const throwIfAborted = signal => {
  if (signal?.aborted) throw createAbortError(signal.reason);
};

const createTimeoutError = () => {
  const error = new Error('Evidence recovery attempt timed out');
  error.name = 'TimeoutError';
  error.code = 'RECOVERY_ATTEMPT_TIMEOUT';
  return error;
};

const createAttemptSignal = (callerSignal, timeoutMs) => {
  const controller = new AbortController();
  let timer = null;
  const abortFromCaller = () => controller.abort(callerSignal.reason);

  if (callerSignal) {
    if (callerSignal.aborted) abortFromCaller();
    else callerSignal.addEventListener('abort', abortFromCaller, { once: true });
  }
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => controller.abort(createTimeoutError()), timeoutMs);
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      callerSignal?.removeEventListener('abort', abortFromCaller);
    },
  };
};

const sourceName = source => String(source?.name ?? source?.source ?? source?.id ?? 'UNKNOWN_SOURCE');

const sourceRunner = source => {
  if (typeof source === 'function') return source;
  return source?.run || source?.execute || source?.request || source?.fetch;
};

const createAbortPromise = signal => {
  let cleanup = () => {};
  const promise = new Promise((_, reject) => {
    const rejectOnAbort = () => reject(signal.reason || createAbortError());
    if (signal.aborted) {
      rejectOnAbort();
      return;
    }
    signal.addEventListener('abort', rejectOnAbort, { once: true });
    cleanup = () => signal.removeEventListener('abort', rejectOnAbort);
  });
  return { promise, cleanup };
};

const awaitAttemptOperation = async (operation, { signal, callerSignal }) => {
  const operationPromise = Promise.resolve(operation);
  // The operation may reject after caller cancellation wins the race. Keep a
  // rejection handler attached so an abort-aware source cannot become unhandled.
  operationPromise.catch(() => {});
  const abort = createAbortPromise(signal);
  try {
    return await Promise.race([operationPromise, abort.promise]);
  } catch (error) {
    if (!signal.aborted) throw error;
    if (callerSignal?.aborted) throw createAbortError(callerSignal.reason || error);
    // A timeout may only advance recovery after the source has observed the
    // derived abort signal and settled; otherwise retry/fallback would overlap.
    await operationPromise.catch(() => {});
    throw createAbortError(signal.reason || error);
  } finally {
    abort.cleanup();
  }
};

const safeReason = error => String(error?.code || error?.name || 'SOURCE_FETCH_ERROR');

const normalizeAttemptStatus = value => {
  if (typeof value?.status === 'string' && value.status.trim()) return value.status;
  return 'READY';
};

const runOneAttempt = async ({ source, phase, attempt, callerSignal, timeoutMs, parse, now }) => {
  throwIfAborted(callerSignal);
  const run = sourceRunner(source);
  if (typeof run !== 'function') {
    throw new RecoveryContractError('RECOVERY_SOURCE_RUN_REQUIRED');
  }

  const attemptSignal = createAttemptSignal(callerSignal, timeoutMs);
  const startedAt = now();
  const context = {
    signal: attemptSignal.signal,
    attemptSignal: attemptSignal.signal,
    callerSignal: callerSignal || null,
    source: sourceName(source),
    phase,
    attempt,
  };
  try {
    const operation = Promise.resolve().then(() => run(context));
    const raw = await awaitAttemptOperation(operation, {
      signal: attemptSignal.signal,
      callerSignal,
    });
    throwIfAborted(callerSignal);
    throwIfAborted(attemptSignal.signal);
    const parseOperation = Promise.resolve().then(() => parse(raw, context));
    const parsed = await awaitAttemptOperation(parseOperation, {
      signal: attemptSignal.signal,
      callerSignal,
    });
    throwIfAborted(callerSignal);
    throwIfAborted(attemptSignal.signal);
    const status = normalizeAttemptStatus(parsed);
    if (!SUCCESS_STATUSES.has(status)) {
      const error = new Error('Source returned a non-usable evidence status');
      error.code = parsed?.reasonCode || `SOURCE_${status}`;
      throw error;
    }
    return {
      value: parsed,
      status,
      attempt: {
        source: sourceName(source), phase, attempt,
        status, reasonCode: null,
        durationMs: Math.max(0, now() - startedAt),
      },
    };
  } finally {
    attemptSignal.cleanup();
  }
};

const runAttemptWithProvenance = async options => {
  const startedAt = options.now();
  try {
    return await runOneAttempt(options);
  } catch (error) {
    if (options.callerSignal?.aborted || error?.name === 'AbortError') throw createAbortError(options.callerSignal?.reason || error);
    const timedOut = error?.name === 'TimeoutError' || error?.code === 'RECOVERY_ATTEMPT_TIMEOUT';
    return {
      ok: false,
      error,
      attempt: {
        source: sourceName(options.source), phase: options.phase, attempt: options.attempt,
        status: timedOut ? 'TIMEOUT' : 'ERROR',
        reasonCode: timedOut ? 'RECOVERY_ATTEMPT_TIMEOUT' : safeReason(error),
        durationMs: Math.max(0, options.now() - startedAt),
      },
    };
  }
};

const failureResult = ({ attempts, source, reasonCode = 'RECOVERY_EXHAUSTED' }) => ({
  value: null,
  status: 'ERROR',
  reasonCode,
  source: sourceName(source),
  recovered: false,
  retried: attempts.some(attempt => attempt.phase === 'primary-retry'),
  fallbackUsed: false,
  cancelled: false,
  attemptCount: attempts.length,
  attempts,
  provenance: {
    source: sourceName(source), recovered: false,
    attempts,
  },
});

export const runBoundedRecovery = async ({
  primary,
  fallback = null,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  parse = async value => value,
  now = () => Date.now(),
} = {}) => {
  if (!primary) throw new RecoveryContractError('RECOVERY_PRIMARY_REQUIRED');
  const fallbacks = Array.isArray(fallback) ? fallback : (fallback ? [fallback] : []);
  if (fallbacks.length > FALLBACK_LIMIT) throw new RecoveryContractError('RECOVERY_FALLBACK_LIMIT');
  if (fallbacks.length > 0) {
    const contractCheck = validateEquivalentContract(primary.contract, fallbacks[0].contract);
    if (!contractCheck.valid) {
      throw new RecoveryContractError('RECOVERY_CONTRACT_MISMATCH', contractCheck.errors.join(','));
    }
  }

  throwIfAborted(signal);
  const attempts = [];
  let lastSource = primary;
  let lastReason = 'RECOVERY_EXHAUSTED';

  for (let attempt = 0; attempt <= PRIMARY_RETRY_LIMIT; attempt += 1) {
    const result = await runAttemptWithProvenance({
      source: primary,
      phase: attempt === 0 ? 'primary' : 'primary-retry',
      attempt: attempt + 1,
      callerSignal: signal,
      timeoutMs,
      parse: primary.parse || parse,
      now,
    });
    attempts.push(result.attempt);
    if (result.ok !== false) {
      return {
        ...result.value,
        value: result.value,
        status: result.status,
        reasonCode: null,
        source: sourceName(primary),
        recovered: false,
        retried: attempt > 0,
        fallbackUsed: false,
        cancelled: false,
        attemptCount: attempts.length,
        attempts,
        provenance: { source: sourceName(primary), recovered: false, attempts },
      };
    }
    lastReason = result.attempt.reasonCode;
  }

  if (fallbacks.length === 0) {
    return failureResult({ attempts, source: lastSource, reasonCode: lastReason });
  }

  const fallbackSource = fallbacks[0];
  lastSource = fallbackSource;
  const result = await runAttemptWithProvenance({
    source: fallbackSource,
    phase: 'fallback',
    attempt: attempts.length + 1,
    callerSignal: signal,
    timeoutMs,
    parse: fallbackSource.parse || parse,
    now,
  });
  attempts.push(result.attempt);
  if (result.ok !== false) {
    const recovered = {
      ...result.value,
      value: result.value,
      status: result.status,
      reasonCode: 'RECOVERED_FROM_PRIMARY_FAILURE',
      source: sourceName(fallbackSource),
      recovered: true,
      retried: true,
      fallbackUsed: true,
      cancelled: false,
      attemptCount: attempts.length,
      attempts,
      provenance: { source: sourceName(fallbackSource), recovered: true, attempts },
    };
    return recovered;
  }
  return {
    ...failureResult({ attempts, source: lastSource, reasonCode: result.attempt.reasonCode || lastReason }),
    fallbackUsed: true,
    provenance: { source: sourceName(lastSource), recovered: false, attempts },
  };
};

export const executeEvidenceRecovery = runBoundedRecovery;
export const recoverEvidence = runBoundedRecovery;

export const createRecoveryPolicy = ({ primary, fallback = null, timeoutMs = DEFAULT_TIMEOUT_MS, parse } = {}) => {
  const fallbacks = Array.isArray(fallback) ? fallback : (fallback ? [fallback] : []);
  if (fallbacks.length > FALLBACK_LIMIT) throw new RecoveryContractError('RECOVERY_FALLBACK_LIMIT');
  if (fallbacks.length > 0 && !validateEquivalentContract(primary?.contract, fallbacks[0].contract).valid) {
    throw new RecoveryContractError('RECOVERY_CONTRACT_MISMATCH');
  }
  return Object.freeze({
    primary,
    fallback: fallbacks[0] || null,
    timeoutMs,
    parse,
    primaryRetryLimit: PRIMARY_RETRY_LIMIT,
    fallbackLimit: FALLBACK_LIMIT,
  });
};

export const RECOVERY_LIMITS = Object.freeze({
  primaryRetries: PRIMARY_RETRY_LIMIT,
  fallbacks: FALLBACK_LIMIT,
});
