# 市场机会池独立生命周期实施计划

目标：把市场机会从用户待办中拆分出来。每次用户主动发起市场复核时，AI 必须读取活跃机会、复核其条件，并可在证据充分时新增任意数量的新机会；只有用户明确要创建执行提醒时，才使用普通待办。

## 变更范围

- `src/services/firestoreDao.js`：提供机会记录的订阅与幂等写入路径。
- `src/components/Chat/actionHandlers.js`：自动持久化模型写出的市场机会记录，不创建待办。
- `src/components/Chat/PortfolioChat.jsx`：订阅独立机会集合，自动处理机会记录动作，并将其传给机会池。
- `src/components/Chat/MarketOpportunityPool.jsx`：仅展示独立机会记录及其生命周期状态。
- `src/utils/ai/tools-definitions.js`、`src/utils/ai/tools/handlers.js`：增加读取活跃机会与写入机会复核结果的工具。
- `src/utils/ai/prompts/system.js`：强制每日市场复核同时复核存量机会和发现新机会，禁止用待办承载机会。
- `src/utils/ai/tool-budget.js`、`src/utils/ai/pipelines/chat-pipeline.js`：保持每轮对机会读写工具的单次预算，防止循环调用。
- `src/firestore.rules`：授权用户自己的 `market_opportunities` 集合。
- 对应 Vitest：覆盖独立展示、工具合约、风险边界与 Firestore 规则。

## 执行步骤

1. 为独立机会筛选与状态展示写失败测试，确认旧的待办输入不再满足组件契约。
2. 新建机会模型与展示逻辑，运行组件测试转绿。
3. 为机会读写工具、风险许可边界与提示词写失败测试。
4. 实现工具、自动持久化与市场复核提示词，运行策略测试转绿。
5. 接入 Firestore 实时订阅与规则，并验证规则测试。
6. 运行机会相关测试、完整测试、生产构建和 `git diff --check`。

## 不在本次范围内

- 不自动下单、记账或创建持仓。
- 不启用后台 Worker 或主动推送；更新触发点仅为用户发起的市场复核。
- 不删除现有待办或历史快照。旧版带 `marketOpportunity=true` 的待办保留为历史数据，不再作为新机会池数据源。
