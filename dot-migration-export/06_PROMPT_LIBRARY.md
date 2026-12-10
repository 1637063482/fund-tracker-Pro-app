# 提示词与模板清单

## 提取方式

提示词原文与代码模板保存在 `prompts/active/`、`prompts/legacy/`。生成器调用当前 prompt builder 导出最终静态文本，并保存 builder 源文件和 UI 中的内联片段；不以本说明中的概括替代原文。动态 portfolio wrapper 含当轮日期、市场快照、组合、备忘、待办及用户原文，不导出任何用户状态值，只保存模板源代码。

`prompts/active/source/` 是本次审计读取的源码副本；`prompts/active/source/ui-file-prompt-fragments.md` 包含 OCR、巡检触发、雷达开关、OCR 确认拼接及雷达状态覆盖的精确源码片段。导出不含 API Key。OCR 来源文件中 fallback key 所在行未被复制；只提取提示词附近的行。

## 有效运行提示词

| 内容 | 类型与运行条件 | 原文/源码文件 |
|---|---|---|
| 普通聊天静态 system | 按 builder 固定顺序拼接不确定性框架、provider 输出规则、量化数据规则、核心系统、工具技能库、市场复核系统；末尾含当前 CIO 权限政策。DeepSeek 使用独立 Markdown 输出规则，其它 provider 使用完整 answer contract 规则。 | [`prompts/active/system-openai.txt`](prompts/active/system-openai.txt)、[`prompts/active/system-deepseek.txt`](prompts/active/system-deepseek.txt)；源 `system.js:452-474` |
| 动态状态 wrapper | **模板/构造器，不是固定全文本**；每轮注入状态、时效、当前市场证据与用户请求。 | [`prompts/active/source/wrapper.js`](prompts/active/source/wrapper.js)；`wrapper.js:20-88`; `orchestrator.js:545-553` |
| 工具能力通知 | **运行时生成短文本**；依当前 provider、搜索开关、model 和 key 决定报告哪些工具可用。 | 完整builder已归档于`prompts/runtime-source/tools/registry.js`；原实现见 `src/utils/ai/tools/registry.js:97-104`，示例输出逐场景保存在 `07_TOOL_CATALOG.json`。 |
| 单基金分析 system | **字面量 system 文本**，由 `analyzeFundWithAI` 传入；只根据预置快照分析，不开放联网或函数工具。 | [`prompts/active/analysis-system-fund.txt`](prompts/active/analysis-system-fund.txt)；源码 `core.js:61-80` |
| 组合分析 system | **字面量 system 文本**，由 `analyzePortfolioWithAI` 传入；工具权限与单基金分析相同。 | [`prompts/active/analysis-system-portfolio.txt`](prompts/active/analysis-system-portfolio.txt)；源码 `core.js:83-102` |
| 分析正文 | `prompts/analysis.js` 的 builder 根据固定量化快照、基金/组合数据生成动态用户正文；不是每次都相同的字面量。 | [`prompts/active/source/analysis.js`](prompts/active/source/analysis.js) |
| 周五巡检请求 | `buildInspectionPrompt()` 的返回值作为用户请求，不是额外 system 层。 | [`prompts/active/inspection-user-prompt.txt`](prompts/active/inspection-user-prompt.txt)；源码 `inspection.js`、`PortfolioChat.jsx:402-423` |
| OCR 文件抽取 | `fileParser.js` 中的 Gemini prompt 字面量；仅在文件解析路径调用。确认后的 OCR 内容会被包装为证据并并入二次聊天请求。 | 精确源码片段见 [`prompts/active/source/ui-file-prompt-fragments.md`](prompts/active/source/ui-file-prompt-fragments.md)；源码 `fileParser.js:52-69`, `actionHandlers.js:134-162`, `context-manager.js:69-98` |
| 市场复核快照补存 | **条件性 completion 模板**：正文已完成但没有可用评分快照时，追加一次工具专用请求，只允许 `store_scoring_snapshot`。 | [`prompts/active/market-review-snapshot-completion-template.txt`](prompts/active/market-review-snapshot-completion-template.txt)；builder `market-decision-mode.js:102-121`; 调用 `chat-pipeline.js:843-934` |
| 大盘雷达标记/覆盖 | UI 依据雷达开关传入 `FETCH_NOW` 或按需查询字符串；编排器还附加权威雷达状态覆盖。它们是代码模板/字符串片段，不是静态 system 常量。 | 精确片段见 [`prompts/active/source/ui-file-prompt-fragments.md`](prompts/active/source/ui-file-prompt-fragments.md)；`PortfolioChat.jsx:935-942`; `orchestrator.js:534-542` |

## 已保留但不进入当前主路径的提示词

