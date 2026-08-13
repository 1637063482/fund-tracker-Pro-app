# 中债同日同期限信用利差实现说明

## 目的

替换原先由两个债券指数涨跌幅相减得到的伪信用利差。当前工具只允许使用中央国债登记结算有限责任公司（中债）公开收益率曲线，计算同日、同期限、同评级的收益率差，单位为 bp。

## 数据链路

```text
PortfolioChat tool call
  -> get_bond_market_data
  -> configured cfWorkerUrl + Bearer cfWorkerSecret
  -> GET /api/bond-credit-spreads
  -> Cloudflare Worker fetches the official CCDC page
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

## 许可与部署状态

代码和 fixture 已完成，但 CCDC 页面关于定价数据用于衍生产品/基准的许可边界仍需产品所有者确认；当前不能宣称已取得许可。Worker 需要配置专用 `BOND_CREDIT_SPREAD_SECRET`，前端必须配置 `cfWorkerUrl` 与 `cfWorkerSecret`。真实 Worker 部署、真实 Provider 调用和浏览器网络验收仍是运行时门禁，不由本地测试替代。
