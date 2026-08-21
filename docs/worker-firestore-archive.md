# Cloudflare Worker 独立日归档

前端的“获取并保存本轮数据”是人工控制的即时采集；打开数据归档弹窗不会抓取外部数据，也不会自动写入 Firestore。应用关闭或浏览器后台时，日归档由 `src/worker.js` 的 Cloudflare Cron 独立执行。

## Worker 每日采集内容

默认在 UTC 07:00（北京时间 15:00，A 股收盘附近）执行一次，使用 Worker 直连数据源，不受浏览器 CORS 影响：

- 腾讯行情：指数/债券 ETF 收盘行情和成交额
- 腾讯：上证、深证、创业板的分钟分时曲线
- 腾讯：日线、周线、月线 K 线
- 东财 `push2delay`：北向资金 `f136-f140`
- 东财行业资金流
- 东财 CPI/PMI、央行官方 M2/社融/LPR 页面
- 蛋卷基金净值
- 新浪财经快讯
- 已配置的 Tavily/Serper 搜索新闻；未配置时记录 `DISABLED`，不伪造结果

每个来源都保存 `status`、来源 URL、采集时间、原始响应（大响应自动分片）和缺失原因。

## 必须配置的 Worker Secrets/Variables

Worker 需要通过 Firestore REST API 写入用户归档，因此服务账号私钥只能放在 Cloudflare Secret，不得放入前端或 Firestore：

```text
FIREBASE_PROJECT_ID=fund-tracker-66e68
FIREBASE_CLIENT_EMAIL=<Firebase service account client email>
FIREBASE_PRIVATE_KEY=<service account PEM; preserve the \n line breaks>
ARCHIVE_USER_ID=<Firebase Auth uid>
ARCHIVE_APP_ID=my-fund-tracker
ARCHIVE_CRON_UTC_HOUR=7
```

## 统一入口部署与前端配置

统一部署入口是 `src/worker.js`。前端 `settings.cfWorkerUrl` 只能填写这个 Worker 的根 URL；`/api/sync`、`/api/bond-credit-spreads` 和 `/api/market-microstructure` 都由同一入口处理。不要把 `src/my-cors-proxy.js` 作为第二个前端 Worker URL，也不要把查询参数 API key 写入 `cfWorkerSecret`。

除上面的归档配置外，必须在同一个 Worker 中配置：

```text
SYNC_SECRET=<与前端 settings.cfWorkerSecret 完全相同的随机长 secret>
BOND_CREDIT_SPREAD_SECRET=<建议设置为同一值；缺省时 Worker 回退到 SYNC_SECRET>
FUND_DB=<KV namespace binding>
```

Wrangler 部署时，在 Worker 项目目录执行 `npx wrangler deploy --config wrangler.toml`；Dashboard 部署时，进入 Workers & Pages → 目标 Worker → Settings → Variables and Secrets，添加 secret 与 `FUND_DB` KV binding，再在 Triggers → Cron Triggers 添加 UTC 07:00（北京时间 15:00）任务。部署候选版本应逐项检查：

1. `GET <cfWorkerUrl>/api/bond-credit-spreads`，`Authorization: Bearer <SYNC_SECRET>`，返回 CCDC schema，而不是默认 Worker 文本。
2. `GET <cfWorkerUrl>/api/market-microstructure`，同一 Bearer，返回微观结构 JSON；无 secret 或错误 Bearer 必须 fail-closed。
3. `POST <cfWorkerUrl>/api/sync`，JSON 中的 `syncSecret` 使用同一值，确认 KV `USER_DATA` 写入成功。
4. Dashboard Logs 确认 Cron 触发，且 `FUND_DB` 与 Firestore/归档所需的其它 secret 均已绑定。

部署完成后，在应用设置中填写 Worker 根 URL、同一 `cfWorkerSecret`，点击一次“上传至云大脑”验证 `/api/sync`；再从右下角投资助手触发债券/微观结构工具，确认请求都指向同一根 URL。

`/api/sync` 会同步 `userId` 和 `appId` 到 KV 的 `USER_DATA`；因此首次部署后，需要在前端点击一次顶部“上传至云大脑”，让 Worker 获得当前用户和账本配置。`ARCHIVE_USER_ID` / `ARCHIVE_APP_ID` 仍作为兜底配置。

## Firestore 路径

```text
artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}
artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}/records/{recordId}
artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}/records/{recordId}/chunks/{index}
```

部署前请同步发布 `src/firestore.rules`。否则 Worker 的服务账号写入会收到 Firestore 权限错误，前端也会在弹窗中明确显示“读取归档失败”，不会把失败显示成成功。

## 幂等与失败可见性

- 同一个北京时间日期成功后写入 KV `ARCHIVE_DONE_{YYYY-MM-DD}`，重复 Cron 不会重复采集。
- 最近一次状态写入 `ARCHIVE_LAST_STATUS`，包含记录数和各质量状态计数。
- Firestore 配置缺失、来源反爬、接口返回空数据和解析失败都会保留为 `MISSING`、`DEGRADED` 或 `ERROR`。
- 前端轮询数据只保存在当前页面内存，除非用户点击“获取并保存本轮数据”；它不会替代 Worker 日归档。
