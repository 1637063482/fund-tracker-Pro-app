// 数据归档 V2 数据源认证：依据版本化运行路径和有效观察日推进认证状态
const uniqueSorted = values => [...new Set(values)].sort();

export const createCertificationProfile = ({ profileId, critical = false, versionKey } = {}) => ({
  profileId,
  critical: Boolean(critical),
  versionKey: String(versionKey || ''),
  status: 'CANDIDATE',
  validObservedDays: [],
  failureExerciseDays: [],
  consecutiveAnomalies: 0,
  lastValidatedAt: null,
});

const resetForVersion = (profile, versionKey) => ({
  ...createCertificationProfile({ profileId: profile.profileId, critical: profile.critical, versionKey }),
});

export const advanceCertification = (currentProfile, event = {}) => {
  let profile = { ...currentProfile };
  if (event.versionKey && event.versionKey !== profile.versionKey) profile = resetForVersion(profile, event.versionKey);
  const threshold = profile.critical ? 10 : 5;

  if (event.type === 'FAILURE_EXERCISE') {
    profile.failureExerciseDays = uniqueSorted([...(profile.failureExerciseDays || []), event.dayKey].filter(Boolean));
  } else if (event.type === 'VALID_DAY') {
    profile.validObservedDays = uniqueSorted([...(profile.validObservedDays || []), event.dayKey].filter(Boolean));
    profile.consecutiveAnomalies = 0;
  } else if (event.type === 'ANOMALY') {
    profile.consecutiveAnomalies = Number(profile.consecutiveAnomalies || 0) + 1;
    if (profile.status === 'CERTIFIED' && profile.consecutiveAnomalies >= 2) profile.status = 'SUSPENDED';
  }

  if (profile.status !== 'SUSPENDED' && event.type !== 'ANOMALY') {
    const hasEvidence = profile.validObservedDays.length > 0 || profile.failureExerciseDays.length > 0;
    profile.status = profile.validObservedDays.length >= threshold && profile.failureExerciseDays.length > 0
      ? 'CERTIFIED'
      : hasEvidence ? 'OBSERVING' : 'CANDIDATE';
  }
  profile.lastValidatedAt = event.dayKey || profile.lastValidatedAt;
  return profile;
};

export const validateManualCrossAppEvidence = (evidence = {}) => {
  const required = ['verifiedAt', 'verifiedBy', 'comparedSources', 'verificationMethod', 'observedDays', 'tolerance'];
  const missing = required.filter(key => evidence[key] === undefined || evidence[key] === null || evidence[key] === '');
  return {
    valid: missing.length === 0 && Array.isArray(evidence.comparedSources) && evidence.comparedSources.length > 0,
    missing,
    evidenceLevel: 'MANUAL_CROSS_APP',
  };
};
