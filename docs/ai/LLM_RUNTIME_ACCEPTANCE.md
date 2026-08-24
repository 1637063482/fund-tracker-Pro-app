# LLM 真实运行验收清单

## 2026-08-21 当前增量基线（以本节为准）

本次业务审计对象为 `92fe8ddc1290afec0550cb0d927bd93dd1ba2739`。该提交将 `/api/sync`、`/api/bond-credit-spreads`、`/api/market-microstructure` 统一到同一个 `src/worker.js` Worker 根 URL，并增加同一入口的鉴权/路由拓扑测试。

当前自动化结果：全量串行 Vitest **101 files / 629 tests（628 passed / 1 skipped / 0 failed）**；生产构建 **1873 modules**；LLM file+rule regression **PASS（6 files / 14 errors / 0 warnings / newFiles=11）**；LLM diff-aware **PASS（39 changed files / 0 added-line errors）**；全仓 ESLint 仍为既有基线 **478 errors / 8 warnings**。

Worker 线上部署、Cloudflare secret/KV/Cron、Firestore rules 与测试账户、真实 Gemini/DeepSeek/OpenAI/SiliconFlow、浏览器交互、CCDC/Cboe 许可仍为 `PENDING`；本地拓扑测试不等于线上 Worker 已部署。`VITE_ENABLE_AI_ANALYSIS_REGENERATION` 继续保持 `OFF`。

## 当前状态

状态：`PENDING_RUNTIME_ACCEPTANCE`

本文件是部署前手工/真实服务验收合同，不是自动化测试通过证明。当前审计对象（生成报告前的业务提交）为 `92fe8dd`（完整 SHA：`92fe8ddc1290afec0550cb0d927bd93dd1ba2739`；该提交统一 `/api/sync`、`/api/bond-credit-spreads`、`/api/market-microstructure` Worker 路由并增加拓扑/鉴权测试），前序 `eec6693` 补齐历史 K 线非数值/负成交量的 fail-closed 校验；业务代码收口基线为 `9c77d6f`（完整 SHA：`9c77d6f96cfefd38a0a1147e53e5c9d384c42814`；`a161f9f` 接入北向官方活动度，`ba08366` 为随后 live 证据文档提交）。后续提交仅更新审计产物或验收合同，不构成业务代码漂移。`VITE_ENABLE_AI_ANALYSIS_REGENERATION` 必须保持关闭，直到本清单中一键分析的四 Provider、Prompt 安全合同和浏览器交互在同一次部署候选版本上全部通过。

## 固定记录字段

每次验收必须保存以下信息；响应内容仅保存脱敏片段，不保存 API Key、完整持仓金额、账户标识或附件原文。

| 字段 | 必填内容 |
|---|---|
| 验收时间 | ISO 8601，含时区 |
| 部署 SHA | 完整 Git SHA；必须与候选构建一致 |
| 运行表面 | 本地浏览器 / Preview / Android / 候选部署 |
| Provider / Model | Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容及精确模型名 |
| 网络与搜索配置 | 联网开关、内置搜索/外部搜索 Key 是否存在，不记录 Key 值 |
| 测试账户与数据集 | 使用脱敏 fixture 或专用测试账户；记录 fixture 版本 |
| 结果 | PASS / FAIL / BLOCKED，以及失败证据路径或脱敏摘要 |
| 验收人 | 人员或线程标识 |

## 自动化普通聊天运行时合同（无真实凭据）

当前 checkout 新增了一个从 `chatWithPortfolioAI` 公开入口运行的可重复验收单元：
`src/test/portfolioChatRuntimeAcceptance.test.js`。测试使用脱敏持仓 fixture、provider 响应 fixture 和仅在 Vitest `MODE=test` 下生效的 `testRuntimeDeps` 内部 seam；公开调用方传入的 `runtimeDeps` 会被忽略，不得替换生产行情快照、持久化或隔夜证据实现。该单元不会调用真实 AI、行情、Worker 或 Firestore 服务。

定向串行命令：

```text
rtk vitest run src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
```

结果：`16/16` 通过，覆盖四类 provider/tool-loop 与 radar/runtime-deps seam。

覆盖范围：

- Gemini、DeepSeek、SiliconFlow、自定义 OpenAI-compatible provider 各完成一次真实 `ToolRegistry`/handler 工具调用、结构化证据回灌和最终文本响应；
- 雷达开启时，结构化市场快照进入各 provider 的请求状态 wrapper；
- OpenAI-compatible 请求按 `tool_call_id` 回灌，Gemini 请求按 `functionResponse.id` 回灌，并核对证据 envelope 中的 call id；
- 真实 `get_fund_transaction_history` handler 返回 `MISSING`、真实 `get_market_microstructure` handler 返回 `DEGRADED` 时，终局状态为 `EVIDENCE_INCOMPLETE`，公开聊天结果不生成 `ACTION_REQUIRED`。

