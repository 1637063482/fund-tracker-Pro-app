// 生成 LLM 数据审计整改后的规范化报告数据。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertAuditFindingContract,
  summarizeAuditFindings,
} from './audit-classification-summary.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..', '..');
const generatedAt = new Date().toISOString();
const reportDateParts = Object.fromEntries(
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]),
);
const reportDate = process.env.LLM_AUDIT_REPORT_DATE || `${reportDateParts.year}-${reportDateParts.month}-${reportDateParts.day}`;
const outputDir = resolve(repoRoot, 'artifacts', `llm-data-audit-post-remediation-${reportDate}`);

const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
const readJson = (path) => JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
const sha256 = (path) => createHash('sha256').update(readFileSync(resolve(repoRoot, path))).digest('hex').toUpperCase();

const auditedHead = git('rev-parse', 'HEAD');
const businessCodeBaseline = 'd321069f120c320bdef7c41acc45d5513b2b74e7';
const originMain = git('rev-parse', 'origin/main');
const generatedReportPath = `artifacts/llm-data-audit-post-remediation-${reportDate}/report.html`;
const generatedArtifactPath = `artifacts/llm-data-audit-post-remediation-${reportDate}/artifact.json`;
const generatedOutputPrefix = `artifacts/llm-data-audit-post-remediation-${reportDate}/`;
const dirtyPathsBeforeGeneration = git('status', '--porcelain')
  .split(/\r?\n/)
  .filter(Boolean)
  .filter(line => !line.includes(generatedOutputPrefix)
    && !line.includes(generatedReportPath)
    && !line.includes(generatedArtifactPath));
const baselineSha = 'd321069f120c320bdef7c41acc45d5513b2b74e7';
const currentFixRef = process.env.LLM_AUDIT_FIX_REF || git('log', '-1', '--format=%h', '--', 'src/worker.js');

const historicalInputs = [
  'artifacts/llm-data-audit-2026-08-09/artifact.json',
  'artifacts/llm-data-audit-2026-08-09/report.html',
  'artifacts/llm-data-audit-refresh-2026-08-12/artifact.json',
  'artifacts/llm-data-audit-refresh-2026-08-12/report.html',
  'artifacts/llm-data-audit-revision-2026-08-12/artifact.json',
  'artifacts/llm-data-audit-revision-2026-08-12/report.html',
];

