# 中债同日同期限信用利差实现说明

## 目的

替换原先由两个债券指数涨跌幅相减得到的伪信用利差。当前工具只允许使用中央国债登记结算有限责任公司（中债）公开收益率曲线，计算同日、同期限、同评级的收益率差，单位为 bp。

## 数据链路

```text
PortfolioChat tool call
  -> get_bond_market_data
  -> configured cfWorkerUrl + Bearer cfWorkerSecret
  -> GET /api/bond-credit-spreads
  -> src/worker.js Worker fetches the official CCDC page
  -> strict parser validates date/header/curve/term/value
  -> schemaVersion=bond-credit-spread.v1
  -> per-family EvidenceEnvelope -> LLM
```

固定来源：`https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN`。

首版输出两个独立族：

- `AAA_CP_NOTE_MINUS_GOVERNMENT`：AAA 中短期票据收益率 − 国债收益率；
- `AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT`：AAA 商业银行普通债收益率 − 国债收益率。

核心期限为 1Y、3Y、5Y、10Y；原始两条收益率和计算出的 bp 同时保留。缺曲线、缺期限、非法日期、非法数字、重复曲线/期限、Worker 未配置、鉴权失败或上游失败时，结果为 `MISSING`/`DEGRADED`/`ERROR`，不得回退到债券指数、Investing 或美国国债。

## 时间与建议边界

中债页面说明曲线为工作日日终北京时间 17:30 发布。实现把页面日期映射到该观测时点，把 Worker 获取时间记录为 `effectiveAvailableAt/fetchedAt`，并按 96 小时陈旧门槛处理。Worker 会最多回看 10 个自然日，按页面自身日期确认前一有效交易日，并只对同一利差族、同一期限输出 `previousAsOf`、`previousSpreadBps`、`deltaBps` 和 `TIGHTENING/WIDENING/FLAT`。前日曲线不可用时仍保留当前水平，但显式标记 `DIRECTION_UNAVAILABLE_WITHOUT_PRIOR_CURVE`，禁止模型推断“收窄/走阔”。

负利差保留原符号，并加入 `NEGATIVE_SPREAD_REVIEW`，不在解析层擅自翻转或删除。

## Worker 与 Firestore 边界

当前 Worker 不写入 Firestore。它只提供受保护的 CCDC HTTP 路由，将结构化结果返回给 PortfolioChat；前端归档使用 Firebase Web SDK，Rules 由 `src/firestore.rules` 单独部署。不要配置 Firebase service-account、private key 或任何未来归档 secret 来部署当前 CCDC Worker；当前 Worker 不读取这些变量。

`src/worker.js` 是前端 `cfWorkerUrl` Worker，统一提供 `/api/bond-credit-spreads`、`/api/market-microstructure` 和 `/api/sync`。`src/my-cors-proxy.js` 是另一个独立 Worker，作为 `customProxyUrl` 的 CORS/数据代理，URL 模板为 `...?url={{url}}`；它不是 CCDC 路由的替代部署入口。CCDC 路由优先使用 `BOND_CREDIT_SPREAD_SECRET`，未配置时回退到 `SYNC_SECRET`。当前前端只有一个 `cfWorkerSecret`，因此显式设置前者时必须与前端 secret 相同；不得把查询参数 API key 当作前端 CCDC secret。

## 许可与部署状态

代码和 fixture 已完成，但 CCDC 页面关于定价数据用于衍生产品/基准的许可边界仍需产品所有者确认；当前不能宣称已取得许可。真实 Worker 部署、真实 Provider 调用和浏览器网络验收仍是运行时门禁，不由本地测试替代。

### 当前 CCDC Worker 部署操作

部署入口固定为 `src/worker.js`，不要把 `src/my-cors-proxy.js` 合并成同一个部署要求。当前 CCDC Worker 的实际配置只有：

```text
SYNC_SECRET=<与前端 settings.cfWorkerSecret 相同的随机长 secret>
BOND_CREDIT_SPREAD_SECRET=<可省略；若设置必须与 SYNC_SECRET 相同>
FUND_DB=<KV namespace binding，用于 /api/sync 与 Cron>
```

不要把 Firebase service-account private key 写入 `wrangler.toml` 或 Cloudflare Secret；当前 CCDC 路由没有 Firestore REST 写入代码。完整的 `wrangler.toml`、KV 创建、secret 写入、Cron UTC 时刻和前端 Rules 部署步骤见 [`worker-firestore-archive.md`](../worker-firestore-archive.md)。

部署后依次检查：

1. 带 `Authorization: Bearer <SYNC_SECRET>` 的 CCDC GET；无 secret/错误 Bearer 必须分别得到 `503/401`，正确凭据时返回 `bond-credit-spread.v1` 结构。
2. 同一 `cfWorkerUrl` 根 URL 的微观结构 GET 和 `/api/sync` POST；错误凭据必须 fail-closed。
3. 上游不可用时允许 `502`/`ERROR`/`MISSING`/`DEGRADED`，但不得把不完整数据标成 READY，也不得回退到旧的指数涨跌幅差。
4. 在投资助手中确认工具结果包含来源、观测日期、时效和质量状态，且方向字段缺少前一有效曲线时保持不可用。

## 当前能力边界

CCDC 信用利差现在是可审计的官方曲线证据，但仍不是单独的买卖信号。LLM 只能把它与基金/指数行情、流动性、宏观和组合风险等其他证据一起分析；当来源缺失、过期、许可未确认或方向证据不足时，必须降级为条件式说明，不能给出无证据的“收窄/走阔”结论或精确交易指令。
