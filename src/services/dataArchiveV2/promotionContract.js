// 数据归档 V2 推广合同：生成供 LLM 注入系统独立实现的只读技术规格
export const buildPromotionContract = (profile = {}, options = {}) => ({
  contractType: 'LLM_ACQUISITION_PROMOTION_CANDIDATE',
  implementationStatus: 'NOT_IMPLEMENTED',
  generatedAt: options.generatedAt || new Date().toISOString(),
  profileId: profile.profileId,
  adapterVersion: profile.adapterVersion,
  profileVersion: profile.profileVersion,
  schemaVersion: profile.schemaVersion,
  runtimeRoute: profile.runtimeRoute,
  requestParameters: structuredClone(profile.requestParameters || {}),
  outputSchema: structuredClone(profile.outputSchema || {}),
  qualityGates: structuredClone(profile.qualityGates || []),
  failureSemantics: structuredClone(profile.failureSemantics || []),
  archiveSampling: profile.archiveSampling || null,
  suggestedLlmSampling: options.suggestedLlmSampling || profile.suggestedLlmSampling || null,
  differencesFromArchive: options.differencesFromArchive || [],
});
