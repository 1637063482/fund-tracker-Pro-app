# 历史技术验收材料（非本次验证）

来源：`artifacts/fund-tracker-pro-strategy-2026-08-26/source-notes.md`。仅技术审计/验收上下文；日期和代码终点属于历史，不能当作当前结果。URL、凭据式值与邮箱已遮蔽。

# Fund Tracker Pro 综合审计报告：证据与复核笔记

## 审计范围

- 初始父任务固定终点：`3f1300839ac35a2da200d70af976307373ffeecd`（2026-08-25）。
- 最终交付终点：`e8a180b222a2c29f00ffdb951efbc501b73c7808`（2026-08-26）。
- 共同基点：`d321069f120c320bdef7c41acc45d5513b2b74e7`。
- 最终范围：`d321069...e8a180b`，200 个提交、246 个变更文件、66,636 行新增、4,456 行删除。
- 本地 Git 对象库：326 个可达提交、3 条根历史。
- 最终分支：`feat/llm-data-audit-remediation`；生成报告前工作区干净，`git diff --check` 无输出。

## 中断任务恢复

- 父任务 `01a03c0e-5c4e-7951-b94d-6895dd472783` 因网络响应体解码失败中断，状态为 `systemError`。
- 三个只读子任务均已自然完成：提交史与产品演进、LLM 决策架构、数据归档与基础设施。
- 父任务在宣布开始落地 HTML 后中断；工作区和可视化目录中没有 2026-08-26 的半成品报告可继续编辑。
- 父任务初始终点之后新增三项修复：`70d8546` 聚合投资对话证据缺口；`ff1b882` 恢复损坏回答合同正文；`e8a180b` 补全市场决策分析结构。

## 当前代码事实

- `src/utils/ai/tools-definitions.js` 注册 27 个工具；README 仍写 26，DEVELOPMENT/AGENTS 项目说明仍写 23，文档存在数量漂移。
- 市场决策分析使用只读工具白名单，并在 Provider 端和运行时双重拦截写工具；最终正文要求五个完整区块，缺失时只允许一次受控补全。
- 普通对话仍支持记账、待办、战略备忘录、正式市场复核和市场机会卡片；用户确认后才写入持久层。
- 回答证据合同、工具调用 ID、证据状态、恢复与遥测已形成较完整基础，但非 READY 证据相关的精确金额正文仍按当前产品决策保留可见，只在结构化合同中降级。
- 记账工具 schema/handler 不携带读取证据引用，而 pipeline 对 ledger 动作要求已声明证据，存在动作闭环不一致。
- `handleLedgerTransaction` 在净值抓取失败时仍以 `currentNav = 1` 继续；交易记录未持久化 fee，属于现实财务数据完整性风险。
- 当前后验只以上证指数计算 T+7/T+20 收益与最大逆向回撤；没有基金建议级 T+5/T+60、Alpha、费率归因、胜率、校准误差或自我反思更新。
- `ai_analysis_reports` 只保存报告文本和生成时间，不是结构化决策账本或长期知识图谱。
- Archive V2 有六个数据域、13 个市场资产、版本生命周期、质量门和只读历史 reader；当前是手工收盘后采集，没有自动采集、目标日回补或统一时序仓。
- LLM 历史 reader 重点接通成交额/VR，尚未把完整历史 K 线、分时、行业流、新闻、估值、债券、跨资产序列统一开放给决策查询。
- `src/worker.js` 与 `src/my-cors-proxy.js` 是两个独立部署边界；前者使用 KV 做同步/巡检，后者提供代理与量化数据路由，均不能由本地构建推断为已部署。
- Firestore Web SDK 保存持仓、设置、备忘录、待办、复核、报告和归档；规则按用户 UID 隔离。生产 Rules 与真实数据写入未在本轮验证。

## 最终 HEAD 自动化验证（2026-08-26）

- `rtk npx vitest run src/test --exclude src/test/firestoreRules.emulator.test.js --no-file-parallelism --maxWorkers=1`：117 个测试文件通过；873 项通过、1 项跳过；退出码 0。
- `rtk npm run build`：应用生产构建通过；退出码 0。Vite 提示主包与 xlsx 包较大，这是性能提示，不是构建失败。
- `rtk npm run build:worker`：Worker 构建通过；退出码 0。
- `rtk npm run lint:llm`：基线回归门和增量行门通过；46 个变更文件新增行 ESLint 错误为 0；退出码 0。
- `rtk git diff --check`：通过，无输出。
- `rtk npm run test:firestore:rules:emulator`：连续两次在断言前失败。Firestore Emulator 的 Java/Netty 初始化报 `failed to create a child event loop` / `Unable to establish loopback connection`。这是本轮基础设施启动失败；此前父任务保存的 7/7 结果不能冒充本轮重新验证。

## 证据解释规则

- 自动化测试与构建只证明当前源码在本地自动化边界内通过。
- 本地浏览器验收不等于真实 Provider、生产 Firebase、生产 Worker/代理或部署验收。
- 报告中的“已实现”仅表示代码路径存在并有相应本地证据；“生产可用”必须有真实账户、真实 Provider、生产 Rules、部署版本和浏览器观测证据。
- 任何投资建议必须被视为决策支持，不是自动交易授权。

## 图表地图

- 报告区段：当前能力成熟度。
- 分析问题：九个审计能力域分别处于已成形、部分闭环、早期、本地可构建或明确非目标的哪一层。
- 图表：单序列分类柱状图；`status` 为分类轴，`count` 为能力域数量。
- 结论：只有两个能力域达到“已成形”，其余主要集中在部分闭环和早期阶段；自动交易被明确排除，不视为缺陷。
- 配色：单根蓝色系，由共享报告渲染器负责；不使用颜色表达额外维度。
- QA：由 portable report delivery 在桌面与窄屏最终上下文中检查。

## 报告交付 QA

- Portable report delivery：`validation=passed`、`package=passed`、`verification=structural_only`。
- 交付物包含 31 个内容区块、1 个原生图表、1 个 HTML 架构块、4 张指标卡和 9 张表格。
- 打包器未找到已安装的 Chromium headless-shell，因此没有执行桌面/窄屏浏览器烟测、来源弹窗交互或视口溢出检查。
- Codex 内置浏览器的安全策略拒绝直接访问本地 `file://` 报告；未使用 localhost、其他浏览器或 CDP 绕过。