const revision = readJson('artifacts/llm-data-audit-revision-2026-08-12/artifact.json');
const resolutionById = {
  1: ['STRUCTURED_SOURCE_IMPLEMENTED_RUNTIME_AND_LICENSE_REVIEW_PENDING', '52de7f9, 40ef4dd, 6ba7ed6, 95c76f7, bb0251e', 'bondCreditSpread; bondCreditSpreadWorker; bondMarketTool', 'CCDC Worker 部署、真实运行验收与公开页面衍生使用许可仍待确认; 95c76f7/bb0251e close the code path only; real CCDC Worker deploy/runtime, public-page license, provider, browser, and Firestore gates remain PENDING'],
  2: ['CLOSED_CODE', 'afb2b26, 703acba, c9fbe34, fadab02', 'fundMetricSafety; aiSeriesMetrics', '共同日期收益率且样本不少于 20；异常净值/日期/重复日期 fail-closed'],
  3: ['CLOSED_CODE', '91000fb, 307fa57, c9fbe34, 40ef4dd, fadab02', 'fundRiskMetrics; aiSeriesMetrics; highRiskEvidenceMigration', '非股票基金的权威基准元数据仍需建设；异常源字段不得进入风险派生'],
  4: ['CLOSED_CODE_AND_SAFE_DISABLED', '5d621f9, 62d9b13, 078bc23, 8843003', 'technicalIndicators; marketTechnicalSafety', '重复日期去重并降级；日线 OHLCV 无法恢复真实 POC/VA，继续禁用'],
  5: ['CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING', '40af219, 6be7791, 7f904fc', 'analysisPrompt; analysisDegradedChain; analysisModalIntegration', '功能开关保持 OFF；待四 Provider 与浏览器验收'],
  6: ['CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING', 'ef436a3, 3445b6e', 'toolCapabilityPolicy', '联网开关组合待真实 Provider 验收'],
  7: ['CLOSED_CODE', 'd52520e, 3445b6e', 'toolBudget; chatPipelineTermination', '真实流式终止行为待 Provider 抽样'],
  8: ['CLOSED_CODE', 'c9fbe34, 81da58e, 3445b6e', 'contextRoutingSemantics', '大组合缓存性能需持续观察'],
  9: ['CLOSED_CODE', '81da58e, 341d54e, 3445b6e, 8d0bfa5, e06fd0f, d182009, 8cf3778, 6d3d980, b4d0ca0, 12f0d6a, bb0251e, 201ca9a', 'aiContextFreshness; contextRoutingSemantics; fundMetricSafety; navFetcherTransport', '确认净值来源统一保留 sourceDate/observedAt/effectiveAvailableAt/staleAfter，严格拒绝部分数值；陈旧阈值以来源观测时间为锚点而非抓取时间，effectiveAvailableAt 进入 freshness wrapper 与 Prompt；Sina/天天历史/蛋卷代理失败自动轮换并保留日期，默认天天 JSONP 失败会回退已确认历史源；bb0251e 收紧 staleAfter 边界，201ca9a 将 NAV 证据时点显式回灌工具输出；真实四源日期语义与默认源仍需运行抽样验收，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC license 仍为外部 PENDING'],
  10: ['OWNER_DECISION_PENDING', '—', '静态证据', '等待 DEC-01，公式、UI、Prompt 必须同义'],
  11: ['CLOSED_CODE', 'dc014c6, c9fbe34, 40ef4dd, 6b0be20, 0657d69, 6ba7ed6, 95c76f7, bb0251e, 201ca9a', 'marketSnapshotStatus; marketDataDetail; marketSnapshotEvidence; marketToolProxyFreshness', '真实源失败组合需运行抽样；污染数字字段按资产/子域降级；代理首源失败会轮换；201ca9a 修复缺失/降级行情子证据导致的 READY 雷达聚合绕过；95c76f7/bb0251e/201ca9a code closure does not replace real source/provider/browser/Firestore/Worker deploy/license acceptance'],
  12: ['CLOSED_CODE', 'dc014c6, c9fbe34, 3445b6e, 6b0be20, 0657d69, 6ba7ed6, 95c76f7, bb0251e, 201ca9a', 'marketData; marketSnapshotStatus; marketSnapshotEvidence; evidenceProvenance; marketToolProxyFreshness', '未知观察时间或污染数字字段不得 READY；核心报价与宽度旁路统一代理轮换；201ca9a 继续强制 freshness 三时间合同并阻止不完整父级放宽 READY 子级；95c76f7/bb0251e/201ca9a code closure does not replace real source/provider/browser/Firestore/Worker deploy/license acceptance'],
  13: ['EXTERNAL_HISTORY_IMPLEMENTED_ARCHIVE_CONTRACT_PENDING', '707d24f, 40ef4dd, dbed20d, bb0251e', 'fundMetricSafety; pendingEvidenceDecisions; turnoverHistory', '实时 VR 使用东方财富两指数同日历史成交额；bb0251e 收紧共享 freshness 边界；旧快照/Archive V2 仍待 DEC-03 决策，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC license 仍为外部 PENDING'],
  14: ['EXTERNAL_EVIDENCE_PENDING', '40ef4dd, b6de288, a161f9f, 9c77d6f, ba08366', 'pendingEvidenceDecisions; NORTHBOUND_FIELD_CONTRACT; northboundDailyTurnover', '40ef4dd 保持 f136-f140 fail-closed；b6de288 记录 HKEX/SSE/SZSE 官方字段与许可边界；a161f9f 接入独立 NORTHBOUND_DAILY_TURNOVER 官方 SH/SZ 收市活动度背景，9c77d6f 对齐 SSE 官方 POST/GET endpoint、JSONP 与大写字段，ba08366 记录当前直连 live 验证环境；该证据缺少可证明的来源观察时刻，状态最多 DEGRADED，不能映射净流入、方向或交易许可；f136-f140 仍为 MISSING_UNVERIFIED_FIELD_SEMANTICS，Worker/代理可达性与衍生使用许可仍为外部 PENDING'],
  15: ['SAFE_DEGRADED_DATA_PRODUCT_PENDING', '40ef4dd, 4574e95, 0657d69, 6ba7ed6, 95c76f7, bb0251e, 201ca9a, 053f9e8, 48d8465, bac6205', 'evidenceProvenance; marketSnapshotEvidence; marketToolProxyFreshness; vixOvernightEvidence', '真实 observedAt 和 VIX 需独立数据产品；053f9e8 接入 Cboe VIX_DAILY_CLOSE 官方日收盘背景，保持 observedAt=null、DEGRADED、licenseReview=PENDING，不得称实时 VIX 或触发交易许可；48d8465 拒绝负值、非有限值和异常 OHLC 行；bac6205 补齐 cross-asset effectiveAvailableAt，risk metrics 过期时同步输出和 evidence 状态；跨资产字段污染与代理首源失败均 fail-closed/轮换；201ca9a 将缺任一 freshness 时间的 READY NUMERIC/MARKET 数据降为 DEGRADED；95c76f7/bb0251e/201ca9a/053f9e8/48d8465/bac6205 code closure does not replace real source/provider/browser/Firestore/Worker deploy/license acceptance'],
  16: ['CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING', '40ef4dd', 'newsEvidence; highRiskEvidenceMigration', '真实搜索来源与逐条发布时间待抽样'],
  17: ['CLOSED_CODE', '40ef4dd, 95c76f7, bb0251e, bac6205', 'highRiskEvidenceMigration; evidenceProvenance; microstructureContract', 'bac6205 将 Worker 输出标为程序预计算并明确人工复核必需；上游预计算质量仍受采集约束；95c76f7/bb0251e/bac6205 code closure does not replace real source/provider/browser/Firestore/Worker deploy/license acceptance'],
  18: ['CLOSED_CODE', 'dc014c6, c9fbe34, 40ef4dd', 'marketSnapshotStatus; marketSnapshotEvidence', '真实发布时间不能由抓取时间代替'],
  19: ['CLOSED_CODE', '81da58e, 341d54e', 'contextRoutingSemantics; systemPrompt', '浏览器意图路由仍需交互验收'],
  20: ['CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING', '341d54e, 3445b6e', 'ocrContextInjection; ocrConfirmationCancellation', 'OCR 确认、取消、会话隔离待浏览器验收'],
  21: ['CODE_FIXED_PROVIDER_ACCEPTANCE_PENDING', 'b9df44f, 3445b6e, 40ef4dd', 'geminiToolResultIdentity; toolResultChannel', '真实 Gemini 同名并行工具调用待验收'],
  22: ['CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING', 'be600e9, f0d92e2, 7f904fc', 'analysisDispatch; analysisCancellation; analysisModalIntegration', '开关继续 OFF，待四 Provider/浏览器原子验收'],
  23: ['ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE', '—', 'pendingEvidenceDecisions; 静态架构复核', '等待所有者接受边界或批准按需只读接入'],
  24: ['CLOSED_CODE', '23a3928, 95c76f7, 2fbccfb, bb0251e, 201ca9a, 053f9e8, 48d8465, bac6205', 'quantitativeSnapshot; marketSnapshotEvidence; marketToolProxyFreshness; fundRiskMetrics; vixOvernightEvidence', '已将隐式 staleAfter 锚定来源 observedAt/asOf；缺少观察时间或已过期的数据不再保持 READY，201ca9a 进一步覆盖所有 READY NUMERIC/MARKET freshness 三时间缺失及父子状态传播；bac6205 补齐 cross-asset/risk NUMERIC evidence 的 effectiveAvailableAt、staleAfter，并在观察日边界同步降为 STALE；053f9e8/48d8465 的 VIX_DAILY_CLOSE 保持 observedAt=null、DEGRADED，不能绕过 freshness 合同；仍需真实源抽样验收；95c76f7/2fbccfb/bb0251e/201ca9a/053f9e8/48d8465/bac6205 close code freshness only; real source/provider/browser/Firestore/Worker deploy/license gates remain PENDING'],
  25: ['CLOSED_CODE', 'b5492db, 95c76f7, 2fbccfb, bb0251e, 201ca9a, 053f9e8, 48d8465', 'quantitativeSnapshot; analysisPrompt; vixOvernightEvidence', 'marketText 只能通过结构化快照包装注入；201ca9a 要求雷达 READY 必须同时具备显式预取与证据状态标记；053f9e8/48d8465 仅将 Cboe VIX_DAILY_CLOSE 作为带来源的 DEGRADED 日收盘背景，不得冒充实时 VIX 或支持确定性交易许可；仍需真实 Provider 验证最终 payload 不重复、不绕过状态合同；95c76f7/2fbccfb/bb0251e/201ca9a/053f9e8/48d8465 close the injection boundary only; real provider/browser/Firestore/Worker deploy/license payload acceptance remains PENDING'],
  26: ['CLOSED_CODE', 'b77540f', 'marketSnapshotStatus', '宏观指标逐项携带 observedAt/fetchedAt/effectiveAvailableAt/staleAfter/qualityFlags；来源发布时间未知时保持 DEGRADED'],
  27: ['CLOSED_CODE', 'd822834', 'marketSnapshotStatus; marketToolProxyFreshness', 'get_macro_data 对 CPI/PMI 失败字段逐项保留 MISSING 证据，成功字段也不再只以字符串摘要存在；真实源发布时间仍需外部验收'],
};