该自动化单元只证明当前代码在脱敏 fixture 下的调用链和状态传播；不证明真实 API 凭据、provider 额度/模型行为、真实行情与 Worker、测试 Firestore、浏览器交互、候选部署或网络/CORS 已通过验收。

## Provider 矩阵

| 场景 | Gemini | DeepSeek | OpenAI | SiliconFlow / 自定义 OpenAI 兼容 |
|---|---|---|---|---|
| 普通聊天，无工具 | PENDING | PENDING | PENDING | PENDING |
| 基础函数工具可见且可调用 | PENDING | PENDING | PENDING | PENDING |
| 联网关闭时搜索工具不可达 | PENDING | PENDING | PENDING | PENDING |
| 联网开启时仅暴露受支持搜索能力 | PENDING | PENDING | PENDING | PENDING |
| 同轮同名、不同参数工具调用正确关联 | PENDING | PENDING | PENDING | PENDING |
| 工具轮次达到上限时明确终止且正文不重复 | PENDING | PENDING | PENDING | PENDING |
| Abort 后无后续工具执行、无错误噪声回复 | PENDING | PENDING | PENDING | PENDING |
| MISSING/DEGRADED 证据不触发写动作或确定性建议 | PENDING | PENDING | PENDING | PENDING |
| 单基一键分析 single-shot | PENDING | PENDING | PENDING | PENDING |
| 组合一键分析 single-shot | PENDING | PENDING | PENDING | PENDING |

## 浏览器与业务流验收

- [ ] 功能开关关闭时，“重新生成”入口不可用，但已有缓存报告仍可查看。
- [ ] 开关临时仅在隔离验收环境打开；刷新页面、切换会话和切换 Provider 后状态符合预期。
- [ ] 单基与组合分析不会宣称输入是绝对 Ground Truth；缺行情、缺基准或陈旧数据时给出条件式/降级结论。
- [ ] 任何金额建议都显示依据、时点和缺口；证据不足时不输出精确申购/赎回金额。
- [ ] 普通聊天与 OCR 确认链都可以被停止；取消后不追加“连接大脑失败”等误导性错误消息。
- [ ] 上传多张图片/PDF 后，卡片确认、删除、切会话、重试之间内容不串线；页码不可得时明确显示不可得。
- [ ] 同一轮同名工具以不同参数调用时，UI 展示和模型后续回答都对应各自调用。
- [ ] 搜索来源 URL 可打开且与摘要对应；无 URL 的内容不被描述成已核验。
- [ ] 过期 NAV/行情仍保留来源，并明确 STALE/DEGRADED；未知 observedAt 不得显示 READY。
- [ ] 非 READY evidence 不能触发账本、备忘录、待办或其他 pending action。
- [ ] 手机窄屏、桌面宽屏、暗色/亮色下均无内容截断或不可操作按钮。

## 数据源与持久化验收

