// App 归档当前记录语义测试：锁定主力资金流与受控失败证据。
import { readFileSync } from 'node:fs';
import { cwd } from 'node:process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const appSource = readFileSync(resolve(cwd(), 'src/App.jsx'), 'utf8');

const profileStart = appSource.indexOf('const certificationProfiles = [');
const profileEnd = appSource.indexOf('].map(([profileId, label, critical])', profileStart);
const certificationProfileSource = appSource.slice(profileStart, profileEnd);

const currentRecordsStart = appSource.indexOf('const buildCurrentArchiveRecords');
const currentRecordsEnd = appSource.indexOf('const handleFetchArchive', currentRecordsStart);
const currentRecordsSource = appSource.slice(currentRecordsStart, currentRecordsEnd);

describe('App 当前归档语义', () => {
  it('uses the non-critical Shanghai main-fund-flow certification profile', () => {
    expect(certificationProfileSource).toContain("['mainFundFlow', '上证指数主力资金流（东方财富口径）', false]");
    expect(certificationProfileSource).not.toContain('northbound');
    expect(certificationProfileSource).not.toContain('北向资金');
  });

  it('uses the exact archive mapper kind for main-fund-flow fallback records', () => {
    expect(appSource).toContain("'archive-main-fund-flow'");
    expect(currentRecordsSource).toContain('ARCHIVE_CURRENT_RECORD_KINDS.forEach');
    expect(currentRecordsSource).not.toContain("'northbound'");
    expect(currentRecordsSource).not.toContain('archive-mainFundFlow');
  });

  it('keeps archive fallback failure evidence controlled and does not persist raw errors', () => {
    expect(appSource).toContain("const ARCHIVE_SNAPSHOT_FETCH_MISSING_REASON = 'ARCHIVE_SNAPSHOT_FETCH_FAILED'");
    expect(currentRecordsSource).toContain('missingReason: ARCHIVE_SNAPSHOT_FETCH_MISSING_REASON');
    expect(currentRecordsSource).not.toContain('error.message');
  });
});