resolutionById[1][1] = `${resolutionById[1][1]}, ${currentFixRef}`;
resolutionById[1][3] = `${resolutionById[1][3]}; ${currentFixRef} closes Worker secret-missing bypass and separates scheduled from published time; deployment and license remain PENDING`;
resolutionById[17][1] = `${resolutionById[17][1]}, ${currentFixRef}`;
resolutionById[17][2] = `${resolutionById[17][2]}; workerRouteTopology`;
resolutionById[17][3] = `${resolutionById[17][3]}; ${currentFixRef} keeps /api/market-microstructure fail-closed when secret configuration is missing; deployment and license remain PENDING`;

// Keep the latest historical-K-line source hardening attached to the existing
// market-snapshot findings without changing the audit finding count.
for (const id of [11, 12]) {
  const resolution = resolutionById[id];
  resolution[1] = `${resolution[1]}, eec6693`;
  resolution[3] = `${resolution[3]}; eec6693 rejects non-numeric or negative K-line volume`;
}

const codeEvidenceById = {
  1: 'utils/ai/tools/handlers.js:944-948; src/worker.js:129-171',
  15: 'utils/ai/tools/handlers.js:1395-1422; utils/ai/orchestrator.js:27-184,233-266',
  17: 'utils/ai/tools/handlers.js:2202-2227; src/worker.js:129-201',
  4: 'tools/handlers.js:360-433,502,701-857',
  24: 'utils/ai/market-snapshot.js:596-640,769-790; utils/ai/tools/handlers.js:1395-1422,2052-2103',
  25: 'utils/ai/market-snapshot.js:601-632; utils/ai/orchestrator.js:176-180; utils/ai/core.js:119-124',
  26: 'utils/ai/market-snapshot.js:407-438',
  27: 'utils/ai/tools/handlers.js:1591-1680',
};

const postBaselineFindings = [
  {
    rank: 24,
    severity: 'P1',
    classification: 'CONFIRMED',
    component: '行情快照陈旧阈值',
    finding: '量化快照隐式 staleAfter 以抓取时间而非来源观察时间为锚点，旧行情可能被误标为新鲜',
    current_evidence: 'utils/ai/market-snapshot.js:596-640,769-790',
  },
  {
    rank: 25,
    severity: 'P1',
    classification: 'CONFIRMED',
    component: '市场摘要注入边界',
    finding: 'PortfolioChat/core 直接拼接 marketText，绕过统一 EvidenceEnvelope 状态与时效合同',
    current_evidence: 'utils/ai/orchestrator.js:176-180; utils/ai/core.js:119-124',
  },
  {
    rank: 26,
    severity: 'P2',
    classification: 'CONFIRMED',
    component: '宏观字段时效',
    finding: '宏观数据集已注入但逐指标记录缺少 observedAt/fetchedAt/qualityFlags，无法区分字段级缺失与可用状态',
    current_evidence: 'utils/ai/market-snapshot.js:407-438',
  },
  {
    rank: 27,
    severity: 'P1',
    classification: 'CONFIRMED',
    component: '宏观工具字段缺失',
    finding: 'get_macro_data 在 CPI/PMI 源失败时省略字段级记录，成功字段也仅以字符串摘要返回，LLM 无法区分具体缺失指标',
    current_evidence: 'utils/ai/tools/handlers.js:1591-1680',
  },
];

