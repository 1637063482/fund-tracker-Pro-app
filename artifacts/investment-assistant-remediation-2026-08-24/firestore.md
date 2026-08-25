# Part 7B Firestore / Rules 验收

状态：`EMULATOR_ACCEPTED / BLOCKED_EXTERNAL_ACCEPTANCE`

## 本地 Rules emulator 验收（2026-08-25）

- 本地 demo project：`demo-fund-tracker-pro`；Firestore emulator：`127.0.0.1:8088`；规则来源：`src/firestore.rules`。
- 固定工具：`@firebase/rules-unit-testing@3.0.1`（peer `firebase ^10.0.0`）、`firebase-tools@15.28.1`；运行环境 Node `v24.14.0`、Java `21.0.11`。
- 命令：`npm run test:firestore:rules:emulator`；`firebase emulators:exec --only firestore` 会在脚本结束时清理 emulator。
- GREEN：`1 file / 7 passed / 0 failed / 0 skipped`；规则文件未修改，开始与恢复后的 SHA-256 均为 `6FDC0E646D4F9C19BBDD5EF1BF5C2DC2E2469B7BEA88F075E1A667BD19406232`。
- TDD RED：临时把 `isOwner` 放宽为已认证即通过，emulator 运行 `7 tests`，其中 `4 failed` 的跨用户断言均以“Expected request to fail, but it succeeded”失败；随后恢复原规则并 GREEN。mutant 未保留。
- 分层全量自动化：直接扫描 `src/test` 时将 emulator 文件排除（该文件必须由 `firebase emulators:exec` 提供服务），专用脚本之外不把连接失败算作 Rules 业务结果；其余串行 Vitest 为 `116 files / 836 passed / 0 failed / 1 skipped`，exit 0。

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
