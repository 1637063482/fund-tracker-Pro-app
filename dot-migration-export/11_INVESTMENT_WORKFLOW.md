# 11 投资记录与执行工作流

## 1. 新增或编辑基金

FundEditor 将资产表单交给 App.handleSaveFund。buildFundSavePayload 构造写入字段，fundsDao.save 使用 setDoc merge 写到 funds/{fundId}。fundId 复用 Firestore 文档 ID；新记录使用当前毫秒时间字符串。保存字段见 src/utils/backupExport.js:L76-L97。

基金有手动与自动两种估值模式。自动模式用 shares × 当前 fundNavs NAV 计算 currentValue，并保存 lastNav、lastNavDate；手动模式保存 currentValueRaw（可含安全公式文本）及其计算值。最新 NAV 缺失时，代码使用已有 lastNav。归档资产当前市值为 0，保留 exitValue 与历史 NAV。

FundEditor 的交易流水编辑器是用户可编辑的历史记录列表，不等同于券商流水导入。归档只允许当前市值为零；勾选时记录最后一次非零估值作为 exitValue。未标为 archived 的资产可通过删除确认走 deleteDoc 硬删除。源码：src/components/Fund/FundEditor.jsx:L90-L105,L137-L159,L330-L380；src/hooks/useFirestoreFunds.js:L21-L44。

## 2. AI 计划与实际账本的分离

| 类别 | 持久位置 | 表示什么 | 代表外部成交吗 |
|---|---|---|---|
| AI 待办 | todos | 条件、方向、预备金额、优先级和完成状态 | 否 |
| 市场机会 | market_opportunities | 观察主题/基金、入场与失效条件、市场许可 | 否；不会自动创建待办、持仓或订单 |
| 正式复核计划 | market_assessments 的决策摘要/entryPlaybook | 风险许可与条件计划 | 否 |
| 应用内交易 | funds.transactions[] | 用户手工保存或在 ActionCard 确认后的买卖流水 | 只证明应用记录，不证明券商成交 |

## 3. AI 交易确认路径

1. AI 回复可以生成交易 ActionCard；卡片状态为 pending，并提供交易日期、手续费、份额等表单值。
2. 用户点击确认后，PortfolioChat 调用 dispatchAction；handleLedgerTransaction 按 fundCode 查询基金记录。
3. 买卖写入前会取基金 NAV；取值失败时拒绝写入。若用户没有填份额，代码按金额、费用和 NAV 计算 sharesDelta。
4. 已有基金会追加 transaction、更新 shares、lastNav 和 lastNavDate，并在非 manual 模式下同步 currentValue。新基金则建立 auto 模式记录。
5. 如果 settings.idleFunds 已定义，买入扣减它，卖出增加它。这个单值没有现金流水表，且手工编辑基金交易不会经过此更新路径。

关键实现：src/components/Chat/ActionCard.jsx:L5-L30；src/components/Chat/PortfolioChat.jsx:L1080-L1105；src/components/Chat/actionHandlers.js:L278-L441。源码拒绝没有稳定 transactionId 或无法由历史净值/份额核验的删除动作，见 actionHandlers.js:L289-L346。

## 4. 复核与机会保存

市场复核和机会记录来自 AI 工具的待持久化结果，并由 PortfolioChat 的自动记录流程保存（src/components/Chat/PortfolioChat.jsx:L111-L117,L961-L1018）。正式市场复核在同一个市场日期下按日期键保存；降级尝试用时间后缀分开保存。机会使用 opportunityKey 作为 upsert 键，更新研究状态和最近复核时间。

这些记录不会经过普通交易确认卡，也不会触发基金 shares/currentValue 更新。市场机会状态 ENTERABLE 的含义是“可考虑首笔介入”，不是已买入。需核验机会状态约束时见 src/utils/ai/tools/handlers.js:L2657-L2792；完整工具入口及参数见 07_TOOL_CATALOG.json。

## 5. 现金与结算模型缺口

当前可见余额只有 settings.idleFunds。没有在途现金、申购确认中、赎回待到账、结算日期、冻结资金或银行转账实体。因此导入时不能把资金到账、交易计划或赎回估算写成已确认现金；应将 inTransit 状态标为 NOT_MODELED。

