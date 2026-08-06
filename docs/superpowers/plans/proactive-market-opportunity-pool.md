# 主动市场机会池实施计划

目标：让 AI 在市场复核中主动发现非持仓基金机会，使用现有基金数据工具完成核验；将确认后的观察计划展示为市场机会池。全程不自动建仓，且禁止重复工具调用导致的循环。

## 变更范围

- `src/utils/ai/tool-budget.js`：单轮会话的工具去重、按工具配额和总轮次上限。
- `src/utils/ai/pipelines/chat-pipeline.js`：在执行前应用工具预算，并将被拦截的调用结果回传模型。
- `src/utils/ai/tools-definitions.js`：增加一次性的基金候选检索工具，并扩展观察计划的机会来源字段。
- `src/utils/ai/tools/handlers.js`：使用既有 Serper/Exa 搜索封装检索候选基金代码；禁止没有可验证基金代码的候选落入机会池。
- `src/components/Chat/actionHandlers.js`：把已确认的市场机会标记写入现有待办。
- `src/components/Chat/MarketOpportunityPool.jsx`：展示已确认、未完成的市场机会观察计划。
- `src/components/Chat/PortfolioChat.jsx`：把机会池按钮放在“管理 AI 长期记忆”按钮的左边，并传入待办数据。
- `src/utils/ai/prompts/system.js`：规定主动机会发现、核验顺序、风险许可和单轮调用预算。
- `src/test/toolBudget.test.js`、`src/test/marketOpportunity.test.jsx`、`src/test/marketPolicy.test.js`：覆盖预算、机会池和 Prompt 合约。

## Task 1：限制重复工具调用

1. 在 `src/test/toolBudget.test.js` 写失败测试：同名同参数的调用只允许一次；`get_fund_comparison` 最多一次；总轮次上限为 6。
2. 运行 `npm test -- --run src/test/toolBudget.test.js`，确认因模块不存在而失败。
3. 新建 `src/utils/ai/tool-budget.js`，实现稳定参数签名、去重、比较工具单次上限和 6 轮上限。
4. 再运行相同命令，确认测试通过。

## Task 2：在 AI 管道执行预算

1. 在 `src/test/toolBudget.test.js` 写失败测试：被预算拦截的工具调用会得到可供模型结束分析的明确提示。
2. 运行 `npm test -- --run src/test/toolBudget.test.js`，确认失败。
3. 修改 `src/utils/ai/pipelines/chat-pipeline.js`：只执行预算允许的调用；对拦截调用写入 `ToolResultChannel`；将设置中的最大循环轮次钳制为 6。
4. 再运行相同命令，确认通过。

## Task 3：定义可核验的基金机会计划

1. 在 `src/test/marketPolicy.test.js` 写失败测试：`manage_plan_todo` 的计划项支持 `marketOpportunity=true`；候选检索工具描述要求返回基金代码、名称和来源 URL。
2. 运行 `npm test -- --run src/test/marketPolicy.test.js`，确认失败。
3. 修改 `src/utils/ai/tools-definitions.js`：新增 `search_fund_products`，并在 `manage_plan_todo` 中加入 `marketOpportunity` 布尔字段。
4. 修改 `src/utils/ai/tools/handlers.js`：以一次受限检索返回最多 5 个候选；无可验证基金代码时输出 `DATA_GAP`，不产生待办动作。
5. 再运行 `npm test -- --run src/test/marketPolicy.test.js`，确认通过。

## Task 4：持久化并展示市场机会池

1. 在 `src/test/marketOpportunity.test.jsx` 写失败测试：只展示已确认、未完成且标记为 `marketOpportunity` 的观察计划；空机会池展示明确空状态。
2. 运行 `npm test -- --run src/test/marketOpportunity.test.jsx`，确认失败。
3. 修改 `src/components/Chat/actionHandlers.js`，将 `marketOpportunity` 写入待办记录。
4. 新建 `src/components/Chat/MarketOpportunityPool.jsx`，展示基金、观察条件、建议金额与优先级，不提供记账操作。
5. 修改 `src/components/Chat/PortfolioChat.jsx`，将“市场机会池”按钮放在“管理 AI 长期记忆”按钮左边。
6. 再运行 `npm test -- --run src/test/marketOpportunity.test.jsx`，确认通过。

## Task 5：约束 LLM 决策链路

1. 在 `src/test/marketPolicy.test.js` 写失败测试：系统 Prompt 要求“机会方向→候选代码→批量数据→历史/风险→一次横向对比”；风险许可不足时只能创建观察计划；不得自动记账。
2. 运行 `npm test -- --run src/test/marketPolicy.test.js`，确认失败。
3. 修改 `src/utils/ai/prompts/system.js`，加入上述顺序、最多 5 个候选、最多 3 个核验对象及预算耗尽后的结论规则。
4. 再运行 `npm test -- --run src/test/marketPolicy.test.js`，确认通过。

## Task 6：完整验证

1. 运行 `npm test -- --run`，确认全套 Vitest 通过。
2. 运行 `npm run build`，确认生产构建通过。
3. 运行 `git diff --check`，确认本次改动没有空白错误。
