# 09 资产与持久记忆模型

## 数据库位置与身份

Firestore DAO 的统一路径为 artifacts/{appId}/users/{uid}/{subcollection}[/{docId}]（src/services/firestoreDao.js:L10-L23）。Firestore 规则要求 request.auth.uid 与 userId 相等（src/firestore.rules:L3-L10）；本次没有读取任何用户文档。

## 源码中可确认的实体

| 实体 | 集合/键 | 观察到的字段与含义 | 变更与历史 |
|---|---|---|---|
| 基金资产 | funds/{fundId} | name、transactions、currentValueRaw、currentValue、exitValue、mode、fundCode、shares、isArchived、lastNav、lastNavDate、redemptionFees、assetAllocation、updatedAt。Firestore 文档 ID 是应用身份；DAO 回调把它放入返回对象 id，不是 payload 字段。 | buildFundSavePayload 使用 setDoc merge；删除走 deleteDoc。归档保留文档并保存 exitValue，currentValue 归零；删除是硬删除。 |
| 基金现金流记录 | 嵌在 funds.transactions[] | id、date、amountRaw、type；AI 交易路径还写 unitNav、sharesDelta、fee。FundEditor 支持 buy、sell、dividend_cash、dividend_reinvest、fee。 | 手工编辑列表可直接覆盖随基金保存；AI 交易追加记录；没有券商回执或不可变成交审计表。 |
| 通用设置 | settings/general | 用户设置与目标字段。现有默认值含 targetAmount=100000、targetDate=2030-12-31、targetAnnualRate=5、idleFunds=0；这些只是前端默认值，Firestore 值会合并覆盖。 | setDoc merge。设置文档包含比迁移所需更多的配置；严禁把线上完整文档直接复制进导出。 |
| 战略备忘 | ai_memos/{target} | target、targetName、decisionType、coreLogic、证据审计字段、updatedAt。约定 target 包括 GLOBAL_CONSTITUTION、GLOBAL_MARKET 和基金代码。 | 同 target setDoc merge；编辑覆盖文本；删除为硬删除。未见版本历史、validUntil 或显式 confirmedByUser 字段。 |
| 待办/执行计划 | todos/{自动文档 ID} | type、fundCode、fundName、actionType、amount、condition、priority、marketOpportunity、证据审计、isCompleted、createdAt；完成切换另写 completedAt、updatedAt。 | addDoc 新增；update 用 merge；删除为硬删除。没有 stable key 去重或到期清理。 |
| 市场机会 | market_opportunities/{opportunityKey} | opportunityKey、title、targetType、fundCode、fundName、strategy、status、entryTrigger、invalidation、dataAsOf、permissionAtDecision，以及创建/更新/复核时间。 | 稳定 opportunityKey 作为文档 ID，setDoc merge 保留 createdAt 并更新 updatedAt、lastReviewedAt。没有 expiresAt、冻结期限或自动淘汰；WATCHING/ARMED/ENTERABLE 才显示，INVALIDATED/DISMISSED 仅隐藏。DAO 只有实时读取，没有应用内删除方法。 |
| 新市场复核 | market_assessments/{date 或 degraded ID} | date、createdAt、reviewType、previousPermission、permissionChanged、changeReason、decisionSummary、audit、证据引用；audit 中含 marketAssessment。类型有 CLOSE_OFFICIAL、INTRADAY_ALERT、DEGRADED_ATTEMPT。 | 正式复核按日期 setDoc 替换同 ID 当天记录；DEGRADED_ATTEMPT 用日期与时间组成不同 ID。历史选择优先保留正式记录。 |
| 旧评分快照 | scoring_snapshots/{date}、legacy_scoring_snapshots/{source ID} | 旧快照结构不统一；迁移按是否含 marketAssessment 分流。 | migrateLegacySnapshots 一次性复制并写 system/market_assessment_migration_v1 标记；复制成功后源 scoring_snapshots 留存。面板仍可显式删除旧评分快照。 |
| 对话记忆 | chat_convs/{convId} | messages[]、title、titleLocked、createdAt、lastActiveAt。消息数组嵌在一个对话文档中。 | setDoc merge 覆盖当前消息快照；deleteDoc 硬删除对话。没有源码发现的保留期或自动清理。 |
| AI 分析报告 | ai_analysis_reports/{kind/key} | kind、key、text、generatedAt。组合报告固定键 portfolio，单基金键由 kind 与 key 编成。 | 相同报告键 merge 更新，保留最新文本而非版本序列。 |
| Worker 同步缓存 | Cloudflare KV USER_DATA | funds、settings、portfolioStats。 | 每次 /api/sync 覆盖同一个 USER_DATA 键。命名空间模板未将 userId 放入 KV key，因此这不是多用户隔离的 Firestore 镜像。 |
| Worker 盈亏基准 | Cloudflare KV PROFIT_HISTORY_V2 | daily 与 weekly 下的 totalProfit 和 funds 盈亏映射。 | 每次日结覆盖 daily；周报时另覆盖 weekly。它保留当前周期比较基准，不是完整逐日报告归档。 |

