# Cloudflare Worker 部署与 Firestore 归档边界

本文描述当前两个 Cloudflare Worker 的真实部署合同，并把尚未接入的 Worker→Firestore REST 归档方案单独列出。

## 先看结论

- `src/worker.js` 是投资助手使用的 `cfWorkerUrl` Worker。当前统一处理 `/api/sync`、`/api/bond-credit-spreads` 和 `/api/market-microstructure`。
- `src/my-cors-proxy.js` 是独立的 `customProxyUrl` CORS/数据代理 Worker。前端以 `...?url={{url}}` URL 模板调用它；它不是 `cfWorkerUrl` 的替代品。
- 当前 `src/worker.js` 不使用 Firestore REST API，也没有 Firebase Admin SDK 或服务账号鉴权代码。
- 当前 `scheduled()` 调用的是 `runInspection`：读取 `FUND_DB` 中的账本、执行巡检/通知并写入利润快照 KV；当前 Worker 不写入 Firestore。
- 前端数据归档仍由 Firebase Web SDK 按用户操作写入 Firestore。`src/firestore.rules` 必须单独部署给这个前端链路；部署 Rules 不等于部署任一 Worker，也不会让当前 Worker 获得 Firestore 写入能力。
- 未来如果要让 Worker 写入归档，必须另立实现和安全评审；不得因为阅读了未来设计就把 Firebase service-account private key 配到当前 Worker。

## 两个 Worker 的职责与配置

### 1. `src/worker.js`：`cfWorkerUrl`

| 路由 | 当前用途 | 鉴权 | 当前持久化位置 |
| --- | --- | --- | --- |
| `GET /api/bond-credit-spreads` | 从中债公开页面读取同日同期限信用利差 | `Authorization: Bearer <BOND_CREDIT_SPREAD_SECRET>`；未配置时回退到 `SYNC_SECRET` | 不写 Firestore；仅把结果返回给调用方 |
| `GET /api/market-microstructure` | 通过代码中复用的微观结构 bridge 读取微观结构数据 | `Authorization: Bearer <SYNC_SECRET>` | 不写 Firestore；仅把结果返回给调用方 |
| `POST /api/sync` | 同步前端账本摘要，供 Worker 巡检读取 | 优先使用 `Authorization: Bearer <SYNC_SECRET>`；兼容 JSON 的 `syncSecret` | `FUND_DB` 的 `USER_DATA` |
| `GET /api/test_cron` | 已禁用的旧调试入口 | 不提供公开调试路由，固定返回 `404` | 不执行巡检、不读写 KV |

当前 `src/worker.js` 实际只读取：

```text
SYNC_SECRET=<secret>
BOND_CREDIT_SPREAD_SECRET=<可选 secret；缺省回退到 SYNC_SECRET>
FUND_DB=<KV namespace binding>
```

`/api/sync` 当前只保存 `funds`、`settings` 和 `portfolioStats` 到 `USER_DATA`；不会保存 `userId`、`appId`，也不会创建 `data_archive_days` 文档。前端首次部署后点击“上传至云大脑”，只是让 Worker 获得巡检所需的账本摘要，不是归档发布动作。

### 2. `src/my-cors-proxy.js`：`customProxyUrl`

这是独立部署单元，用于浏览器访问需要 CORS/编码/请求头处理的行情、基金、宏观和搜索源。前端设置的 URL 应类似：

```text
https://<custom-proxy-worker>.<account>.workers.dev/?url={{url}}
```

代码会把 `{{url}}` 替换为经过 URL 编码的目标地址。不要把这个 URL 填到 `cfWorkerUrl`；两个字段分别对应两个 Worker。

`src/my-cors-proxy.js` 的 `QUANT_ROUTES` 包含量化、新闻、宏观、行业资金流和微观结构等直接路由。如果要公开这些直接路由，应为该独立 Worker 设置自己的 API key secret，并通过 `Authorization: Bearer <proxy-key>` 调用；当前代码兼容名为 `API_KEY`、`SECRET` 或 `SYNC_SECRET` 的 Cloudflare secret。代码也兼容 `?key=...`，但浏览器历史、日志和代理记录可能泄露查询参数，生产调用优先使用 Bearer。原始 `?url={{url}}` CORS 代理路径与 `QUANT_ROUTES` 的鉴权逻辑不同，部署前应根据公开范围另做访问控制评估。

