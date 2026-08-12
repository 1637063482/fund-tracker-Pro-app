# Batch 0：一键分析入口禁用与安全恢复

## 目标

立即停止单基/组合“重新生成”触发无意义的行情/搜索请求；在功能开关保持关闭时修复 single-shot dispatch，并同步消除 Ground Truth 潜伏 P0。历史缓存报告继续可查看。

## Task 0.1：部署级功能开关默认关闭

**Files**

- Create: `src/config/featureFlags.js`
- Modify: `src/components/Fund/FundProfileModal.jsx`
- Modify: `src/components/Portfolio/PortfolioAnalysisModal.jsx`
- Create: `src/test/aiAnalysisFeatureFlag.test.jsx`

**TDD**

1. 写失败测试：`VITE_ENABLE_AI_ANALYSIS_REGENERATION` 未设置或非 `true` 时，两个入口不可触发 `analyze*WithAI`。
2. 写失败测试：已有 `aiReport` 仍可显示、推送和关闭；只禁用首次生成/重新生成。
3. 写失败测试：禁用时不调用行情、Tavily 或 AI provider。
4. 运行 `rtk npx vitest run src/test/aiAnalysisFeatureFlag.test.jsx --no-file-parallelism --maxWorkers=1`，确认 RED。
5. 实现集中式 build-time flag，默认 false；UI 显示“分析链路维护中”。
6. 重跑确认 GREEN。

**Commit:** `fix(ai): gate analysis regeneration during remediation`

## Task 0.2：建立统一 single-shot dispatch

**Files**

- Modify: `src/utils/ai/orchestrator.js`
- Modify: `src/utils/ai/adapters/base.js`
- Modify: `src/utils/ai/adapters/openai.js`
- Modify: `src/utils/ai/adapters/gemini.js`
- Create: `src/test/analysisDispatch.test.js`

**TDD**

1. 写失败测试复现 `adapter.sendMessage is not a function`。
2. 为 Gemini、DeepSeek、OpenAI、自定义 OpenAI/SiliconFlow 分别断言 URL、system/user 分层、模型、温度、token 和认证头。
3. 断言 single-shot 使用 adapter 的 `buildRequest -> executeOnce -> parseText/parseReasoning` 合同，不重新调用孤立的 `executeAIRequest`。
4. 断言 `useWebSearch=false` 时 Gemini 无 Google Search；true 时是否启用由显式 capability 决定。
5. 确认 RED 后实现最小 dispatch；异常必须包含 provider、阶段和安全错误信息，不泄露 Key。
6. 确认 GREEN。

**Commit:** `fix(ai): restore provider-neutral single-shot dispatch`

## Task 0.3：同批移除 Ground Truth 与精确交易强制要求

**Files**

- Modify: `src/utils/ai/prompts/analysis.js`
- Modify: `src/utils/ai/core.js`
- Create: `src/test/analysisPrompt.test.js`

**TDD**

1. 断言 Prompt 不含“绝对真实”“禁止质疑”“交易执行引擎”。
2. 断言输入按 `VERIFIED/DERIVED/STALE/MISSING` 区分；缺证只能输出数据缺口和条件式建议。
3. 断言禁止要求无证据的精确 NAV、精确金额或确定性买卖点。
4. 断言 fixed snapshot 明确显示观察时间、抓取时间和无工具补证边界。
5. RED 后修改 Prompt/System 文案并确认 GREEN。

**Commit:** `fix(ai): constrain one-shot analysis to available evidence`

## Task 0.4：入口集成与部署原子门

**Files**

- Modify: `src/test/aiAnalysisFeatureFlag.test.jsx`
- Create: `src/test/analysisModalIntegration.test.jsx`
- Create: `docs/ai/ANALYSIS_REGENERATION_DEPLOYMENT_CHECKLIST.md`

**验收**

1. 功能开关关闭：缓存可读，重新生成不可触发任何 fetch。
2. 测试环境开关开启：单基、组合、四 provider 的成功/失败路径可见。
3. API 错误、空响应、安全拦截、前置行情 DEGRADED 均有明确 UI。
4. Checklist 记录 RED/GREEN、构建、测试账户和部署 SHA。
5. 中间 commit 继续保持生产默认 false。
6. 只有 Task 0.1～0.4 全部通过，才允许在同一次部署把开关设为 true。

**Batch exit gate:** `READY_FOR_DEPLOY` 不等于已开启；开启后的测试账户验收通过才标 `VERIFIED`。
