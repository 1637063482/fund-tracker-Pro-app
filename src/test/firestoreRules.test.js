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
});
