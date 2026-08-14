// 渲染 LLM 整改再审计的自包含 HTML 报告
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..', '..');
const inputPath = resolve(repoRoot, process.argv[2] || 'artifacts/llm-data-audit-post-remediation-2026-08-14/artifact.json');
const outputPath = resolve(repoRoot, process.argv[3] || `${dirname(inputPath)}/report.html`);

const artifact = JSON.parse(readFileSync(inputPath, 'utf8'));
const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');
const cell = value => `<td>${escapeHtml(value)}</td>`;
const table = (headers, rows) => `<table><thead><tr>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;

const datasets = artifact.snapshot?.datasets || {};
const inputs = Object.fromEntries((datasets.inputs || []).map(item => [item.item, item.value]));
const statusRows = (datasets.status_summary || []).map(item => `<tr>${cell(item.order)}${cell(item.category)}${cell(item.count)}${cell(item.currentState)}${cell(item.interpretation)}</tr>`);
const validationRows = (datasets.validations || []).map(item => `<tr>${cell(item.order)}${cell(item.gate)}${cell(item.result)}<td><code>${escapeHtml(item.command)}</code></td>${cell(item.evidence)}</tr>`);
const decisionRows = (datasets.pending_decisions || []).map(item => `<tr>${cell(item.order)}${cell(item.id)}${cell(item.subject)}${cell(item.currentRuntime)}${cell(item.evidenceNeeded)}</tr>`);
const batchRows = (datasets.batches || []).map(item => `<tr>${cell(item.order)}${cell(item.batch)}${cell(item.scope)}${cell(item.codeState)}${cell(item.acceptance)}</tr>`);
const findingRows = (datasets.findings || []).map(item => `<tr>${cell(item.id)}${cell(item.severity)}${cell(item.classification)}${cell(item.component)}${cell(item.remediationStatus)}${cell(item.residualRisk)}</tr>`);
const totalFindings = (datasets.findings || []).length;
const classificationCounts = Object.fromEntries((datasets.classification_counts || []).map(item => [item.category, item.count]));

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(artifact.manifest?.title || 'LLM 数据整改再审计')}</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    body { max-width: 1400px; margin: 0 auto; padding: 28px; line-height: 1.5; background: #fff; color: #172033; }
    @media (prefers-color-scheme: dark) { body { background: #101522; color: #e8edf7; } section, code { background: #182235; } th { background: #22304a; } td, th { border-color: #35435f; } }
    h1 { margin: 0 0 8px; font-size: 28px; } h2 { margin-top: 32px; font-size: 20px; }
    .meta, .notice { padding: 14px 16px; border: 1px solid #ccd5e4; border-radius: 10px; background: #f6f8fb; }
    .notice { border-left: 4px solid #d97706; } .meta code, code { padding: 2px 5px; border-radius: 4px; background: #edf1f7; }
    table { width: 100%; margin: 12px 0 24px; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 8px 10px; border: 1px solid #ccd5e4; text-align: left; vertical-align: top; }
    th { background: #eef3fa; font-weight: 650; } td:first-child, th:first-child { white-space: nowrap; }
    .scroll { overflow-x: auto; } footer { margin-top: 36px; color: #667085; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(artifact.manifest?.title || 'LLM 数据整改再审计')}</h1>
    <p>生成时间：${escapeHtml(artifact.snapshot?.generatedAt || artifact.manifest?.generatedAt)}；本报告由 <code>artifact.json</code> 渲染生成。</p>
    <div class="meta">
      <div>audited HEAD：<code>${escapeHtml(inputs['audited HEAD'])}</code></div>
      <div>origin/main：<code>${escapeHtml(inputs['origin/main'])}</code></div>
      <div>dirty paths：<code>${escapeHtml(inputs['dirty paths before generation'])}</code></div>
      <div>审计发现：<strong>${escapeHtml(totalFindings)}</strong> 项；分类口径为 ${escapeHtml(classificationCounts.CONFIRMED_CODE_DEFECTS ?? 'MISSING')} confirmed、${escapeHtml(classificationCounts.PENDING_DECISION_OR_EXTERNAL_EVIDENCE ?? 'MISSING')} pending、${escapeHtml(classificationCounts.ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE ?? 'MISSING')} architecture boundary。</div>
    </div>
  </header>

  <div class="notice">
    代码层自动化门禁已完成，但本报告不是生产启用证明。真实 Gemini、DeepSeek、OpenAI、SiliconFlow 调用、浏览器交互、测试 Firestore、CCDC Worker 部署和数据许可确认仍待外部验收；<code>VITE_ENABLE_AI_ANALYSIS_REGENERATION</code> 必须保持关闭。
  </div>

  <h2>分类与当前状态</h2>
  <div class="scroll">${table(['#', '分类', '数量', '当前状态', '解释'], statusRows)}</div>

  <h2>自动化验证门禁</h2>
  <div class="scroll">${table(['#', '门禁', '结果', '命令', '证据'], validationRows)}</div>

  <h2>Batch 实施状态</h2>
  <div class="scroll">${table(['#', '批次', '范围', '代码状态', '验收状态'], batchRows)}</div>

  <h2>${escapeHtml(totalFindings)} 项整改追踪</h2>
  <div class="scroll">${table(['ID', '严重度', '分类', '组件', '整改状态', '剩余风险'], findingRows)}</div>

  <h2>仍待决策或外部证据</h2>
  <div class="scroll">${table(['#', '决策', '主题', '当前运行时', '解除所需证据'], decisionRows)}</div>

  <footer>报告生成器：scripts/audit/render-llm-post-remediation.mjs；输入：${escapeHtml(inputPath.replace(`${repoRoot}\\`, ''))}。未经浏览器视觉/交互验收的 HTML 不标记为视觉已验证。</footer>
</body>
</html>
`;

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, html, 'utf8');
console.log(JSON.stringify({ input: inputPath, output: outputPath }, null, 2));