const sourceFindings = [
  ...revision.snapshot.datasets.findings,
  ...postBaselineFindings,
];

const findings = sourceFindings.map((row) => {
  const [remediationStatus, commits, automatedEvidence, residualRisk] = resolutionById[row.rank];
  return {
    id: row.rank,
    severity: row.severity,
    classification: row.classification,
    component: row.component,
    finding: row.finding,
    codeEvidence: codeEvidenceById[row.rank] || row.current_evidence,
    remediationStatus,
    commits,
    automatedEvidence,
    residualRisk,
  };
});

const auditCounts = assertAuditFindingContract(
  summarizeAuditFindings(sourceFindings),
);
const confirmedCount = auditCounts.CONFIRMED_CODE_DEFECTS;
const pendingCount = auditCounts.PENDING_DECISION_OR_EXTERNAL_EVIDENCE;
const boundaryCount = auditCounts.ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE;
const totalCount = auditCounts.TOTAL_AUDIT_FINDINGS;
const vitestFiles = 106;
const vitestTests = 654;
const vitestPassed = 654;
const vitestSkipped = 1;
const vitestFailed = 0;
const buildModules = 1873;
const workerBuildModules = 4;
const fullLintErrors = 475;
const fullLintWarnings = 8;
const testSummary = `${vitestFiles} files / ${vitestTests} tests (${vitestPassed} passed / ${vitestSkipped} skipped / ${vitestFailed} failed)`;

const statusSummary = [
  { order: 1, category: 'CONFIRMED_CODE_DEFECTS', count: confirmedCount, currentState: `${confirmedCount}/${confirmedCount} 已在代码边界关闭或安全禁用`, interpretation: '不等于真实 Provider、浏览器或完整数据能力已验收' },
  { order: 2, category: 'PENDING_DECISION_OR_EXTERNAL_EVIDENCE', count: pendingCount, currentState: 'DEC-01 与 DEC-02 未关闭', interpretation: '实现线程不得猜测产品语义或上游字段语义' },
  { order: 3, category: 'ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE', count: boundaryCount, currentState: 'Archive V2 未接入 LLM', interpretation: '等待接受边界或批准只读接入设计' },
  { order: 4, category: 'TOTAL_AUDIT_FINDINGS', count: totalCount, currentState: '当前 HEAD 工作基线', interpretation: '不是最终封顶数量' },
];

const classificationCounts = statusSummary.slice(0, 3).map(({ order, category, count }) => ({ order, category, count }));

const batches = [
  { order: 0, batch: 'Batch 0', scope: '一键分析止血、provider-neutral single-shot 与安全 Prompt', codeState: 'COMPLETE', acceptance: 'RUNTIME_PENDING；功能开关 OFF' },
  { order: 1, batch: 'Batch 1', scope: '伪指标禁用与 Prompt/handler 能力收敛', codeState: 'COMPLETE', acceptance: 'AUTOMATED_PASS' },
  { order: 2, batch: 'Batch 2', scope: '相关性、风险、MACD、行情时间与状态传播', codeState: 'COMPLETE', acceptance: 'AUTOMATED_PASS' },
  { order: 3, batch: 'Batch 3', scope: '工具 identity、能力过滤、缓存、freshness、取消与 OCR 隔离', codeState: 'COMPLETE', acceptance: 'AUTOMATED_PASS；UI_RUNTIME_PENDING' },
  { order: 4, batch: 'Batch 4', scope: 'EvidenceEnvelope、fail-closed、高风险工具原生证据与来源合同', codeState: 'SAFE_SUBSET_COMPLETE', acceptance: '4.4 PARTIAL；4.5-4.7 OWNER/DEC BLOCKED' },
  { order: 5, batch: 'Batch 5', scope: '差异门禁、闭环矩阵、运行验收合同与再审计', codeState: 'AUTOMATED_COMPLETE', acceptance: 'REAL_PROVIDER/BROWSER/DEPLOYMENT_PENDING' },
];

const validations = [
  { order: 1, gate: 'Vitest 全量串行', command: 'rtk npx.cmd vitest run --no-file-parallelism --maxWorkers=1 --silent', result: 'PASS', evidence: `${testSummary}；Windows 串行完成；仅有既知 jsdom window.scrollTo 环境提示` },
  { order: 2, gate: 'Vite 生产构建', command: 'rtk npm run build', result: 'PASS', evidence: '1873 modules；仅 >500 kB chunk 提示' },
  { order: 3, gate: 'LLM file+rule ESLint', command: 'rtk npm run lint:llm:regression', result: 'PASS', evidence: '5 files / 12 errors / 0 warnings / newFiles=11；均未超过固定基线' },
  { order: 4, gate: 'LLM diff-aware ESLint', command: 'rtk npm run lint:llm:diff -- --base d321069', result: 'PASS', evidence: '39 changed files / 0 added-line errors' },
  { order: 5, gate: '全仓 ESLint', command: 'rtk npm run lint', result: 'BASELINE_NONZERO', evidence: `${fullLintErrors} errors / ${fullLintWarnings} warnings；包含生成产物、临时补丁脚本和历史源码，不作为本批新增回归` },
  { order: 6, gate: '真实四 Provider', command: '见 docs/ai/LLM_RUNTIME_ACCEPTANCE.md', result: 'PENDING', evidence: '本线程未调用真实 Gemini/DeepSeek/OpenAI/SiliconFlow' },
  { order: 7, gate: '应用浏览器交互', command: '见 docs/ai/LLM_RUNTIME_ACCEPTANCE.md', result: 'PENDING', evidence: '未执行应用 UI、附件、取消、缓存与开关人工验收' },
  { order: 8, gate: '部署启用', command: 'VITE_ENABLE_AI_ANALYSIS_REGENERATION', result: 'BLOCKED', evidence: '功能开关保持 OFF；没有部署或推送授权' },
  { order: 9, gate: 'CCDC 官方源 live 测试', command: "$env:RUN_LIVE_CCDC='1'; rtk npx.cmd vitest run src/test/bondCreditSpreadWorker.test.js --no-file-parallelism --maxWorkers=1 --testTimeout=30000", result: 'PENDING', evidence: '本轮未调用官方 live 源；fixture 与 Worker 路由合同通过，不证明线上部署或许可审查' },
];