`src/worker.js` 从该源码模块复用 `fetchMicrostructure` bridge，因此统一 Worker 也能提供 `/api/market-microstructure`；这不会改变两个 Worker 的部署职责：`cfWorkerUrl` 和 `customProxyUrl` 仍是两个独立 URL。

## 当前 Worker 的最小部署前置条件

仓库当前没有提交 `wrangler.toml`。如采用 Wrangler，可在 `src/worker.js` 所在部署目录创建如下配置；其中尖括号值必须替换，secret 不得写入该文件：

```toml
name = "fund-tracker-worker"
main = "src/worker.js"
compatibility_date = "2026-08-21"

# 当前 runInspection 按 UTC 小时区分模式：06 盘中、07 收盘、14 日巡检、
# 周五 15 周巡检。只需要收盘巡检时可只保留 "0 7 * * *"。
[triggers]
crons = ["0 6 * * *", "0 7 * * *", "0 14 * * *", "0 15 * * 5"]

[[kv_namespaces]]
binding = "FUND_DB"
id = "<production-kv-namespace-id>"
preview_id = "<preview-kv-namespace-id>"
```

创建 `src/worker.js` 使用的 KV namespace 并记下命令输出的 ID：

```powershell
npx wrangler kv namespace create FUND_DB
npx wrangler kv namespace create FUND_DB --preview
```

把生产 ID 填入 `id`，预览 ID 填入 `preview_id`。`FUND_DB` 是 binding，不是 secret；不要把 KV namespace ID 填入前端 `cfWorkerSecret`。

通过 Wrangler secret 管理 `src/worker.js` 的两个密钥，不要提交到 Git、`wrangler.toml`、前端代码或 Firestore：

```powershell
npx wrangler secret put SYNC_SECRET
npx wrangler secret put BOND_CREDIT_SPREAD_SECRET
```

当前前端只有一个 `settings.cfWorkerSecret`：

- `SYNC_SECRET` 必须等于前端的 `cfWorkerSecret`，同时保护 `/api/sync` 和统一 Worker 的微观结构路由。
- `BOND_CREDIT_SPREAD_SECRET` 可以省略，此时 CCDC 路由回退到 `SYNC_SECRET`。
- 如果显式设置 `BOND_CREDIT_SPREAD_SECRET`，它必须与前端 `cfWorkerSecret` 相同；设置成另一个值会使投资助手的 CCDC 请求鉴权失败，除非前端合同同步改造。

部署 `src/worker.js`：

```powershell
npx wrangler deploy
```

部署 `src/my-cors-proxy.js` 时使用另一个 Worker 名称、另一个 Wrangler 配置和另一个 URL；不要复用 `cfWorkerUrl` 的配置文件中的 `main` 或误把两个 Worker 合并成一个部署要求。该代理不需要 `FUND_DB` 或 Cron，最小配置可以是：

```toml
name = "fund-tracker-proxy"
main = "src/my-cors-proxy.js"
compatibility_date = "2026-08-21"
```

如需保护 `QUANT_ROUTES`，在这个代理 Worker 上设置独立密钥并部署；不要把它写进前端 `cfWorkerSecret`：

```powershell
npx wrangler secret put API_KEY --config wrangler-proxy.toml
npx wrangler deploy --config wrangler-proxy.toml
```

前端 `customProxyUrl` 只填写这个代理 Worker 的 `...?url={{url}}` 地址。若不保护 `QUANT_ROUTES`，当前源码不会强制鉴权，必须把它视为公开端点并评估暴露风险。

如果配置文件不在默认位置，才使用 `npx wrangler deploy --config <path-to-wrangler.toml>`。部署后在 Cloudflare Dashboard 的 Triggers 中确认 Cron 已绑定；Cron 使用 UTC，`0 7 * * *` 对应北京时间 15:00。

## 当前 Worker 的部署验收

以下检查使用 `src/worker.js` 的同一个 `cfWorkerUrl` 根 URL；需要 CORS/数据代理的浏览器请求另行检查 `customProxyUrl`。

