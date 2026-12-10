# 17 用户投资约束与来源等级

## 本轮用户明确确认的权限与研究原则

来源为本次任务第12节，authority=`USER_EXPLICIT_CURRENT_REQUEST`。以下是已确认的迁移原则，**不包含具体风险比例、金额或收益目标的确认**：

- 用户控制投资目标及风险硬边界；真实交易由用户决定。
- Agent可以自主研究、提出和跟踪投资计划、发现非持仓机会，但不得自行虚构或修改真实交易、账本事实或风险偏好。
- 客观计算由确定性程序承担；LLM自主选择研究方向、数据需求、方法、指标权重及决策逻辑。
- 不强制继承固定百分制、固定因子权重、机械决策树或固定买卖矩阵；历史经验保留为可选研究知识。
- 保留证据审查、反证、风险校验和事后复盘，重要结论必须可追溯、可验证、可复盘。

12%上限、默认目标金额/日期/年化率、单基金限额、最大回撤容忍、资金到账安排等数值与具体条件，仍需按下文逐条确认，不能从这些原则推定。

## 可从代码确认的字段

本次没有读取用户 Firestore 文档，因此只能说明应用支持保存什么、默认填什么，不能声称用户已经设定或确认了具体值。

| 字段/内容 | 代码行为 | 可否认定为用户确认的个人约束 |
|---|---|---|
| settings.targetAmount | 默认 100000；设置页可编辑并防抖保存。财富目标函数按累计收益目标解释。 | 仅在读取到用户设置后可视为用户输入；默认值不是确认。 |
| settings.targetDate | 默认 2030-12-31；设置页可编辑并保存。 | 同上。 |
| settings.targetAnnualRate | 默认 5；作为目标年化率比较参数。 | 同上。 |
| settings.idleFunds | 默认 0；允许手动输入，AI 买卖流程在该字段存在时增减。 | 只能说明应用记录的现金单值；没有来源核验或在途资金状态。 |
| funds.assetAllocation | 每只基金表单有 stock/bond/cash/fund/other 配置值；System Prompt 把它描述成用户手填的真实配置。 | 是应用记录的用户输入字段，但没有券商/基金持仓穿透证据或单字段确认标记。 |
| funds.redemptionFees | 表单支持赎回费率档位。 | 可由用户录入；没有来源文件或费率核对时间。 |
| ai_memos/GLOBAL_CONSTITUTION | 可以写入一段财富原则文本，之后注入 AI 上下文。 | 当前文档可能为空；源码不含数据库实例，因此是否存在及是否仍有效均未知。 |

设置默认值和保存路径：src/hooks/useThemeSettings.js:L7-L16,L96-L124；src/App.jsx:L546-L599。资产配置文案：src/components/Fund/FundEditor.jsx:L25-L27,L286-L307；src/utils/ai/prompts/system.js:L60-L63。目标计算：src/utils/wealthGoal.js:L122-L193；src/hooks/useFundMetrics.js:L196-L210。

## 源码默认与 Prompt 假设

必须与用户明确约束分开记录：

1. useThemeSettings.js 中的金额、日期、收益率和 idleFunds 是应用默认值；Firebase 设置会 merge 覆盖它们，但未读取 Firebase 实际值。
2. src/utils/ai/market-policy.js:L573-L590 的策略文字直接把“用户是稳健投资者、债券为核心、权益风险资产上限为 12%”写进产品政策。它是源码中的固定 Prompt/策略假设；没有用户来源引用、每用户字段或确认记录支持把它当成用户亲自确认的约束。
3. src/utils/ai/prompts/system.js:L60-L63 也规定如何解释 assetAllocation；这是应用对已录入字段的解释规则，不是券商实盘验证。
4. context-manager.js 在没有 GLOBAL_CONSTITUTION 记录时明确提示“暂无，请询问用户”，见 L229-L234。这证明应用允许该记忆缺失，不能因为 Prompt 中有风险政策就推断个人已同意。

## 迁移和导入建议

- 把每条约束连同 sourceAuthority、confirmationStatus、sourceRef、validFrom、validUntil 一起保存。来源区分 USER_EXPLICIT、USER_CONFIRMED_MEMORY、APP_SETTING、APP_DEFAULT、PROMPT_POLICY、DERIVED、UNKNOWN。
- 源 memo 缺少明确确认字段时迁移为 UNKNOWN 或 UNCONFIRMED；若需要作为当前个人规则，应让用户逐条复核。
- 把目标金额按源码语义映射为累计收益目标，不改名成目标资产净值；日期、收益率和已用现金分别保存。
- 把权益上限、风险标签和策略话术作为 application_policy 版本化，不要与 user_constraints 合并。
- 将 idleFunds 标为用户记录的当前可用现金，外部未核验；在途现金标记 NOT_MODELED。不要从基金资产配置中的 cash 比例推算账户现金余额。
- 所有迁移条目需保留原始来源引用，且不能因当前持仓或市场复核结果推断用户风险承受能力。

模板只含空数组和明确未采集标记，见 20_ASSET_IMPORT_TEMPLATE.json；推荐约束结构见 10_ENTITY_SCHEMAS.json 的 migrationConstraint 与 migrationUserConstraints。