字段来源：src/utils/backupExport.js:L16-L97；src/components/Fund/FundEditor.jsx:L8-L27,L98-L105,L137-L159,L330-L380；src/services/firestoreDao.js:L252-L444；src/components/Chat/actionHandlers.js:L173-L185,L222-L274,L278-L441,L458-L636；src/hooks/useConversations.js:L31-L60,L117-L171；src/hooks/useAnalysisReports.js:L6-L48；src/worker.js:L222-L245,L267-L273,L342-L345,L752-L760。

## 备忘、计划与机会的不同生命周期

- 备忘是当前策略文本。ContextManager 每轮从 ai_memos 读取当前文档；GLOBAL_CONSTITUTION 全文注入、GLOBAL_MARKET 压缩、个基备忘最多挑 30 条注入，剩余记录仍在数据库中。未找到旧版本恢复路径。源码：src/utils/ai/context-manager.js:L206-L258。
- 待办的冻结状态从 condition 文本中的 ⛔ 或“日期 冻结”模式解析；解析器提取原因和原条件，但没有定时器、freezeUntil 或过期事件。冻结记录不会仅因日期到达而自动恢复。源码：src/utils/ai/context-manager.js:L264-L301,L303-L340。
- 待办新增使用 addDoc，未实现去重键；相似计划可以成为多个记录。完成是 isCompleted 状态，不代表交易已执行。
- 市场机会使用稳定 opportunityKey 作为 upsert 身份，重复 key 会更新同一文档；工具层状态为 WATCHING、ARMED、ENTERABLE、INVALIDATED、DISMISSED。读与展示仅按状态过滤，没有基于时间的 expiry 或清理。源码：src/utils/ai/tools/handlers.js:L2657-L2693,L2739-L2792；src/components/Chat/actionHandlers.js:L555-L583；src/components/Chat/MarketOpportunityPool.jsx:L8-L25。
- 市场机会工具返回的记录由 PortfolioChat 自动持久化，不经过普通 ActionCard 确认；它只写机会池。系统提示和 UI 均说明机会记录不会自动建仓。源码：src/components/Chat/PortfolioChat.jsx:L111-L117,L961-L1018；src/components/Chat/MarketOpportunityPool.jsx:L1-L3,L89-L113。

## 现金、在途资金与账本可信度

应用只有 settings.idleFunds 这一当前现金数值，并且 AI 买卖路径在该设置存在时尝试增减余额；手工改基金表单不会同步调整该余额。没有发现独立现金账户、转入/转出、认购在途、赎回待到账、冻结金额或结算批次字段。

FundEditor 保存的手工交易行可由用户输入；AI 交易路径要求 ActionCard 点击确认并取到净值，再把应用交易写入 holdings。两者均没有券商订单 ID、券商确认状态或成交回执，所以迁移后应标为“应用内已记录/外部未核验”，不能自动提升为券商已成交。

## 备份覆盖范围与限制

src/utils/backupExport.js:L60-L74 只输出 funds 和 settings；App.exportData 从 src/App.jsx:L598-L600 调用。基金流水在 funds 内，但 memos、todos、opportunities、market_assessments、chat_convs、reports 均不在该备份里。备份会原样包括完整 settings；源码设置包含凭证类字段。没有从设置中读取值，也没有将其写入本导出。当前源码搜索未发现应用内 JSON 恢复/导入函数。