当前 app 也没有券商账户 ID、订单 ID、成交回报或外部交易状态。迁移后的交易应区分 APP_CONFIRMED（应用内用户确认）、USER_ENTERED（手工补录）、PLANNED（计划）、BROKER_CONFIRMED（仅在独立券商证据支持时）和 UNKNOWN。

## 6. 日期与估值解释

ActionCard、FundEditor 的默认日期以及 AI 交易 handler 的默认日期使用 ISO UTC 日期截断，而不是本地日历日期。当前审计环境标为 Asia/Tokyo；当地 00:00–08:59 期间 UTC 日期可能仍是前一天。源码：src/components/Chat/ActionCard.jsx:L6-L10；src/components/Fund/FundEditor.jsx:L11,L372；src/components/Chat/actionHandlers.js:L287,L382-L383。实际用户输入日期仍可覆盖默认值；本次未运行 UI 验证。


## 7. 主动机会发现与研究闭环（跨模块源码复核）

当前有效市场复核Prompt要求独立“今日新机会扫描”，即使机会池读取失败也要基于当日数据扫描，并把未保存候选与“无机会”区分（`src/utils/ai/prompts/system.js:311`）。这是模型指令，不是全市场自动穷举筛选引擎。

1. 先读当前备忘/持仓与`get_market_opportunities`，检视历史触发和失效条件；用市场许可、趋势、广度、成交、估值、事件及机会成本提出研究方向，方向可以不是现有持仓。
2. `search_fund_products`以Serper/Exa检索最多5个基金代码线索与来源URL；缺key/无结果只DATA_GAP，不凭模型记忆补基金。源：`src/utils/ai/tools/handlers.js:1606`。
3. 固定核验链路为“方向→候选代码→一次批量资料→最多3只候选的原始历史/风险→一次基础横向比较”。代码、名称、类型必须被基金资料核验，搜索文字不算证明。源：`src/utils/ai/prompts/system.js:312`；批量`handlers.js:562`；历史`:648`；风险`:2797`。这些是当前产品预算/提示规则，未来LLM可按研究需求调整，不必继承固定次数。
4. `get_fund_comparison`接受2–5只，从返回fd_code核对身份，比较NAV/日期、历史收益、排名、经理、类型、风险、费率和规模，并计算同日收益相关性（`src/utils/ai/tools/handlers.js:700`）。管理费为类别硬编码近似（`:726`），不是合同事实；相关性非底层持仓重叠。与现仓风格/集中度的综合取舍仍由LLM推理，无完整证券穿透优化器。
5. 将合格方向写THEME/WATCHING；已核验基金可按WATCHING→ARMED→ENTERABLE研究推进，亦可INVALIDATED/DISMISSED。BLOCK/DEFENSIVE不能ENTERABLE，ENTERABLE须具体基金。程序验证字段/许可，但不独立证明曾完成全部来源核验链；机会记录source-read引用门比市场复核宽，见05。源：`src/utils/ai/tools/handlers.js:2739`。
6. 机会写入是研究状态upsert，不自动创建持仓或普通待办。用户在ENTERABLE后明确要求执行提醒才创建对应待办并确认；真实交易仍要用户明确要求及动作卡确认。源：`src/utils/ai/prompts/system.js:313`。
7. 入场、确认、失效、节奏与金额常为文本计划；没有自动到期/自动解冻/完整在途资金，不能假定触发就已成交。每次触发应重读数据、旧许可、费用、现金和反证；资金金额能力受idleFunds单值限制。
8. `get_recent_scores`读取正式复核、对比previousPermission/changeReason，并按可得K线计算7/20交易日结果；未来结果剥离出历史决策证据，避免前视污染。结果当前可读时计算，未必存回不可变档案。源：`src/utils/ai/tools/handlers.js:2548,2607`。

迁移建议：保留自主发现/反证/基金核验/机会成本/到期复盘，取消强制次数与固定评分；增加显式expiry、来源证据链、版本化计划、未成交占用与到账状态。程序不将模型计划变成真实账本事实。
