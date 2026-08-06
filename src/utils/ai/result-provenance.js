// AI 结果来源标签：统一标记程序预计算、LLM 计算和人工复核结果。

export const RESULT_PROVENANCE = Object.freeze({
  PROGRAM_PRECOMPUTED: '程序预计算',
  LLM_CALCULATION: 'LLM计算',
  HUMAN_REVIEW: '人工复核',
});

export const formatResultProvenance = (provenance) => `【${provenance}】`;

export const labelResult = (provenance, output) => (
  `${formatResultProvenance(provenance)}\n${output}`
);
