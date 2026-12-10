# 审计验收协议与证据层级

本文件定义交叉检查方法；实际结果见`export-validation.json`、`coverage-report.json`、模块回执及`AUDIT_SUMMARY.md`，本文件本身不宣告全部通过。

|用户验收项|检查方法|可以证明什么 / 不能证明什么|
|---|---|---|
|主要数据采集入口覆盖|对照全库词法入口索引、03接口source_refs、采集脚本及Worker路径|可追到实现；不能证明接口今天在线或授权可用|
|所有AI工具覆盖|原始工具定义与07名称/Schema逐项比较，并看registry/channel/handler|区分注册、可调用、提案和写操作；不能把schema当权限执行器|
|Prompt及注入覆盖|对照prompts manifest、运行时组装顺序、inline动态提示与历史常量|原文和实际进入条件；不保证恢复已从工作树删除的每个旧版|
|计算算法覆盖|39项计算/研究方法索引、源代码锚点、测试与独立副本|公式和实现行为；不等于投资方法有效|
|核心实体覆盖|App/hooks/DAO/rules/handler写读路径与10/$defs、20模板|观察到的数据结构与生命周期；不等于已读取真实数据库|
|自动任务与通知覆盖|Worker scheduled/fetch、前端effect、交易日历与14|静态触发和任务行为；不证明线上Cron与通知订阅已启用|
|历史评分状态|System Prompt真实组装、legacy导出、market-policy与测试|确定当前上下文行为；工具名带scoring不等于仍百分制|
|功能可追溯|19矩阵及源码路径/行号有效性，父代理定向语义复核|路径检查不能单独证明描述准确，必须配合语义审查|
|文档与代码冲突|旧AGENTS/开发文档与当前入口、测试、特性开关对比|按当前代码报告；不自行改变旧业务|
|敏感信息|输出范围不含私备份/生产数据；关键凭据模式检查、代理URL遮蔽|降低泄漏风险；模式扫描不是对一切未知格式的数学证明|
|JSON结构|全部JSON parse；显式JSON Schema用本地jsonschema元验证；引用与模拟样例检查|Schema合法不等于生产数据全部满足，未查询生产数据|
|全新LLM可理解|MASTER_CONTEXT的业务目标、运行流、边界、迁移映射和文件指南|可理解/重建核心研究能力所需知识；部署和工具适配仍需实施|

## 不混淆五种证据

`LEXICAL_SCAN`是扫描发现；`SOURCE_REVIEW`是代码和调用链审查；`TEST_DEFINED`是仓内已有测试；`TEST_EXECUTED`是本次实际执行；`LIVE_VERIFIED`需要外部真实环境实测。本包没有把前四种标为第五种。

代码里的投资偏好和风险上限标记为`CODE_ENFORCED`或`CODE_INFERRED`，本轮用户明确提出的迁移/权限原则为`USER_CONFIRMED_THIS_TASK`；不存在独立确认记录的具体投资数值保持待确认。建议架构均为提案，不当作已实现功能。
