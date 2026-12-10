# 01 项目架构与数据边界

## 审计口径

本说明来自当前工作区源码，不是线上运行状态。基线由 dot-migration-export/audit/baseline.json 在 2026-12-10 12:21:28 +09:00 捕获：分支 feat/llm-data-audit-remediation，HEAD 6ed3bac1b9fb9c7c3f7a374a6bc924e8c03b3ee2。该基线包含未提交改动；本次只读源码并写入本导出目录，没有读取 Firebase/生产数据库、Cloudflare KV、私有备份或真实持仓数据。

审计时已存在的未提交源码包括 src/App.jsx、src/components/Chat/actionHandlers.js、src/components/Fund/FundEditor.jsx、src/hooks/useFirestoreFunds.js；src/utils/backupExport.js 与 src/test/backupExport.test.js 当时为未跟踪文件。文档据此描述当前工作区实现，不能当成已提交或已部署版本的证明。

## 运行时组成

- 前端是 React/Vite SPA。src/App.jsx 组合认证、设置、行情轮询、资产指标与子页面；基金、设置、待办、备忘和分析报告通过拆分后的 Hook 管理。
- Firestore 是用户资产及 AI 记忆的持久层。src/services/firestoreDao.js 的 buildPath 将数据放到 artifacts/{appId}/users/{uid}/{collection}/{documentId}；src/firestore.rules 以 Firebase Auth uid 限制每个用户访问自己的路径。
- 行情服务和基金净值服务负责向外部来源取数。src/hooks/useMarketPolling.js 的市场数据仅保存在 React 状态；基金编辑表单将基金净值快照写回基金记录时才持久化。
- PortfolioChat 将用户确认的备忘、待办或账本动作交给 src/components/Chat/actionHandlers.js。市场复核及机会记录由回复处理流程自动落库，路径与交易账本分开。完整 AI 工具定义和参数请见同目录 07_TOOL_CATALOG.json；本文件只追踪这些动作最终写入何处。
- Cloudflare Worker 是另一个运行单元。src/App.jsx 通过 /api/sync 发送账本、设置及组合统计，src/worker.js 写入 Cloudflare KV 的 USER_DATA；定时任务再从 KV 读取这份最近同步数据。KV 不属于 Firestore，也不是完整的 Firestore 备份。
- PWA Service Worker 只处理同源 GET 请求的缓存；外部行情源、Firebase 和跨域 Worker URL 不由它缓存。

## 持久化调用链

| 功能 | 实际入口与写入路径 | 当前边界 |
|---|---|---|
| 保存资产 | FundEditor 的确认保存 → App.handleSaveFund → buildFundSavePayload → fundsDao.save → Firestore funds 文档 | setDoc merge；未连券商 |
| AI 账本交易 | ActionCard 用户点击确认 → PortfolioChat.dispatchAction → handleLedgerTransaction → 更新 funds 文档与 settings/general.idleFunds | 需实时取到基金净值；应用确认不证明券商已成交 |
| 用户计划 | handleTodoCRUD → useTodoManager → todosDao.add/update/delete → Firestore todos | 计划和实际账本分开 |
| 战略记忆 | handleMemoWrite 或备忘编辑 → memosDao.save → Firestore ai_memos/{target} | 同 target 更新现有文档，没有版本表 |
| 市场机会 | 回复中的 market_opportunity_record → PortfolioChat.persistAutomaticMarketRecords → handleMarketOpportunityRecord → market_opportunities/{opportunityKey} | 自动保存机会研究；不写持仓、不创建交易 |
| 市场复核 | score_record → handleScoreRecord → market_assessments/{date 或 degraded ID} | 与机会池、待办及基金交易分开 |
| Worker 同步 | App.handleSyncToWorker → POST Worker /api/sync → FUND_DB 的 USER_DATA | 同步内容是最近一份状态快照，不含其他 Firestore 集合 |

关键源码：src/services/firestoreDao.js:L10-L23,L252-L271；src/hooks/useFirestoreFunds.js:L13-L44；src/utils/backupExport.js:L76-L97；src/components/Chat/actionHandlers.js:L278-L441,L458-L583；src/components/Chat/PortfolioChat.jsx:L111-L117,L961-L1018；src/App.jsx:L351-L368,L528-L540。

## 已知数据边界

当前资产主体是 funds 文档，不是完整的多资产、券商账户或结算系统。现金只以 settings/general.idleFunds 保存一个当前数值；没有在途资金实体、交收事件、券商账号、订单或成交回报实体。assetAllocation.cash 是基金资产配置比例，不是现金余额。

市场机会、待办和复核计划均不是实际交易。系统没有券商接口或外部成交核验。代码中的“确认”表示用户确认应用动作卡，不表示外部市场订单成交。

本地 JSON 导出仅包含 funds 与完整 settings，未包含 ai_memos、todos、market_opportunities、market_assessments、chat_convs 或 ai_analysis_reports。源码检索未发现对应的备份导入/恢复入口。完整设置对象可能包含敏感配置；模板和迁移 schema 因此只允许安全字段，不复制实际设置值。

## 相关交付物

- 07_TOOL_CATALOG.json：工具注册、参数与执行入口目录。
- 09_ASSET_AND_MEMORY_MODEL.md：实际持久化实体与生命周期。
- 10_ENTITY_SCHEMAS.json：Observed 源数据与推荐迁移包 Schema。
- 14_AUTOMATION_AND_REPORTING.md：客户端轮询、Worker Cron、报告与代理路由。
- audit/entities_receipt.json：来源、测试与限制记录。
