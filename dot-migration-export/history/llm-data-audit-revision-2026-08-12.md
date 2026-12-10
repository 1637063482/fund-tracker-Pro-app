# 历史技术报告正文：Fund Tracker Pro LLM 数据审计修订基线（2026-08-12）

来源：`artifacts/llm-data-audit-revision-2026-08-12/artifact.json`，原文件SHA-256 `53f9d48850b8f241a17fd46e174302ac4cf0d18955bc54e1d9452fa57d14523c`。此处仅摘录manifest的Markdown正文；snapshot.datasets、HTML渲染、表格数据和sources载荷未导出。**历史陈述不等于当前工作区事实或本次测试结果。**URL、凭据式值与邮箱均遮蔽。

# Fund Tracker Pro LLM 数据审计修订基线（2026-08-12）

## 结论：旧报告主干方向可信，但统计、运行模式和实施顺序必须修订

当前工作基线为 **23 项审计发现**：`20 CONFIRMED_CODE_DEFECTS`、`2 PENDING_DECISION_OR_EXTERNAL_EVIDENCE`、`1 ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE`。这不是最终封顶数量，而是 `HEAD=d321069` 的可复核快照。

新增确认两个确定性故障：Gemini 同轮同名工具会按名称回取最后一次结果；单基/组合一键分析调用不存在的 `adapter.sendMessage`，在前置抓取成功后必然失败。原 Ground Truth/精确交易指令仍是 P0 级代码缺陷，但当前被 dispatch 故障阻断，状态记为 `LATENT_P0_BLOCKED_BY_RUNTIME_FAILURE`。

## 23 项发现必须按状态分类，而不是全部称为缺陷

20 项已有直接代码证据；目标金额语义和北向字段语义需要产品或外部证据；Archive V2 未接入 LLM 是待所有者接受的架构边界。

## 输入快照与可复现元数据

8.9 artifact 当前内容和哈希已不同于此前恢复记录，因此只能称为重建/修订的历史快照。下表记录本次修订前的输入哈希、Git 基线和 dirty paths；生成产物自身不反向计入该快照。

## 两个新增运行时缺陷改变了修复优先级

一键分析不是单纯的 Prompt 风险：当前请求根本不能到达 provider。Gemini 工具回灌也不能按工具名修补，必须按每次调用的唯一 identity 关联。两者都需要独立测试、修复和追踪编号。

## 23 项发现的修订状态

`CONFIRMED` 表示当前代码直接证明；`PENDING` 表示实现风险存在但结论依赖产品语义或接口字典；`BOUNDARY_PENDING_ACCEPTANCE` 表示当前架构事实成立，但是否长期接受需要所有者决定。

## 整改必须先止血，再分批恢复能力

Batch 0 先用部署功能开关禁用“重新生成”，保留历史缓存查看；dispatch、四类 provider、Prompt 安全合同和集成测试全部完成前，中间提交不得重新开放入口。所谓原子修复是同一次部署原子生效，不要求单个 Git commit。新债券、波动率、公告和持仓穿透属于独立数据产品 RFC，不阻塞本轮安全整改。

## 方法与验证边界

本次沿真实入口、orchestrator、adapter、pipeline、ToolRegistry、handler、市场快照和 Archive V2 路径进行静态调用链复核；复用了当前通过的 10 文件/58 测试证据，并复现 scoped ESLint 基线为 54 errors / 0 warnings。没有调用生产 DeepSeek/Gemini、外部行情或 Firestore，因此生产可用性仍需单独验收。Build 成功不证明动态 adapter 接口存在，也不证明算法或真实接口正确。

## 限制与未决事项

- 目标金额语义未获所有者确认。
- 北向 f136-f140 缺可核验字段字典/真实样本合同。
- Archive V2 的宏观 `publishedAt/effectiveAvailableAt` 当前均等于首次抓取时间，版本级 `publishedAt` 又等于 `capturedAt`，不满足严格时间旅行。
- HTML 为自包含结构，但本环境没有 Chromium，因此只有结构验证，未完成浏览器视觉、交互和来源弹窗验证。
- 发现数量是当前 HEAD 的工作基线，不代表审计已穷尽所有故障。

## 下一步

按拆分后的 Batch 0～5 独立计划执行。首先完成入口禁用；随后在功能开关保持关闭的条件下修复 single-shot dispatch 与安全 Prompt。每个批次独立验收，不把新数据源 RFC 混入本轮收口。最终重新审计时记录输入哈希、HEAD、dirty paths、测试命令、ESLint 差异门禁和浏览器验证状态。

## 仍需所有者决定

1. `targetAmount` 是目标总资产还是目标累计盈利？
2. Archive V2 长期不接入 LLM 是否被接受，还是进入按需只读查询设计？
3. 北向数据是否有可保存的字段字典和真实响应样本？