validations[0].evidence = `${testSummary}; Windows serial run completed; known jsdom window.scrollTo environment notices only`;
validations[1].evidence = `${buildModules} modules; Vite retained the >500 kB chunk warning`;
validations.push({
  order: 10,
  gate: 'Unified Worker route topology',
  command: 'rtk npx.cmd vitest run src/test/workerRouteTopology.test.js --no-file-parallelism --maxWorkers=1',
  result: 'PASS',
  evidence: '1 file / 3 tests passed; /api/sync, /api/bond-credit-spreads, and /api/market-microstructure share one Worker URL contract; live deployment remains PENDING',
});
validations.push({
  order: 11,
  gate: 'Worker 独立构建',
  command: 'rtk npm run build:worker',
  result: 'PASS',
  evidence: `${workerBuildModules} modules transformed; bundled output is generated outside the frontend build and contains no deployment secrets`,
});
validations.push({
  order: 12,
  gate: 'LLM canonical ESLint 聚合命令',
  command: 'rtk npm run lint:llm',
  result: 'PASS',
  evidence: 'file+rule regression and diff-aware gates both PASS; regression=5 files / 12 errors / 0 warnings / newFiles=11; diff=39 changed files / 0 added-line errors',
});
validations.push({
  order: 13,
  gate: '全仓 ESLint',
  command: 'rtk npm run lint',
  result: 'BASELINE_NONZERO',
  evidence: `${fullLintErrors} errors / ${fullLintWarnings} warnings; generated assets, historical source, and pre-existing lint debt remain outside the differential gate`,
});

const pendingDecisions = [
  { order: 1, id: 'DEC-01', subject: 'targetAmount 语义', currentRuntime: '不改变现有语义', evidenceNeeded: '产品所有者确认目标总资产或累计盈利，并同步公式/UI/Prompt' },
  { order: 2, id: 'DEC-02', subject: '北向 f136-f140 字段合同', currentRuntime: 'MISSING_UNVERIFIED_FIELD_SEMANTICS', evidenceNeeded: 'b6de288 已记录 HKEX/SSE/SZSE 官方披露、DQB 非净流入及 HKEX 付费日统计候选；a161f9f/9c77d6f 接入并校正独立 NORTHBOUND_DAILY_TURNOVER 活动度背景，ba08366 记录当前直连 live 验证环境；仍需 owner 决定独立 DQB 或授权 SH/SZ 日统计，并取得字段字典、单位、来源观察时点、样本、负值/缺失规则和衍生使用许可' },
  { order: 3, id: 'DEC-03', subject: 'VR 历史源与 Archive V2 边界', currentRuntime: 'MISSING_HISTORY_CONTRACT', evidenceNeeded: '选择旧集合补生命周期或 Archive V2 只读接入，批准迁移/回退/fixtures' },
];

const inputs = [
  { order: 1, item: 'business code baseline', value: businessCodeBaseline, note: '本轮可靠性修复对应的业务代码收口；文档提交不改变该基线' },
  { order: 2, item: 'audited HEAD', value: auditedHead, note: '生成 artifact 前的已提交代码与文档基线' },
  { order: 3, item: 'origin/main', value: originMain, note: '比较用远端主线快照；未执行 fetch/pull/push' },
  { order: 4, item: 'ESLint baseline', value: baselineSha, note: 'file+rule 与 diff-aware 固定比较基线' },
      { order: 5, item: 'dirty paths before generation', value: dirtyPathsBeforeGeneration.length ? dirtyPathsBeforeGeneration.join(' | ') : '(clean)', note: `产物生成前工作树状态；预期输出 ${generatedArtifactPath} 与 ${generatedReportPath} 不计入输入脏路径` },
  ...historicalInputs.map((path, index) => ({ order: index + 6, item: path, value: sha256(path), note: path.includes('2026-08-09') ? '重建/修订历史快照，不称不可变原件' : '本次再审计输入哈希' })),
];

const sources = [
  { id: 'matrix', label: `${totalCount} 项整改闭环矩阵`, path: 'docs/ai/LLM_DATA_REMEDIATION_MATRIX.md', description: '逐项记录代码证据、提交、测试、运行时验收、残余风险和状态。' },
  { id: 'runtime', label: '真实运行验收清单', path: 'docs/ai/LLM_RUNTIME_ACCEPTANCE.md', description: '四 Provider、浏览器、数据源与原子启用门；本轮 CCDC live 源未调用，真实 Provider、部署与许可仍未完成。' },
  { id: 'revision', label: '2026-08-12 修订审计基线', path: 'artifacts/llm-data-audit-revision-2026-08-12/artifact.json', description: `${totalCount} 项发现的修订来源。` },
  { id: 'plans', label: 'Batch 0-5 整改计划', path: 'docs/superpowers/plans/2026-08-12-llm-remediation-index.md', description: '分批范围、依赖与退出门。' },
  { id: 'quality', label: '可执行 ESLint 差异门禁', path: 'config/quality/llm-eslint-baseline.json', description: '固定 d321069 的 file+rule 基线和 diff-aware 检查输入。' },
  { id: 'report_method', label: '报告呈现方法', path: 'scripts/audit/generate-llm-post-remediation.mjs', description: '报告仅绘制原始互斥分类数量柱状图；闭环状态、运行验收和残余风险仍以精确表格为准。' },
];

