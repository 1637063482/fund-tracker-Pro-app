import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const rules = readFileSync('src/firestore.rules', 'utf8');

describe('market review Firestore access', () => {
  it('authorizes the active, legacy and migration-marker collections for their owner', () => {
    expect(rules).toContain('match /market_assessments/{docId}');
    expect(rules).toContain('match /legacy_scoring_snapshots/{docId}');
    expect(rules).toContain('match /market_quant_snapshots/{docId}');
    expect(rules).toContain('match /market_opportunities/{docId}');
    expect(rules).toContain('match /system/{docId}');
  });

  it('authorizes only the owner-scoped daily archive tree', () => {
    expect(rules).toContain('match /data_archive_days/{dayId}');
    expect(rules).toContain('match /records/{recordId}');
    expect(rules).toContain('match /chunks/{chunkId}');
    expect(rules).toContain('allow read, write: if isOwner(userId);');
  });

  it('authorizes only owner-scoped evidence telemetry collections', () => {
    expect(rules).toContain('match /ai_evidence_events/{eventId}');
    expect(rules).toContain('match /ai_evidence_daily/{dayKey}');
    expect(rules).toContain('allow read: if isOwner(userId)');
    expect(rules).toContain('allow create: if isOwner(userId)');
    expect(rules).toContain('allow delete: if isOwner(userId)');
    expect(rules).toContain('allow update: if isOwner(userId)');
  });

  it('limits telemetry writes to legal metadata fields and retention boundaries', () => {
    const eventBlock = rules.slice(
      rules.indexOf('match /ai_evidence_events/{eventId}'),
      rules.indexOf('match /ai_evidence_daily/{dayKey}'),
    );
    const dailyBlock = rules.slice(
      rules.indexOf('match /ai_evidence_daily/{dayKey}'),
      rules.indexOf('match /ai_analysis_reports/{reportId}'),
    );
    expect(eventBlock).toContain("request.resource.data.keys().hasOnly(['route', 'toolName', 'domain', 'finalStatus', 'reasonCode', 'source', 'durationMs', 'attemptCount', 'retried', 'fallbackUsed', 'recovered', 'cancelled', 'createdAt', 'expiresAt'])");
    expect(dailyBlock).toContain("request.resource.data.keys().hasOnly(['dayKey', 'eventCount', 'readyCount', 'mixedCount', 'degradedCount', 'missingCount', 'errorCount', 'disabledCount', 'cancelledCount', 'nonTradingSkipCount', 'optionalUnreferencedCount', 'providerFormatErrorCount', 'proxyErrorCount', 'coreEligibleCount', 'coreReadyMixedCount', 'coreMissingErrorCount', 'unexpectedFailureCount', 'recoveryEligibleCount', 'recoveredCount', 'retryCount', 'fallbackCount', 'durationMsP50', 'durationMsP95', 'coreReadyMixedRate', 'coreMissingErrorRate', 'recoverySuccessRate', 'cancellationRate', 'updatedAt', 'expiresAt'])");
    expect(eventBlock).toContain('request.resource.data.createdAt is timestamp');
    expect(eventBlock).toContain('request.resource.data.expiresAt is timestamp');
    expect(eventBlock).toContain('request.resource.data.createdAt <= request.resource.data.expiresAt');
    expect(eventBlock).toContain("request.resource.data.expiresAt <= request.resource.data.createdAt + duration.value(30, 'd')");
    expect(dailyBlock).toContain("request.resource.data.dayKey.matches('^[0-9]{4}-[0-9]{2}-[0-9]{2}$')");
    expect(dailyBlock).toContain('request.resource.data.dayKey == dayKey');
    expect(dailyBlock).toContain('request.resource.data.updatedAt is timestamp');
    expect(dailyBlock).toContain('request.resource.data.expiresAt is timestamp');
    expect(dailyBlock).toContain('request.resource.data.expiresAt >= request.resource.data.updatedAt');
    expect(dailyBlock).toContain("request.resource.data.expiresAt <= request.resource.data.updatedAt + duration.value(180, 'd')");
    expect(eventBlock).not.toContain('request.resource.data.expiresAt is string');
    expect(dailyBlock).not.toContain('request.resource.data.expiresAt is string');
    expect(eventBlock).toContain('request.resource.data.durationMs is number');
    expect(eventBlock).toContain('request.resource.data.attemptCount is number');
  });
});