| 提示词 | 现状 | 原文文件与证据 |
|---|---|---|
| 旧权益/固收打分大提示词 | 源码常量明确标为迁移审计用途，不得加入运行时 system。 | [`prompts/legacy/system-scoring.txt`](prompts/legacy/system-scoring.txt)；`prompts/active/source/system.js` 中 `LEGACY_SCORING_SYSTEM`，`system.js:77-80` |
| 旧批量巡检流程 | 同样标为历史常量，不进入静态 prompt builder；当前周五巡检走独立 `inspection.js`。 | [`prompts/legacy/system-inspection-routine.txt`](prompts/legacy/system-inspection-routine.txt)；`system.js:225-228` |
| `MARKET_DECISION_ANALYSIS_SYSTEM` | 兼容提示，静态 builder 不拼接；当前 router 的 `isMarketDecisionAnalysis()` 恒 false、mode 恒 `FULL_REVIEW`，故主请求路径不可达。仅保留公开 builder。 | [`prompts/legacy/system-market-decision.txt`](prompts/legacy/system-market-decision.txt)；`system.js:414-474`; `context-router.js:20-35` |
| 旧市场决策完整度补全模板 | 对应已弃用的旧 Market Decision mode。当前主分支使用的是单独的评分快照补存模板，不使用它。 | [`prompts/legacy/market-decision-completion-template.txt`](prompts/legacy/market-decision-completion-template.txt)；`market-decision-mode.js:90-100`; router 同上 |
| `prompts/modules.js` 旧 re-export | `buildSkillLibraryPrompt` / `buildScoringSystemPrompt` 仅为空/弃用兼容导出；当前完整 system 文本已在 `system.js` 内拼装。 | [`prompts/active/source/modules.js`](prompts/active/source/modules.js); `prompts/modules.js`; `system.js:452-474` |

## 静态文本构造顺序与动态注入

有效普通聊天 system 的源码顺序为：不确定性框架 → provider 输出规则 → 量化数据规则 → 核心系统 → 工具技能库 → 市场复核系统（其中插入 `CIO_RISK_POLICY_PROMPT`）。主编排器再拼接本轮工具能力通知；随后单独构建动态状态 wrapper。OpenAI 兼容请求把 system、历史、wrapper 放进消息序列；Gemini 把 systemInstruction 与 contents 分开。参考 `prompts/system.js:8-78, 261-312, 452-474`; `orchestrator.js:451-553`; `adapters/openai.js:283-333`; `adapters/gemini.js:37-112`。

`prompts/active/system-openai.txt` 与 `system-deepseek.txt` 是 builder 当前实际返回的静态原文快照；`prompts/active/source/system.js` 和 `market-policy.js` 保留拼装来源。静态文本中保留有市场权限的规范化边界；当前旧 F1–F4 大提示词并没有被静态 builder 引入。当前市场权限 prompt 字面量在 `market-policy.js:569-599`，模型输出再由规范化函数限制在策略上限内（`market-policy.js:487-557`）。

## 历史可得性与限制

历史来源仅包括当前工作树 `DEVELOPMENT.md` 的版本记录/ADR 及源码仍存在的 legacy 常量。`DEVELOPMENT.md` 中 v1.5.x/v1.7.x 架构说明能说明历史设计意图，但不能证明当时具体生效的构建产物；本次没有扫描 Git 提交、远端分支或外部备份。详见 `DEVELOPMENT.md:101-126, 214-223, 249-266, 318-339` 与 `05_AI_RUNTIME_ARCHITECTURE.md`。

## 精确原文目录

- 有效普通 system：`prompts/active/system-openai.txt`、`system-deepseek.txt`
- 单基/组合 system：`analysis-system-fund.txt`、`analysis-system-portfolio.txt`
- 动态 prompt builders：`prompts/active/source/`
- OCR、巡检调用与 UI 内联 prompt：`prompts/active/source/ui-file-prompt-fragments.md`
- 周五巡检请求：`inspection-user-prompt.txt`
- 当前条件性市场快照补存 prompt：`market-review-snapshot-completion-template.txt`
- 历史系统/模板：`prompts/legacy/`
- 完整工具 schema 原文及动态暴露场景：`07_TOOL_CATALOG.json`


## 主代理完整性补充：运行时通知与工具返回模板

`prompts/runtime-source/`补充保存registry能力通知、orchestrator/pipeline、OpenAI/Gemini序列化及所有handler条件结果文本原文。目录README与`prompts/manifest.json`说明源路径、hash、用途和遮蔽位置。它们是包含非Prompt代码的支持档案，不能把文件数当Prompt类型数。前表“registry尚未复制”的描述仅指原active/source目录；完整实现现在单独存放于runtime-source/tools/registry.js。

根目录生成/修补脚本亦经词法定位复核，未发现独立历史投资Prompt正文；`fix_aiparams.ps1`的prompt匹配仅为参数/UI脚本。未读私人备份、未遍历Git历史。