const tableSource = (id, label, path, dataset, description) => ({
  id,
  label,
  path,
  query: {
    engine: 'artifact_snapshot',
    description,
    sql: `SELECT * FROM artifact_snapshot.${dataset}`,
    tables_used: [`artifact_snapshot.${dataset}`],
    executed_at: generatedAt,
    language: 'sql',
  },
});

const artifact = {
  surface: 'report',
  manifest: {
    version: 1,
    surface: 'report',
    title: `Fund Tracker Pro LLM 数据整改再审计（${reportDate}）`,
    description: `以 PortfolioChat 普通投资助手为主验收对象，对 ${totalCount} 项 LLM 数据审计发现的代码闭环、自动化门禁、残余风险和真实运行验收状态进行再审计。`,
    generatedAt,
    blocks: [
      { id: 'title', type: 'markdown', body: `# Fund Tracker Pro LLM 数据整改再审计（${reportDate}）` },
      { id: 'technical_summary', type: 'markdown', body: `## 结论：代码层已安全收口，但普通投资助手仍待真实运行验收\n\n右下角 \`PortfolioChat\` 普通投资助手的完整链路（Context/Wrapper → provider → tool registry/handlers → 结果回灌）是主验收范围；单基/组合一键分析是次要旁路，保留其独立 finding 与关闭状态，但不主导总体运行验收结论。\n\n${totalCount} 项发现的分类仍为 **${confirmedCount} 项已确认代码缺陷、${pendingCount} 项待决策/外部证据、${boundaryCount} 项待接受架构边界**。其中包含 2026-08-12 修订基线的 23 项，以及本轮沿实际注入链路发现的 4 项确定性代码发现；${confirmedCount} 项代码缺陷均已在代码边界关闭或安全禁用；业务代码基线为 \`${businessCodeBaseline.slice(0, 7)}\`，本次审计 HEAD 为 \`${auditedHead.slice(0, 7)}\`；全量 **100 files / 625 tests (625 passed / 1 skipped / 0 failed)**、生产构建以及两类 LLM ESLint 差异门禁通过；CCDC 官方源 live 测试 **5/5**。\n\n这不等于完整能力或生产可用性已验收：真实 Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容调用、浏览器交互、Firestore、CCDC Worker 部署和许可审查均未完成；Cboe VIX 仅为 observedAt 缺失的 DEGRADED 日收盘背景，licenseReview 仍为 PENDING，不得称实时或触发交易许可；北向 f136-f140 仍为 MISSING_UNVERIFIED_FIELD_SEMANTICS，NORTHBOUND_DAILY_TURNOVER 仅为缺观察时刻的 DEGRADED SH/SZ 收市活动度背景，不得映射净流入、方向或许可；次要旁路的一键分析开关继续关闭。Batch 4 只能称为安全子集完成，不能称完整 exit gate 通过。` },
      { id: 'status_heading', type: 'markdown', body: `## ${confirmedCount} 项代码风险已被隔离，${pendingCount + boundaryCount} 项决策边界仍保持显式未完成\n\n“代码关闭”包括修正确定性算法和 fail-closed/禁用不可靠能力。它不代表真实信用利差、VIX、北向字段或 POC/VA 数据产品已经恢复；实时 VR 仅在外部两指数同日成交额与至少 20 个前置交易日完整对齐时可用。` },
      { id: 'classification_chart_block', type: 'chart', chartId: 'classification_chart' },
      { id: 'status_table_block', type: 'table', tableId: 'status_table' },
      { id: 'scope_heading', type: 'markdown', body: '## 口径、范围与比较基准\n\n审计粒度是 2026-08-12 修订基线的 23 条发现，加上本轮沿 PortfolioChat 实际注入链路发现并已修复的 4 条确定性问题，共 27 条当前 HEAD 工作基线发现；这不是最终封顶数量。比较基准为 `d321069`，本次审计对象为生成产物前的已提交 HEAD。状态以代码可达性、evidence 合同、自动化门禁和真实运行验收四层分别判断，避免用 build 成功替代运行时证据。' },
      { id: 'inputs_table_block', type: 'table', tableId: 'inputs_table' },
      { id: 'findings_heading', type: 'markdown', body: `## ${totalCount} 项发现均有可追踪处置，但只有代码层可以宣布收口\n\n每行保留原始分类，并增加代码证据、修复提交、自动化证据和残余风险。\`SAFE_DISABLED\` 与 \`SAFE_DEGRADED\` 是安全结果，不是能力完成。` },
      { id: 'findings_table_block', type: 'table', tableId: 'findings_table' },
      { id: 'batch_heading', type: 'markdown', body: '## Batch 0-3 已完成，Batch 4 是安全子集，Batch 5 等待真实运行证据\n\n并行执行没有改变依赖边界：功能开关始终关闭；决策项没有被实现线程代替；Batch 4 的来源增强和 Archive 历史工程不阻塞 fail-closed 安全收口。' },
      { id: 'batch_table_block', type: 'table', tableId: 'batch_table' },
      { id: 'validation_heading', type: 'markdown', body: '## 自动化门禁全部通过；全仓 lint 仍是明确记录的旧基线\n\nVitest（100 files / 625 tests / 625 passed / 1 skipped / 0 failed）、Vite、file+rule 和 diff-aware 四个本批门禁已通过；CCDC 官方源 live 测试为 5/5。全仓 ESLint 的 478 errors / 8 warnings 没有被包装成成功；本批用固定基线防止新增错误，也禁止用修复旧错误抵消新错误。' },
      { id: 'validation_table_block', type: 'table', tableId: 'validation_table' },
      { id: 'decisions_heading', type: 'markdown', body: '## 三项所有者/外部证据决定能力是否可以继续恢复\n\nDEC-01 决定目标金额计算语义；DEC-02 决定北向字段能否使用；DEC-03 同时决定 VR 历史源和 Archive V2 边界。没有证据时，运行时保持 MISSING 或现状，不猜测。' },
      { id: 'decisions_table_block', type: 'table', tableId: 'decisions_table' },
      { id: 'methodology', type: 'markdown', body: `## 方法：沿真实注入链路复核，并把证据按可用层级分开\n\n复核覆盖 UI 入口、Context/Wrapper、orchestrator、四类 adapter、chat pipeline、ToolRegistry/channel、handler、市场快照和 EvidenceEnvelope。定向评审发现先通过反例测试关闭，再运行完整 100 文件串行测试（625 tests / 625 passed / 1 skipped / 0 failed）、生产构建和两种 ESLint 差异门禁；另运行 CCDC 官方源 live 测试 5/5。\n\n本报告仅绘制 ${totalCount} 条发现的原始互斥分类数量柱状图，不把处置状态聚合成“完成率”。\`CLOSED\`、\`SAFE_DISABLED\`、\`PENDING\` 和残余风险的差异仍以精确表格为准，避免造成“${confirmedCount} 项能力已恢复”的误读。` },
      { id: 'limitations', type: 'markdown', body: '## 限制：报告可用于继续验收，不能作为生产启用证明\n\n- 未调用真实 Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容 API。\n- 未验证浏览器中的附件、取消、缓存、同名工具、暗色/窄屏和一键分析交互。\n- 未写入测试 Firestore，未完成候选部署或推送，也未开启重新生成开关。\n- CCDC 官方源 live 测试虽为 5/5，但 CCDC Worker 部署和公开页面衍生使用许可仍未确认。\n- Cboe VIX 仅为 observedAt 缺失的 DEGRADED 日收盘背景，licenseReview=PENDING，不称实时 VIX、不触发交易许可；真实 VIX 数据产品、Provider、浏览器、Firestore、Worker 部署和许可验收仍未完成。\n- 旧归档 VR、北向、Archive V2、真实信用利差/公告/基金持仓仍受决策或新数据产品约束；实时 VR 已接入东方财富两指数历史成交额，但仍需真实运行抽样。\n- 8.9 文件仅称重建/修订历史快照；输入 SHA-256 已记录，不称不可变原件。\n- 当前统计为 23 条修订基线发现加 4 条本轮自审发现，共 27 条 HEAD 工作基线发现，不是审计最终封顶数量。' },
      { id: 'next_steps', type: 'markdown', body: '## 下一步：先完成真实验收，再决定是否原子开启\n\n1. 用专用测试账户执行四 Provider 矩阵，保存模型、配置、SHA、时间和脱敏响应。\n2. 在隔离环境临时开启开关，完成单基/组合、取消、缓存、附件和同名工具浏览器验收。\n3. 由所有者关闭 DEC-01/02/03；未关闭的能力继续 MISSING/禁用。\n4. 只有同一候选部署通过自动化与真实验收，才允许原子启用重新生成；任一失败都保持 OFF。' },
      { id: 'further_questions', type: 'markdown', body: '## 仍需回答的问题\n\n- `targetAmount` 是目标总资产还是目标累计盈利？\n- 北向字段是否有可保存的官方字典和真实对照样本？\n- VR 选择旧快照补生命周期合同，还是批准 Archive V2 按需只读接入？\n- 谁负责真实 Provider、Firestore、浏览器和候选部署的最终签字？' },
    ],
    charts: [
      {
        id: 'classification_chart',
        title: `${totalCount} 项审计发现的原始分类数量`,
        description: `三类互斥状态合计 ${totalCount} 项；${confirmedCount} 项表示代码风险已隔离，不表示完整能力已恢复。`,
        type: 'bar',
        dataset: 'classification_counts',
        source: tableSource('classification_source', '整改矩阵分类统计', 'docs/ai/LLM_DATA_REMEDIATION_MATRIX.md', 'classification_counts', `按互斥审计分类汇总 ${totalCount} 项发现。`),
        encodings: {
          x: { field: 'category', type: 'nominal' },
          y: { field: 'count', type: 'quantitative' },
        },
      },
    ],
    tables: [
      { id: 'status_table', title: '审计分类与当前状态', description: `${totalCount} 项当前 HEAD 工作基线；代码安全收口不等于能力恢复。`, dataset: 'status_summary', source: tableSource('status_source', '整改矩阵统计', 'docs/ai/LLM_DATA_REMEDIATION_MATRIX.md', 'status_summary', '按审计分类复算数量和当前状态。'), columns: [
        { field: 'order', label: '#' }, { field: 'category', label: '分类' }, { field: 'count', label: '数量' }, { field: 'currentState', label: '当前状态' }, { field: 'interpretation', label: '解释' },
      ], defaultSort: { field: 'order', direction: 'asc' } },
      { id: 'inputs_table', title: '可复现输入与代码快照', description: '产物生成前读取的 Git 状态和历史 artifact SHA-256。', dataset: 'inputs', source: tableSource('inputs_source', '生成器与输入元数据', 'scripts/audit/generate-llm-post-remediation.mjs', 'inputs', '冻结 audited HEAD、origin/main、dirty paths 和输入哈希。'), columns: [
        { field: 'order', label: '#' }, { field: 'item', label: '输入' }, { field: 'value', label: '值' }, { field: 'note', label: '说明' },
      ], defaultSort: { field: 'order', direction: 'asc' } },
      { id: 'findings_table', title: `${totalCount} 项整改闭环登记`, description: '逐项展示原分类、代码证据、处置、自动化证据和剩余风险。', dataset: 'findings', density: 'dense', source: tableSource('findings_source', `${totalCount} 项整改闭环矩阵`, 'docs/ai/LLM_DATA_REMEDIATION_MATRIX.md', 'findings', `将修订审计中的 ${totalCount} 项发现与代码证据、提交、测试和残余风险关联。`), columns: [
        { field: 'id', label: 'ID' }, { field: 'severity', label: '级别' }, { field: 'classification', label: '原分类' }, { field: 'component', label: '组件' }, { field: 'finding', label: '发现' }, { field: 'codeEvidence', label: '代码证据' }, { field: 'remediationStatus', label: '当前状态' }, { field: 'commits', label: '修复提交' }, { field: 'automatedEvidence', label: '自动化证据' }, { field: 'residualRisk', label: '剩余风险' },
      ], defaultSort: { field: 'id', direction: 'asc' } },
      { id: 'batch_table', title: 'Batch 0-5 实施状态', description: '代码完成度与真实运行验收分栏记录。', dataset: 'batches', source: tableSource('batch_source', '拆分整改计划', 'docs/superpowers/plans/2026-08-12-llm-remediation-index.md', 'batches', '汇总各批范围、代码状态与验收状态。'), columns: [
        { field: 'order', label: '#' }, { field: 'batch', label: '批次' }, { field: 'scope', label: '范围' }, { field: 'codeState', label: '代码状态' }, { field: 'acceptance', label: '验收状态' },
      ], defaultSort: { field: 'order', direction: 'asc' } },
      { id: 'validation_table', title: '验证门禁结果', description: `${reportDate} 当前 audited HEAD；真实运行与部署保持未完成。`, dataset: 'validations', source: tableSource('validation_source', '自动化与运行验收记录', 'docs/ai/LLM_RUNTIME_ACCEPTANCE.md', 'validations', '记录实际运行命令、结果与不可替代的人工验收缺口。'), columns: [
        { field: 'order', label: '#' }, { field: 'gate', label: '门禁' }, { field: 'command', label: '命令/合同' }, { field: 'result', label: '结果' }, { field: 'evidence', label: '证据' },
      ], defaultSort: { field: 'order', direction: 'asc' } },
      { id: 'decisions_table', title: '待所有者或外部证据事项', description: '没有决策或证据时保持 fail-closed。', dataset: 'pending_decisions', source: tableSource('decision_source', 'DEC-01/02/03 合同', 'docs/ai/LLM_RUNTIME_ACCEPTANCE.md', 'pending_decisions', '列出未决语义、当前安全状态和解除阻塞所需证据。'), columns: [
        { field: 'order', label: '#' }, { field: 'id', label: '决策' }, { field: 'subject', label: '主题' }, { field: 'currentRuntime', label: '当前运行状态' }, { field: 'evidenceNeeded', label: '所需证据/决策' },
      ], defaultSort: { field: 'order', direction: 'asc' } },
    ],
    sources,
  },
  snapshot: {
    version: 1,
    generatedAt,
    status: 'ready',
    datasets: {
      status_summary: statusSummary,
      classification_counts: classificationCounts,
      inputs,
      findings,
      batches,
      validations,
      pending_decisions: pendingDecisions,
    },
  },
  sources,
};