1. 用错误 Bearer 请求 CCDC 和统一微观结构路由，必须得到 `401`；未配置相应 secret 时必须得到 `503`。正确 secret 时返回的 JSON 必须包含各自的 schema/状态字段；上游不可用时允许 `502` 或 `ERROR`，不能伪造 READY。
2. 用 `Authorization: Bearer <SYNC_SECRET>`（或兼容的 JSON `syncSecret`）POST `/api/sync`，确认返回成功，并在 KV 中看到 `USER_DATA`；错误密码必须得到 `401`。
3. 前端设置中将 `cfWorkerUrl` 填为 `src/worker.js` Worker 根 URL，将 `customProxyUrl` 填为独立 CORS Worker 的 `...?url={{url}}` 模板，`cfWorkerSecret` 只填 `SYNC_SECRET` 对应值。
4. 完成一次“上传至云大脑”，然后打开右下角投资助手，触发债券信用利差和微观结构工具，在浏览器 Network 中分别确认：统一端点走 `cfWorkerUrl`，普通 CORS/数据源请求走 `customProxyUrl`。
5. 观察 `src/worker.js` Worker Logs，确认 Cron 触发 `scheduled()`；确认结果是巡检/通知和 KV 利润快照，而不是 Firestore 归档文档。

示例（PowerShell；不要把真实 secret 写入脚本文件）：

```powershell
$workerUrl = 'https://<cf-worker-subdomain>.<account>.workers.dev'
$secret = '<same-value-as-cfWorkerSecret>'

Invoke-RestMethod "$workerUrl/api/bond-credit-spreads" -Headers @{ Authorization = "Bearer $secret" }
Invoke-RestMethod "$workerUrl/api/market-microstructure" -Headers @{ Authorization = "Bearer $secret" }

$body = @{ syncSecret = $secret; funds = @(); settings = @{}; portfolioStats = @{} } | ConvertTo-Json -Depth 10
Invoke-RestMethod "$workerUrl/api/sync" -Method Post -ContentType 'application/json' -Body $body
```

`/api/test_cron` 当前固定返回 `404`，不会执行巡检；不要把它当作在线生产 API。Cron 只通过 Cloudflare `scheduled()` 触发，若需要在线触发测试，应使用隔离的测试 Worker 或受控的 Cloudflare Access 入口。

## 前端 Firestore Rules：独立部署

前端归档服务仍使用 Firebase Web SDK，路径包括：

```text
artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}
artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}/records/{recordId}
artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}/records/{recordId}/chunks/{index}
```

发布前端归档前，必须把仓库的 `src/firestore.rules` 部署到 Firebase 项目 `fund-tracker-66e68`。仓库当前没有 `firebase.json`，因此不能声称下面命令可在本仓库根目录直接执行；需要在 Firebase CLI 配置目录提供一个指向该 Rules 文件的 `firebase.json`：

```json
{
  "firestore": {
    "rules": "C:/path/to/fund-tracker-pro/src/firestore.rules"
  }
}
```

在该配置目录执行：

```powershell
npx firebase-tools login
npx firebase-tools deploy --only firestore:rules --project fund-tracker-66e68
```

部署后用测试账户验证：用户只能读取/写入自己的归档路径；未登录用户和其他用户 UID 必须被拒绝。Firebase Rules 的部署只服务于前端 SDK；当前两个 Worker 都不读取或写入这些文档。

## 未来归档设计（尚未接入当前 Worker）

以下内容是设计占位，不是当前部署清单：

- Worker 使用 Firestore REST API 或 Admin 兼容实现，把官方证据写入上面的用户归档路径；
- 使用独立的服务账号授权、用户归属映射、令牌轮换、最小权限和审计日志；
- 处理 `capturedAt`、`publishedAt`、`effectiveAvailableAt`、版本发布、幂等和失败回滚；
- 决定 Worker 如何安全地获得多用户 `uid/appId`，不能依赖一个全局固定用户。

这个设计尚未在 `src/worker.js` 或 `src/my-cors-proxy.js` 实现，也没有当前可用的 Firebase REST 写入合同。未来实现经安全评审后，才可新增服务账号相关 secret（例如项目 ID、client email、private key 以及归档身份映射）；在此之前不要创建或上传这些 secret。`src/firestore.rules` 仍需独立维护，不能用服务账号绕过用户归属规则来代替前端 Rules 设计。

## 当前状态与禁止误判

- 当前 `src/worker.js` 的可靠职责是 CCDC 信用利差查询、统一微观结构查询、KV 账本同步和 Cron 巡检；它不是 Firestore 归档服务。
- 当前 `src/my-cors-proxy.js` 的职责是独立 CORS/数据代理及其直接量化路由；它也不是 Firestore 归档服务。
- 当前没有 `ARCHIVE_*` 或 `FIREBASE_*` Worker 配置要求；把它们配置到当前 Worker 不会启用归档，反而会造成密钥暴露和错误预期。
- CCDC 数据的真实 Worker 部署、上游可达性、许可确认和投资助手浏览器验收仍需单独完成；本地测试不能替代这些门禁。
