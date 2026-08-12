// 部署级功能开关：高风险 AI 能力默认关闭
export const ENABLE_AI_ANALYSIS_REGENERATION = import.meta.env.VITE_ENABLE_AI_ANALYSIS_REGENERATION === 'true';

export const assertAiAnalysisEnabled = () => {
  if (ENABLE_AI_ANALYSIS_REGENERATION) return;
  const error = new Error('分析链路维护中');
  error.code = 'AI_ANALYSIS_DISABLED';
  throw error;
};