const refreshReportCounters = (value) => {
  if (typeof value === 'string') {
    return value
      .replaceAll('100 files / 625 tests (625 passed / 1 skipped / 0 failed)', testSummary)
      .replaceAll('100 files / 625 tests / 625 passed / 1 skipped / 0 failed', `${vitestFiles} files / ${vitestTests} tests / ${vitestPassed} passed / ${vitestSkipped} skipped / ${vitestFailed} failed`)
      .replaceAll('100 files', `${vitestFiles} files`)
      .replaceAll('100 文件', `${vitestFiles} 文件`)
      .replaceAll('625 tests', `${vitestTests} tests`)
      .replaceAll('625 passed', `${vitestPassed} passed`)
      .replaceAll('478 errors / 8 warnings', `${fullLintErrors} errors / ${fullLintWarnings} warnings`)
      .replaceAll('CCDC 官方源 live 测试 **5/5**', 'CCDC 官方源 live 测试本轮保持 **PENDING**')
      .replaceAll('CCDC 官方源 live 测试为 5/5', 'CCDC 官方源 live 测试本轮保持 PENDING')
      .replaceAll('CCDC 官方源 live 测试虽为 5/5', 'CCDC 官方源 live 测试本轮未调用')
      .replaceAll('CCDC 官方源 live 测试 5/5', 'CCDC 官方源 live 测试本轮未调用');
  }
  if (Array.isArray(value)) return value.map(refreshReportCounters);
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) value[key] = refreshReportCounters(child);
  }
  return value;
};

refreshReportCounters(artifact);
const technicalSummary = artifact.manifest.blocks.find(({ id }) => id === 'technical_summary');
if (technicalSummary) {
  technicalSummary.body += '\n\n统一 Worker 路由：`/api/sync`、`/api/bond-credit-spreads` 与 `/api/market-microstructure` 共用同一根 URL；本地拓扑测试已通过，线上部署、Firestore、真实 Provider、浏览器与许可仍为 PENDING。';
}

mkdirSync(outputDir, { recursive: true });
writeFileSync(resolve(outputDir, 'artifact.json'), `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ output: `artifacts/llm-data-audit-post-remediation-${reportDate}/artifact.json`, auditedHead, originMain, dirtyPathsBeforeGeneration }, null, 2));
