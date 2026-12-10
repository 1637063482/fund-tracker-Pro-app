# FundTracker Pro → Dot 迁移知识包

本包审计当前本地工作区，包含审计开始时已有未提交修改，版本与文件指纹见`audit/baseline.json`。它是源码知识提取和迁移设计资料，不是原应用复刻、最终Dot Prompt、上线证明或真实资产导出。

## 推荐阅读顺序

1. 首先读`MASTER_CONTEXT.md`，获取业务目标、运行边界及关键风险。
2. 读`AUDIT_SUMMARY.md`确认版本、计数、覆盖和验证边界。
3. 按实际任务查阅下表；使用机器注册表和Schema时始终保留来源、质量状态、单位、时间及版本。
4. 移植算法先读04和`algorithms/README.md`。原实现缺陷明确保留作审计，不应无条件成为新系统的生产算法。
5. 制定新Agent行为前读08、16、17、18；历史评分阈值和代码默认偏好不能自动变成用户硬约束。

## 文件索引

|文件|用途|
|---|---|
|01_PROJECT_ARCHITECTURE.md|原系统架构、实际运行链路、代码/部署边界|
|02_FINANCIAL_DATA_SOURCES.md|金融数据来源、接口、解析、时点与回退手册|
|03_DATA_SOURCE_REGISTRY.json|机器可读数据源/接口注册表|
|04_QUANTITATIVE_METHODS.md|逐项公式、窗口、单位、缺失、限制与测试|
|05_AI_RUNTIME_ARCHITECTURE.md|编排、适配、工具循环、权限和上下文|
|06_PROMPT_LIBRARY.md|有效/历史Prompt原文档案与注入条件|
|07_TOOL_CATALOG.json|当前AI工具定义、参数和执行语义|
|08_SCORING_AND_DECISION_AUDIT.md|旧双核评分、新风险许可及逐项迁移建议|
|09_ASSET_AND_MEMORY_MODEL.md|账本、交易、备忘、机会、待办与历史实体|
|10_ENTITY_SCHEMAS.json|核心实体Schema，区分观察结构与建议结构|
|11_INVESTMENT_WORKFLOW.md|主动研究、候选核验、计划与复盘闭环|
|12_NEWS_AND_MACRO_RESEARCH.md|新闻/宏观来源、事件研究及扩展|
|13_DATA_QUALITY_AND_EVIDENCE.md|归档V2、证据、认证和质量合同|
|14_AUTOMATION_AND_REPORTING.md|Worker、轮询、Cron、报告与通知|
|15_BACKTEST_AND_REVIEW.md|研究脚本、已有结果、标签口径和实证边界|
|16_DOT_MIGRATION_ARCHITECTURE.md|新Agent分工、工具边界及迁移映射|
|17_USER_INVESTMENT_CONSTRAINTS.md|已确认、代码推定、待确认的约束|
|18_MIGRATION_GAP_ANALYSIS.md|未实现、未验证和迁移缺口|
|19_TRACEABILITY_MATRIX.csv|功能/数据/算法/工具与源码测试追溯|
|20_ASSET_IMPORT_TEMPLATE.json|脱敏资产及历史记录导入模板|
|21_EVIDENCE_RECOVERY_AND_TELEMETRY.md|证据恢复合同、运行遥测、持久化及权限边界|
|22_ARCHIVE_ENTITY_MODEL.md|归档V2的存储实体、版本、草稿和状态结构|
|23_HISTORICAL_AUDIT_CONTEXT.md|历史技术审计与当前源码的差异、脱敏历史正文|
|MASTER_CONTEXT.md|供全新LLM首先阅读的知识总纲|
|AUDIT_SUMMARY.md|本次实际范围、计数、结果及未完成事项|

`prompts/`按有效/历史分开存放，保留动态模板和原文边界。`algorithms/`提供可独立运行的JavaScript和Python副本与合成示例。`schemas/`含细分实体、计算方法及数据合同。`examples/`只允许合成/脱敏示例，不代表真实投资者资产或真实市场结果。

`audit/`保留基线、全内容词法入口索引、分模块审计回执、测试报告和导出交叉核验。词法扫描、语义审计、既有测试覆盖、本次执行测试、在线实测是五种不同证据，不应互相替代。来源行号相对原仓库根；本包可独立阅读，但源码路径指向原工作区。

## 使用边界

没有访问生产Firestore、读取私人备份、导出真实持仓/交易、触发真实交易、提交Git或推送远程。没有携带API Key、Token、密码或私人代理密钥；需要凭据的地方只记录名称和非敏感要求。保留完整原始材料时以脱敏为优先，脱敏范围记录在相应清单。

未检查全部第三方接口的当前在线性、实际部署及Dot宿主能力。历史Prompt指当前工作树保留的历史版本，未遍历每个Git历史提交。不得把研究统计结果解释为未来回报或用户已确认投资约束。

## 验证与打包

在原仓库运行`rtk proxy python dot-migration-export/audit/validate_export.py`可重做JSON、Schema、源码路径/行号、原文件哈希和敏感模式检查。算法命令见`algorithms/README.md`。ZIP由审计完成后的目录生成；文件清单和SHA-256见`audit/package-manifest.json`，ZIP摘要单独置于仓库根目录。
