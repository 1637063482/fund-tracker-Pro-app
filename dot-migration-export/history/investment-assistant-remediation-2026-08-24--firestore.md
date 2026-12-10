# 历史技术验收材料（非本次验证）

来源：`artifacts/investment-assistant-remediation-2026-08-24/firestore.md`。仅技术审计/验收上下文；日期和代码终点属于历史，不能当作当前结果。URL、凭据式值与邮箱已遮蔽。

# Part 7B Firestore / Rules 验收

状态：`EMULATOR_ACCEPTED_LOG_SAFE / BLOCKED_EXTERNAL_ACCEPTANCE`

## 基线与首次复跑

- `b3bfdeeaca0a99365749414a64a9e7337ebd67e3` 的 Rules emulator 结果仍有效：专用测试 `1 file / 7 passed / 0 failed / 0 skipped`，Rules SHA-256 未变。
- 首次在父进程带 debug 开关的复跑暴露了启动日志风险：firebase-tools 会继承 debug 开关，并在 debug 日志中枚举子进程环境。报告、日志和测试 fixture 不记录实际值，统一称为 `UNRELATED_SECRET_LIKE_ENV_VALUE`。
- 本纠正只收口 emulator 测试启动边界，不改变 Rules 业务语义，不连接生产 Firebase，不使用真实账号、真实凭据或用户数据。

## 本地 Rules emulator 验收（2026-08-25）

- 本地 demo project：`demo-fund-tracker-pro`；Firestore emulator：`127.0.0.1:8088`；规则来源：`src/firestore.rules`。
- 固定工具：`@firebase/rules-unit-testing@3.0.1`（peer `firebase ^10.0.0`）、`firebase-tools@15.28.1`；运行环境 Node `v24.14.0`、Java `21.0.11`。
- 命令：`npm run test:firestore:rules:emulator`；package script 只调用 `scripts/test/run-firestore-rules-emulator.mjs`，由 wrapper 使用当前 Node 启动本地 firebase-tools CLI、固定 demo project、Firestore-only 和专用 Vitest 命令。
- wrapper 使用显式 allowlist：`PATH`（兼容 Windows `Path`）、`SystemRoot`、`ComSpec`、`PATHEXT`、`TEMP`、`TMP`、`TMPDIR`、`USERPROFILE`、`HOME`、`APPDATA`、`LOCALAPPDATA`、`PROGRAMDATA`、`WINDIR`、`JAVA_HOME`、locale 键和 `NO_COLOR`。未复制 `process.env`，不传递 `DEBUG`、代理变量、session/agent 变量或任何 secret-like 键；不输出环境对象。
- TDD harness：先以缺失 wrapper 证明 RED；实现后公开边界测试 `1 file / 2 passed / 0 failed`，覆盖必要环境保留、debug/sentinel/secret-like/代理键排除、固定本地 CLI 参数和非生产 project。
- 父进程带 debug 开关和无害 sentinel 的实际 wrapper 复跑：exit `0`、Rules `7/7`；捕获 stdout/stderr 中 `UNRELATED_SECRET_LIKE_ENV_VALUE` 匹配 `0`，明确生成的已知 debug log 中匹配 `0`。生成的已知 `firestore-debug.log` 已在确认绝对路径位于仓库根后删除；未回显日志内容。
- GREEN：`1 file / 7 passed / 0 failed / 0 skipped`；规则文件未修改，开始与恢复后的 SHA-256 均为 `6FDC0E646D4F9C19BBDD5EF1BF5C2DC2E2469B7BEA88F075E1A667BD19406232`。
- TDD RED：临时把 `isOwner` 放宽为已认证即通过，emulator 运行 `7 tests`，其中 `4 failed` 的跨用户断言均以“Expected request to fail, but it succeeded”失败；随后恢复原规则并 GREEN。mutant 未保留。
- 分层全量自动化：直接扫描 `src/test` 时将 emulator 文件排除（该文件必须由 wrapper 提供服务），专用脚本之外不把连接失败算作 Rules 业务结果；其余串行 Vitest 为 `117 files / 838 passed / 0 failed / 1 skipped`，exit 0。

覆盖的 public boundary：

- `chat_convs` owner create/read 保留脱敏 `content`、`reasoning`、`claims`；other authenticated/unauthenticated read/write 拒绝。
- 实际产品集合 `todos`、`ai_memos` 和有效 `funds` 文档可由 owner 写入；ledger seam 明确为 `funds`，跨用户和未认证写入/读取拒绝。
- `ai_evidence_events` 白名单字段、Timestamp 和 30 日（含边界）约束；`reasoning`/`raw`、超期、update、跨用户写入拒绝。
- `ai_evidence_daily` 合法 `dayKey`、Timestamp 和 180 日（含边界）约束；非法 dayKey、敏感额外字段、超期、跨用户拒绝，owner update 通过。
- Archive V2 active/eligible day、record、version 与 legacy `archive-northbound` record 可由 owner 读取；other/unauthenticated 读取和 owner 删除均拒绝。
- 未声明集合对 owner、other authenticated、unauthenticated 均拒绝。

本地 emulator 只证明当前 Rules 在本地引擎中的授权结果，不证明真实 Firebase 项目、已部署 Rules、真实账号/用户数据或生产读写；因此外部层仍为 `BLOCKED_EXTERNAL_ACCEPTANCE`。Rules 无法区分 LLM reader 与普通 owner writer，Archive 工具只读边界继续由既有 `archiveHistoryTool` 测试证明。

- candidate/testedCodeHead：`7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`
- 本轮未连接真实 Firebase 项目，未部署 Rules，未运行真实用户隔离读写，未写入、修改或删除 Firestore 数据。
- 全量本地测试/Rules 文本合同不替代 Rules emulator 或生产项目验收；没有把 conversation、reasoning、claims、memo/todo/ledger、telemetry、Archive reader 的外部权限写成 PASS。
- 受保护备份未被读取内容、复制、作为 fixture 或写入 Firestore；其 hash 只在 `manifest.json` 记录。
- Sol 复核安全摘要：公开 package 入口 exit `0`；Rules `7/7`；捕获输出 sentinel 匹配 `0`；已知 debug logs sentinel 匹配 `0`；已知日志发现 `1`，按精确仓库路径删除后 remaining `0`；wrapper harness `2/2`。仅记录计数与状态，不记录环境变量名、值、日志内容或凭据。
- 交接证明：日志安全纠正已由仓库提交 `6301ef8879fe64cfbb828ff0c6037af174b33982` 证明，提交链为 `b3bfdeeaca0a99365749414a64a9e7337ebd67e3` → `6301ef8879fe64cfbb828ff0c6037af174b33982`；candidate business SHA 继续为 `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`，不将证据/纠正提交冒充业务候选。