- [ ] 使用测试 Firestore 验证会话、缓存分析、备忘录、待办和账本动作；禁止使用真实不可恢复交易数据。
- [ ] 腾讯/新浪/天天/蛋卷至少各抽样一个成功、一个失败或超时路径，核对 source、observedAt、fetchedAt、状态传播。
- [ ] Cboe `VIX_History.csv` 仅作为 `VIX_DAILY_CLOSE` 官方每日收盘背景；无法证明具体收盘时刻时必须保留 `observedAt=null`、状态最多 `DEGRADED`、`licenseReview=PENDING`，不得称实时 VIX 或触发交易许可；真实源、Provider、浏览器、Firestore、Worker 部署和许可审查仍为 `PENDING`。
- [ ] CCDC 信用利差必须通过已配置并部署的 `/api/bond-credit-spreads` Worker；核对同日同期限 AAA 曲线、前一有效交易日方向、Bearer 鉴权、`observedAt/effectiveAvailableAt/staleAfter` 和许可审查记录；不得回退旧 `/api/bond-yields`。当前官方源 live 自动化测试为 `5/5`，但不等同于 Worker 部署或许可审查完成。
- [ ] 隔夜美股来源时间语义未被证实前，只能为 DEGRADED 且保留原始时间字符串；空/不可解析响应为 MISSING。
- [ ] VR 的真实 Firestore/Provider/浏览器正式收盘验收仍待；本地已通过 Archive V2 reader 与严格 VR 合同，`MISSING_HISTORY_CONTRACT` 仅保留为无 reader 合同或真实 reader 不可用的 fallback。
- [ ] 北向字段继续返回 `MISSING_UNVERIFIED_FIELD_SEMANTICS`，直到 DEC-02 所需字典和对照样本齐全。`b6de288` 记录的 [HKEX/SSE/SZSE 官方披露](https://www.hkex.com.hk/News/Market-Communications/2024/2404122news?sc_lang=en)确认北向实时买入/卖出/总成交额不再公开；DQB 是额度余额而非净流入；HKEX SH/SZ 收市日统计是需授权/付费候选。`a161f9f`/`9c77d6f` 接入并校正独立 `NORTHBOUND_DAILY_TURNOVER` 官方 SH/SZ 收市活动度背景，但来源观察时刻未证实，状态最多 `DEGRADED`，不得映射净流入、方向或交易许可；`ba08366` 只记录当前直连 live 验证环境。因此不能把 `f136-f140` 恢复为 READY，Worker/代理可达性、字段/时间样本和衍生使用许可仍待 owner/外部验收。
- [x] Archive V2 的 LLM 接入限定为按需只读 `TURNOVER.eligibleRecords`，不开放写入、发布、作废或迁移；真实 Firestore/Provider/部署验收仍待。

## Worker 三路由线上验收

- [ ] Cloudflare 部署入口使用仓库根目录 `src/worker.js`；前端 `cfWorkerUrl` 只填写该 Worker 根 URL，不再把 `src/my-cors-proxy.js` 作为第二入口。
- [ ] 同一根 URL 的 `GET /api/bond-credit-spreads` 和 `GET /api/market-microstructure` 均使用 `Authorization: Bearer <SYNC_SECRET>`；`POST /api/sync` 使用 JSON `syncSecret`。
- [ ] 未配置 secret、错误 Bearer、错误 `syncSecret` 分别得到预期的 `503/401/401`，且不会触发上游抓取或 KV 写入。
- [ ] 线上成功响应、Worker 部署 SHA、Cloudflare secret/KV/Cron 配置和日志证据已脱敏记录；否则三路由保持 `PENDING`，本地 `workerRouteTopology.test.js` 的 3/3 不能替代部署验收。

## 一键分析原子启用门

“原子”指同一次部署原子生效，不要求单个 Git commit。满足以下全部条件前不得把 `VITE_ENABLE_AI_ANALYSIS_REGENERATION` 设为启用：

1. 四类 Provider 的单基/组合 single-shot 均通过。
2. Prompt 安全合同和缺证降级均通过真实响应抽查。
3. 浏览器取消、缓存保留、错误渲染和附件隔离通过。
4. 部署 SHA 与验收 SHA 一致，自动化测试、构建和两类 ESLint 差异门禁均通过。
5. 验收记录已附脱敏响应、时间、配置和验收人。

若任一项失败，保持开关关闭；可以继续查看历史缓存，不重新生成。

## 当前未完成验收记录

截至本审计对象 `92fe8dd`（完整 SHA：`92fe8ddc1290afec0550cb0d927bd93dd1ba2739`；业务代码收口基线 `9c77d6f`），自动化侧全量串行 Vitest 为 **101 个测试文件 / 629 个测试（628 个通过 / 1 个跳过 / 0 个失败）**，生产构建为 1873 modules，LLM file+rule 回归门禁和 diff-aware 门禁均 PASS；新增统一 Worker 路由拓扑测试为 **1 file / 3 tests passed**；CCDC 官方源 live 测试仍为 **5/5**。Cboe VIX 仅作为 `VIX_DAILY_CLOSE` 每日收盘背景，保持 `observedAt=null`、`DEGRADED` 和 `licenseReview=PENDING`，不称实时 VIX 或触发交易许可；北向 `f136-f140` 继续 `MISSING_UNVERIFIED_FIELD_SEMANTICS`，`NORTHBOUND_DAILY_TURNOVER` 仅为缺来源观察时刻的 `DEGRADED` SH/SZ 收市活动度背景，不映射净流入、方向或许可。本线程仍没有调用生产/真实 Gemini、DeepSeek、OpenAI、SiliconFlow API，没有写测试 Firestore，没有启动浏览器完成应用交互，也没有完成候选版本或 CCDC Worker 部署、许可审查。因此真实四 Provider、浏览器、Firestore、Worker 部署和许可项目继续保持 `PENDING`，不能用 Vitest、Vite build、Worker 拓扑测试或官方源测试代替。