推荐迁移时逐实体复制源文档 ID、原始字段和读取时间；把 derived/current-state、planned action、app-confirmed ledger event 分开；把缺少在途现金和外部成交状态明确标记为未采集。推荐模型在 10_ENTITY_SCHEMAS.json 中与 Observed schemas 分开定义。


## 实体关系与状态转换的交叉核对

以下是逻辑关联，不代表Firestore存在外键约束；fundCode是业务代码，fundId是文档身份，两个字段不能互换。

```mermaid
erDiagram
    USER ||--o{ FUND : owns
    USER ||--|| SETTINGS : configures
    USER ||--o{ MEMO : maintains
    USER ||--o{ TODO : plans
    USER ||--o{ OPPORTUNITY : researches
    USER ||--o{ MARKET_REVIEW : reviews
    USER ||--o{ CONVERSATION : chats
    FUND ||--o{ CASH_FLOW : embeds
    FUND o|--o{ MEMO : fundCode
    FUND o|--o{ TODO : fundCode
    FUND o|--o{ OPPORTUNITY : optionalFundCode
    CONVERSATION ||--o{ MESSAGE : embeds
    MARKET_REVIEW ||--o{ OUTCOME : optionalOrComputed
```

|对象|实际状态/变更|没有实现的语义|
|---|---|---|
|基金|isArchived false/true；保存可覆盖；删除硬删除|无券商持仓确认状态机|
|交易|数组中的type及金额/日期/份额变化；手工或应用卡片确认|没有建议→下单→券商确认→成交→到账事件链|
|目标|ACTIVE/CURRENTLY_ACHIEVED/ACHIEVED/OVERDUE由日期与累计收益计算|不是市场收益保证；未达目标不能驱动自动冒险|
|待办|isCompleted可切换；condition可携带冻结文本|没有时间自动解冻、过期或去重；完成不代表交易|
|机会|WATCHING/ARMED/ENTERABLE/INVALIDATED/DISMISSED；同key更新|代码验证允许值和ENTERABLE许可，未实现必须逐级跳转的状态机；不能把示意研究顺序当程序强制|
|市场复核|INTRADAY_ALERT/CLOSE_OFFICIAL/DEGRADED_ATTEMPT；按证据及时点归一|正式日期记录覆盖；不是不可变全轮次历史|
|备忘/报告|同target或report key写当前版本|没有完整修订历史、明示确认与失效期限|

源码与字段证据沿用本章前表；风险复核归一化见src/utils/ai/market-policy.js:230,487,532；目标状态见src/utils/wealthGoal.js:132。新版迁移建议应把不可变revision、事实/建议authority、触发与expiry、用户确认、真实执行和到账拆成独立事件；这些是建议，不是现有字段。


## 账本写入一致性边界

基金写入与idleFunds是连续两次await（actionHandlers.js:413–438），不是同一事务。买入余额、卖出剩余份额使用max(0)截断，没有在该handler中以真实现金/份额不足拒绝相应请求；用户确认仅为应用输入，不能当真实成交证明。最新NAV可用于推导缺省份额，但不能自动变成历史交易的真实价格。迁移时需保留原记录authority与估计字段，不能回填假成交。

## 证据运行实体补充

`ai_evidence_events/{autoId}`为14字段的工具运行元数据，事件不可update；`ai_evidence_daily/{UTC日}`为29字段的计数/比率聚合，可transaction增量更新。二者属于运行质量数据，不是用户问题、模型回答、投资主张或资产账本。事件与聚合/清理顺序写入，不是同一原子事务；30/180日到期与每次写后有限清理不等于已部署自动TTL。准确Schema、源码和权限见21及schemas/evidence_telemetry.schema.json。

Archive V2的day/version/record/manifest、当前指针、capture草稿及旧版适配另见22及schemas/archive_entities.schema.json。归档市场事实、模型决策快照、运行遥测三者不得混成同一种“长期记忆”；中央10同时收录各域定义，原资产导入模板不擅自包含真实遥测或金融历史缓存。
