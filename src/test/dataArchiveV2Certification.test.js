// 数据归档 V2 数据源认证测试：锁定 5/10 日门槛和暂停规则
import { describe, expect, it } from 'vitest';
import { advanceCertification, createCertificationProfile } from '../services/dataArchiveV2/certification';

describe('data source certification', () => {
  it('certifies a normal profile after five non-consecutive valid days and one failure exercise', () => {
    let profile = createCertificationProfile({ profileId: 'macro', critical: false, versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'FAILURE_EXERCISE', dayKey: '2026-08-01' });
    ['03', '04', '06', '07', '10'].forEach(day => { profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: `2026-08-${day}`, versionKey: 'a1:p1:s1:web' }); });
    expect(profile.status).toBe('CERTIFIED');
    expect(profile.validObservedDays).toHaveLength(5);
  });

  it('requires ten valid days for critical profiles', () => {
    let profile = createCertificationProfile({ profileId: 'intraday', critical: true, versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'FAILURE_EXERCISE', dayKey: '2026-08-01' });
    for (let day = 1; day <= 9; day += 1) profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: `2026-08-${String(day).padStart(2, '0')}`, versionKey: 'a1:p1:s1:web' });
    expect(profile.status).toBe('OBSERVING');
    profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: '2026-08-10', versionKey: 'a1:p1:s1:web' });
    expect(profile.status).toBe('CERTIFIED');
  });

  it('resets evidence when any versioned runtime route changes', () => {
    let profile = createCertificationProfile({ profileId: 'breadth', critical: true, versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: '2026-08-03', versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: '2026-08-04', versionKey: 'a1:p2:s1:web' });
    expect(profile.versionKey).toBe('a1:p2:s1:web');
    expect(profile.validObservedDays).toEqual(['2026-08-04']);
  });

  it('suspends a certified profile after two consecutive anomalies', () => {
    const profile = { ...createCertificationProfile({ profileId: 'northbound', critical: true, versionKey: 'a1:p1:s1:web' }), status: 'CERTIFIED' };
    const once = advanceCertification(profile, { type: 'ANOMALY', dayKey: '2026-08-11' });
    const twice = advanceCertification(once, { type: 'ANOMALY', dayKey: '2026-08-12' });
    expect(once.status).toBe('CERTIFIED');
    expect(twice.status).toBe('SUSPENDED');
  });
});
