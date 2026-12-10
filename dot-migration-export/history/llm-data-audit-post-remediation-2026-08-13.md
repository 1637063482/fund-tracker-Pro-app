# 历史技术报告正文：Fund Tracker Pro LLM 数据整改再审计（2026-08-13）

来源：`artifacts/llm-data-audit-post-remediation-2026-08-13/artifact.json`，原文件SHA-256 `87ccae1ab913604f257eb95c26772ada47bff67caee186e4eb46541b6797fc3c`。此处仅摘录manifest的Markdown正文；snapshot.datasets、HTML渲染、表格数据和sources载荷未导出。**历史陈述不等于当前工作区事实或本次测试结果。**URL、凭据式值与邮箱均遮蔽。

# Fund Tracker Pro LLM 数据整改再审计（2026-08-13）

## 结论：代码层已安全收口，但尚不能部署启用一键分析

23 项发现的分类仍为 **20 项已确认代码缺陷、2 项待决策/外部证据、1 项待接受架构边界**。20 项代码缺陷均已在代码边界关闭或安全禁用；全量 **84 files / 439 tests**、生产构建以及两类 LLM ESLint 差异门禁通过。

这不等于完整能力或生产可用性已验收：一键分析开关继续关闭，真实 Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容调用、浏览器交互、Firestore 和部署均未执行。Batch 4 只能称为安全子集完成，不能称完整 exit gate 通过。

## 20 项代码风险已被隔离，3 项决策边界仍保持显式未完成

“代码关闭”包括修正确定性算法和 fail-closed/禁用不可靠能力。它不代表真实信用利差、VIX、VR、北向字段或 POC/VA 数据产品已经恢复。

## 口径、范围与比较基准

审计粒度是 2026-08-12 修订基线中的 23 条独立发现；比较基准为 `d321069`，本次审计对象为生成产物前的已提交 HEAD。状态以代码可达性、evidence 合同、自动化门禁和真实运行验收四层分别判断，避免用 build 成功替代运行时证据。

## 23 项发现均有可追踪处置，但只有代码层可以宣布收口

每行保留原始分类，并增加修复提交、自动化证据和残余风险。`SAFE_DISABLED` 与 `SAFE_DEGRADED` 是安全结果，不是能力完成。

## Batch 0-3 已完成，Batch 4 是安全子集，Batch 5 等待真实运行证据

并行执行没有改变依赖边界：功能开关始终关闭；决策项没有被实现线程代替；Batch 4 的来源增强和 Archive 历史工程不阻塞 fail-closed 安全收口。

## 自动化门禁全部通过；全仓 lint 仍是明确记录的旧基线

Vitest、Vite、file+rule 和 diff-aware 四个本批门禁已通过。全仓 ESLint 的 492 errors / 8 warnings 没有被包装成成功；本批用固定基线防止新增错误，也禁止用修复旧错误抵消新错误。

## 三项所有者/外部证据决定能力是否可以继续恢复

DEC-01 决定目标金额计算语义；DEC-02 决定北向字段能否使用；DEC-03 同时决定 VR 历史源和 Archive V2 边界。没有证据时，运行时保持 MISSING 或现状，不猜测。

## 方法：沿真实注入链路复核，并把证据按可用层级分开

复核覆盖 UI 入口、Context/Wrapper、orchestrator、四类 adapter、chat pipeline、ToolRegistry/channel、handler、市场快照和 EvidenceEnvelope。定向评审发现先通过反例测试关闭，再运行完整 84 文件测试、生产构建和两种 ESLint 差异门禁。

本报告没有绘制状态图：23 条是小规模离散审计记录，精确表格能保留 `CLOSED`、`SAFE_DISABLED`、`PENDING` 和残余风险的差异，聚合图反而容易造成“20 项能力已恢复”的误读。

## 限制：报告可用于继续验收，不能作为生产启用证明

- 未调用真实 Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容 API。
- 未验证浏览器中的附件、取消、缓存、同名工具、暗色/窄屏和一键分析交互。
- 未写入测试 Firestore，未部署，未推送，也未开启重新生成开关。
- VR、北向、Archive V2、真实信用利差/VIX/公告/基金持仓仍受决策或新数据产品约束。
- 8.9 文件仅称重建/修订历史快照；输入 SHA-256 已记录，不称不可变原件。
- 23 是当前 HEAD 的工作基线，不是审计最终封顶数量。

## 下一步：先完成真实验收，再决定是否原子开启

1. 用专用测试账户执行四 Provider 矩阵，保存模型、配置、SHA、时间和脱敏响应。
2. 在隔离环境临时开启开关，完成单基/组合、取消、缓存、附件和同名工具浏览器验收。
3. 由所有者关闭 DEC-01/02/03；未关闭的能力继续 MISSING/禁用。
4. 只有同一候选部署通过自动化与真实验收，才允许原子启用重新生成；任一失败都保持 OFF。

## 仍需回答的问题

- `targetAmount` 是目标总资产还是目标累计盈利？
- 北向字段是否有可保存的官方字典和真实对照样本？
- VR 选择旧快照补生命周期合同，还是批准 Archive V2 按需只读接入？
- 谁负责真实 Provider、Firestore、浏览器和候选部署的最终签字？
