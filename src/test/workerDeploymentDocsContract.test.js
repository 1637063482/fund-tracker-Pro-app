// Cloudflare Worker 部署文档与当前运行时边界的合同测试
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const archiveDoc = readFileSync(
  resolve(process.cwd(), 'docs/worker-firestore-archive.md'),
  'utf8',
);
const ccdcDoc = readFileSync(
  resolve(process.cwd(), 'docs/ai/CCDC_CREDIT_SPREAD_IMPLEMENTATION.md'),
  'utf8',
);

describe('Worker deployment documentation contract', () => {
  it('separates current Worker bindings from the future Firestore REST archive design', () => {
    expect(archiveDoc).toContain('当前 `src/worker.js` 不使用 Firestore REST API');
    expect(archiveDoc).toContain('未来归档设计（尚未接入当前 Worker）');
    expect(archiveDoc).not.toMatch(/^FIREBASE_(PROJECT_ID|CLIENT_EMAIL|PRIVATE_KEY)=/m);
    expect(archiveDoc).not.toMatch(/^ARCHIVE_(USER_ID|APP_ID|CRON_UTC_HOUR)=/m);
  });

  it('documents the actual Worker secrets, KV binding, and cron behavior', () => {
    expect(archiveDoc).toContain('SYNC_SECRET');
    expect(archiveDoc).toContain('BOND_CREDIT_SPREAD_SECRET');
    expect(archiveDoc).toContain('FUND_DB');
    expect(archiveDoc).toContain('scheduled()');
    expect(archiveDoc).toContain('固定返回 `404`');
    expect(archiveDoc).toContain('name = "fund-tracker-worker"');
    expect(archiveDoc).toContain('不写入 Firestore');
    expect(archiveDoc).toContain('customProxyUrl');
    expect(archiveDoc).toContain('...?url={{url}}');
    expect(archiveDoc).toContain('QUANT_ROUTES');
  });

  it('keeps CCDC deployment instructions free of Firebase service-account credentials', () => {
    expect(ccdcDoc).toContain('当前 Worker 不写入 Firestore');
    expect(ccdcDoc).toContain('不要配置 Firebase service-account');
    expect(ccdcDoc).not.toMatch(/^FIREBASE_(PROJECT_ID|CLIENT_EMAIL|PRIVATE_KEY)=/m);
  });
});
