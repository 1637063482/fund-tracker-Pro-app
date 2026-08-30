# Evidence telemetry `permission-denied` 审计（2026-08-31）

状态：`DEPLOYMENT_RULES_DRIFT/UNVERIFIED`

范围：仅覆盖证据遥测的调用链、Firestore DAO、`src/firestore.rules`、相关测试与告警可见性。没有调用真实 Provider、没有使用真实账户写入 Firestore，也没有部署 Rules。

## 结论

- 浏览器报告的 11 次 `[Evidence telemetry] persistence skipped: permission-denied` 是遥测写入失败；遥测失败不会阻塞聊天正文，且每次调用仍返回 `persisted: false` 与错误码。
- 当前 checkout 的客户端路径和字段合同没有发现缺陷：写入路径是 `artifacts/{appId}/users/{uid}/ai_evidence_events/{eventId}` 与 `artifacts/{appId}/users/{uid}/ai_evidence_daily/{dayKey}`，与当前 Rules 的匹配路径一致。
- 当前仓库 Rules 在本地 emulator 对 owner、跨用户、未登录、字段白名单和保留期边界均通过；因此不能把这 11 次线上拒绝归因为当前源码 Rules 缺少路径。
- 线上 Firebase 项目 `fund-tracker-66e68` 的实际 Rules 版本未读取、未部署、未用真实测试账户验证。当前最强分类是生产 Rules 未部署或仍为旧版本，但具体是“未部署”“旧字段合同”还是其他生产配置差异仍为 `UNVERIFIED`。

## 完整调用链

1. `src/components/Chat/PortfolioChat.jsx:941-942` 与 `src/hooks/useChatMessages.js:144-145` 只在已登录用户且 `db` 存在时组装 `{ db, userId: user.uid, appId }`，再传入 `chatWithPortfolioAI`。
2. `src/utils/ai/core.js:105-112` 将 `firestoreContext` 传给 orchestrator；`src/utils/ai/orchestrator.js:561` 把它放入 pipeline context。
3. `src/utils/ai/pipelines/chat-pipeline.js:129-136, 774` 在工具结果边界调用 telemetry writer，传入 metadata-only event 和该 context，不传 prompt、答案、工具参数或 raw payload。
4. `src/utils/ai/evidence/telemetry.js:401-416` 先检查 `db/appId/userId`，构造并校验事件，然后依次调用 DAO 的 `recordEvent`、`mergeDailyAggregate`、`cleanupExpired`。
5. `src/services/firestoreDao.js:11-22, 143-239` 集中构造路径。事件使用 `addDoc`（或受限 event id 的 `setDoc`），日聚合使用 owner-scoped document transaction；`createdAt/expiresAt` 与 `updatedAt/expiresAt` 转为 Firestore `Timestamp`。
6. `src/firestore.rules:10, 90-135` 在 `/artifacts/{appId}/users/{userId}` 下声明两个遥测集合，并以 `request.auth.uid == userId` 限制 owner。事件仅允许 create/read/delete（update 明确拒绝），日聚合允许 owner create/update/read/delete，并约束字段、时间戳和保留期。

## RED / GREEN 证据

### 告警刷屏回归

- RED：在 `src/test/evidenceTelemetry.test.js` 将同一个 `PERMISSION_DENIED` DAO 拒绝连续触发两次，旧实现产生 2 次 warning，而合同要求相同权限故障只告警一次。
- GREEN：`emitEvidenceTelemetry` 现在只聚合 `permission[-_.]?denied` 错误；首次 warning 标记 `warningEmitted: true`，后续相同错误标记 `warningEmitted: false`。其他错误码仍逐次告警，避免隐藏非权限故障；每次返回仍保留 `persisted: false` 和 `errorCode`。

### 路径与 Rules

- DAO 单元合同：`npx vitest run src/test/firestoreDao.test.js --no-file-parallelism --maxWorkers=1`（包含 owner-scoped path、Timestamp、transaction、字段拒绝和清理边界）。
- 当前回归：`npx vitest run src/test/evidenceTelemetry.test.js src/test/firestoreDao.test.js src/test/firestoreRules.test.js src/test/chatPipelineTermination.test.js --no-file-parallelism --maxWorkers=1` → `4 files / 96 passed / 0 failed`。
- Rules emulator：`npm run test:firestore:rules:emulator` → `src/test/firestoreRules.emulator.test.js`，`7 passed / 0 failed`。其中 stderr 中的 `PERMISSION_DENIED` 是 `assertFails` 负向断言的预期输出，不是测试失败。
- 定向静态检查：`npx eslint src/utils/ai/evidence/telemetry.js src/test/evidenceTelemetry.test.js` 通过；`git diff --check` 通过。

当前 Rules 文件 SHA-256：`6FDC0E646D4F9C19BBDD5EF1BF5C2DC2E2469B7BEA88F075E1A667BD19406232`。以上仅证明当前 checkout 与本地 emulator，不证明生产 Rules 已使用该版本。

## 部署交接与边界

需要由有权限的发布者把仓库 `src/firestore.rules`（`firebase.json` 已指向该文件）部署到 Firebase 项目 `fund-tracker-66e68`：

```powershell
npx firebase-tools deploy --only firestore:rules --project fund-tracker-66e68
```

部署后应使用脱敏测试账户验证：

- owner 能在两个精确路径下 create/read（事件）及 create/update/read（日聚合）；
- 其他 UID 和未登录请求被拒绝；
- 事件字段与时间戳合同、日聚合 `dayKey` 与 180 天边界均通过。

本次没有执行上述部署或生产验证。因此不能声称 11 次拒绝已经在线修复；告警聚合只降低重复 console 噪声，不改变权限、写入结果或安全隔离。
