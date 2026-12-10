# Batch 5：验证、差异门禁与重新审计

## 目标

以可执行门禁证明修复没有引入新回归，并逐项关闭 23 项发现。构建成功不等于 provider、Firestore、浏览器交互或投资建议安全已验证。

## 依赖

- Batch 0–4 中所有不受待决策项阻塞的工作已完成。
- 待决策项可以保持明确状态，但不得伪装为已修复。

## Task 5.1：建立 23 项追踪矩阵

**Files**

- Create: `docs/ai/LLM_DATA_REMEDIATION_MATRIX.md`

每项记录 finding id、分类、严重度、代码证据、修复 commit、测试、运行时验收、剩余风险和关闭状态。统计必须保持互斥：20 confirmed、2 pending、1 boundary；后续新增项单独增加总数，不回写掩盖旧项。

## Task 5.2：实现可执行 ESLint 差异门禁

**Files**

- Create: `config/quality/llm-eslint-scope.txt`
- Create: `config/quality/llm-eslint-baseline.json`
- Create: `scripts/quality/capture-eslint-baseline.mjs`
- Create: `scripts/quality/check-eslint-regression.mjs`
- Create: `scripts/quality/check-eslint-diff.mjs`
- Create: `src/test/eslintRegressionGate.test.js`
- Modify: `package.json`

**固定基线**

- Baseline SHA: `d321069f120c320bdef7c41acc45d5513b2b74e7`
- Scope file: `config/quality/llm-eslint-scope.txt`
- Baseline file: `config/quality/llm-eslint-baseline.json`
- 当前审计观测：10 files / 54 errors / 0 warnings；该数字必须由脚本重新生成并校验，不能手工录入后直接视为通过。

**基线 JSON 最小字段**

`schemaVersion`、`generatedAt`、`baselineSha`、`scopeFile`、`eslintVersion`、`countsByFileAndRule`、`totals`。路径使用仓库相对 POSIX 形式并稳定排序。

**命令**

```powershell
rtk node scripts/quality/capture-eslint-baseline.mjs --scope config/quality/llm-eslint-scope.txt --output config/quality/llm-eslint-baseline.json --base-sha d321069f120c320bdef7c41acc45d5513b2b74e7
rtk node scripts/quality/check-eslint-regression.mjs --scope config/quality/llm-eslint-scope.txt --baseline config/quality/llm-eslint-baseline.json
rtk node scripts/quality/check-eslint-diff.mjs --base d321069f120c320bdef7c41acc45d5513b2b74e7 --scope config/quality/llm-eslint-scope.txt
```

**阻断规则**

1. 新文件零 ESLint error。
2. 每个修改文件、每条 rule 的 error 数不得高于基线。
3. 新增/修改行零新增 error，由 diff-aware 脚本独立检查。
4. 不使用全仓库总数抵消：修掉 A 文件旧错误不能掩盖 B 文件或另一 rule 的新错误。
5. baseline SHA、scope、ESLint 版本不匹配时 fail closed；更新基线必须单独评审。

**Commit:** `chore(quality): enforce file-rule and diff-aware eslint gates`

## Task 5.3：运行自动化验证矩阵

```powershell
rtk npx vitest run --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk npm run lint
rtk node scripts/quality/check-eslint-regression.mjs --scope config/quality/llm-eslint-scope.txt --baseline config/quality/llm-eslint-baseline.json
rtk node scripts/quality/check-eslint-diff.mjs --base d321069f120c320bdef7c41acc45d5513b2b74e7 --scope config/quality/llm-eslint-scope.txt
```

全仓 `npm run lint` 可保留非零旧基线记录，但差异门禁必须为零回归。Windows 若遇到 Vitest `EBADF`，先使用上述串行参数复跑，再判断为代码失败。

## Task 5.4：真实运行时验收

**Files**

- Create: `docs/ai/LLM_RUNTIME_ACCEPTANCE.md`

用测试账户分别验证 Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容路径；覆盖联网开/关、同名工具并发、轮次上限、过期数据、附件隔离、单基/组合分析开关和缓存报告保留。记录模型、配置、时间、部署 SHA、脱敏响应和失败证据。

## Task 5.5：重新审计并封存输入

**Files**

- Create: `artifacts/llm-data-audit-post-remediation-<date>/artifact.json`
- Create: `artifacts/llm-data-audit-post-remediation-<date>/report.html`

新报告必须记录 HEAD、origin/main、dirty paths、输入 artifact 哈希、生成命令、验证范围和未完成人工验收。8.9 报告只称“重建/修订的历史快照”，不称不可变原件。

## Batch exit gate

- 追踪矩阵中每项都有证据状态，统计可自动复算。
- 新文件、文件+rule 和 diff-aware 三层 ESLint 门禁通过。
- 自动测试、构建、四 provider 运行时验收和报告结构校验均有证据。
- 未经浏览器视觉/交互验收的 HTML 不得标记为视觉已验证。
