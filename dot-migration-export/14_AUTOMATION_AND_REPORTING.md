# 14 自动化、报告与数据路由

## 前端行情轮询

useMarketPolling 在用户和设置加载完成后先执行一次 manualFetch；这次初始/手动取数不受交易时段门控。后续定时轮询默认每 5000ms，只有 checkIsTradingTime 为真时才请求；页面隐藏时清除 interval，重新显示后恢复。默认代理失败会轮换 PROXY_NODES。源码：src/hooks/useMarketPolling.js:L14-L72。

交易时段函数明确按 Asia/Shanghai 判断上午 09:30–11:30 和下午 13:00–15:00，并检查中国节假日（src/utils/helpers.js:L94-L107）。src/App.jsx 启动时读取本地 HOLIDAY_CN_年份 缓存，缺失时向 jsDelivr 拉取后写入 localStorage（App.jsx:L224-L239）；holidayCalendar.js:L2-L25 对周末始终返回休市，对缺失/解析失败的工作日节假日数据则落回 false。日历缓存没有应用层过期校验。

基金净值刷新和前端行情快照保存在 React 状态中；用户保存基金时，基金载荷才会持久化当前估值。PWA Service Worker 只接管同源 GET：HTML 与 manifest 网络优先，其他同源 GET 先查缓存；跨域请求被直接放过。源码：public/sw.js:L36-L77；index.html:L85。

## Worker 部署配置与时区

仓库中有 wrangler-worker.toml.template，列出 Cron UTC 时刻；src/worker.js 用 getUTCHours 选择运行模式，并把交易日换算到 Asia/Shanghai。当前模板不是已部署配置，生产命名空间 ID 仍是占位符；本次没有访问 Cloudflare 控制台或 KV。

| Cron UTC | 北京时间 UTC+8 | 东京时间 UTC+9 | 源码运行模式 |
|---|---|---|---|
| 每天 06:00 | 14:00 | 15:00 | intraday |
| 每天 07:00 | 15:00 | 16:00 | market_close |
| 每天 14:00 | 22:00 | 23:00 | daily |
| 周五 15:00 | 周五 23:00 | 周六 00:00 | weekly |

配置来源为 wrangler-worker.toml.template:L7；模式判定为 src/worker.js:L262-L288。README.md:L60 也记录 UTC 6/7/14/15。Worker 的自动任务仍以 UTC 时钟判模式，并以 Asia/Shanghai 计算中国交易日。东京时间显示跨日不改变其中国交易日判断。

## Worker 输入、输出和保留

- App.handleSyncToWorker 将 funds、settings、portfolioStats 发给 POST /api/sync；Worker 把它们覆盖写入 KV 的 USER_DATA（src/App.jsx:L351-L368；src/worker.js:L222-L245）。
- Worker 每次巡检读取 USER_DATA 和 PROFIT_HISTORY_V2；若没有已同步资产就退出（src/worker.js:L267-L273,L342-L345）。
- 日结写入 daily 当前基准；周报写入 weekly 当前基准。两者不是追加式历史报告。源码：src/worker.js:L752-L760。
- Worker 生成盘中提醒、收盘快报、每日核算和周报文本，再按用户配置的通知路径推送。报告组装与推送调用位于 src/worker.js:L606-L749。
- Worker 的 scheduled() 注释明确说明：数据归档暂时只允许前端手动抓取并确认保存，Worker 定时归档尚未恢复（src/worker.js:L262-L265）。
- Worker 源码中未发现 Gemini/OpenAI/其他 LLM API 调用。它的 fetch 调用用于债券/行情/基金净值/节假日及通知推送；没有模型生成端点。结论只针对当前 src/worker.js 源码，不代表其他已部署服务。
- USER_DATA 与 PROFIT_HISTORY_V2 在当前 KV 代码中使用固定键，不含 Firestore userId 路径；不要把它们当成每用户的隔离档案。

## Worker 与代理 API 路由

当前 Worker 路由由 src/worker.js 处理：GET /api/bond-credit-spreads、GET /api/market-microstructure、POST /api/sync；GET /api/test_cron 在当前路由实现中返回 404。自动 scheduled() 直接调用内部 runInspection。源码：src/worker.js:L141-L260；路由拓扑测试 src/test/workerRouteTopology.test.js:L37-L137。

src/my-cors-proxy.js 另列有量化、市场微观结构、新闻/搜索和宏观数据路由，包括 /api/market-microstructure、/api/sector-capital-flow、/api/macro-data、/api/quant/* 和 /api/proxy/*。有些旧路由明确禁用；应以当前 Worker 路由及路由测试为准，不要把模板中列出的路径都当作当前已部署能力。代理源代码及端点目录由 AI/数据目录交付进一步覆盖。

## 未验证事项

本审计验证了源码和 wrangler 模板，未验证生产 Worker URL、Cron 是否已配置、KV 是否绑定、通知是否成功、客户端代理可达性或设备实际时区。Worker 没有 LLM 调用的源码证据；这不证明另一个外部部署服务没有模型调用。

## Worker仍生效的确定性规则与报告内容

Worker的“机器交易信标”与已退出LLM上下文的F1–F4是两套规则。`src/worker.js:531–560`仍按下表生成通知池，**不写账本、不下单**，也没有调用LLM：

|规则|实际阈值/行为|
|---|---|
|同类排名|排名/总数>0.7且亏损为劣质；最近buy或fee距今<=7天则暂免warn；排名<0.2为优质；缺排名默认0.5|
|机械止盈|bond累计收益率>8%、balanced>10%、equity>15%进入sellList|
|机械超跌|近1月收益低于bond−1.5%、balanced−2%、equity优质−3%/其他−5%进入buyList|
|盘中极端触发|债券ETF涨跌达到±0.3%，权益类市场跌<=−1.5%或涨>=2%会置isExtremeMarket；intraday无极端且非手动测试直接静默返回|
|周期盈亏|当前累计总盈亏减KV daily或weekly累计基准，单基也作同样差分；缺基准显示等待，不补造昨日数|

源码：worker.js:376–400、460–480、498–560、580–603。Worker把名称/类型中含“债”等归bond，和前端把可转债识别为含权并不完全一致；这些规则是主观经验阈值，不是用户确认的风险硬约束或已验证策略。报告模式分别是盘中极端提醒、15:00收盘跨资产快报、每日核算、每周复盘，内容包括大盘、日历、组合/周期盈亏、现金、机器信标和日/周单基差分；周报还有目标进度。完整模板源码位置：worker.js:605–659。

`getMarketMicrostructure`另按GC001的1.5/2.0/2.5与GC007的1.7/2.2/2.8利率档位、绝对日变化>0.30个百分点、IM/IF/IC基差<−0.8%组机器旗标；>=2个warning为fatal、1个warn、双宽松clear、否则neutral。基差是解析的期指价减相应现货，比例除现货；未按期限年化。GC001/GC007仅交易所回购代理，不能当实际SHIBOR/DR007；timestamp是组装时间。来源：worker.js:792–840、877–955。当前LLM只把这些作线索，旧评分强制F3熔断已不生效，详见08和04 Q39。

## 通知渠道、请求和失败处理

全部由`settings.ntfyTopic`这个复用字段选择；本包不保存用户实际topic或webhook。只记录前缀/模板：

|渠道|地址及方法|内容/成功条件|失败/长度|
|---|---|---|---|
|飞书/Lark|用户配置完整Webhook，前缀https://open.feishu.cn或https://open.larksuite.com；POST JSON|msg_type=interactive，card含header、markdown全文及note；响应code=0|不自动重试；fullReport未走4000字截断|
|钉钉|用户配置完整Webhook，前缀https://oapi.dingtalk.com；POST JSON|msgtype=markdown，markdown.title/text；响应errcode=0|不自动重试；fullReport|
|Ntfy|https://ntfy.sh/{encodedTopic}?title={encodedTitle}&tags={tags}&markdown=yes；POST文本|主题/标签随报告及盈亏变化；HTTP ok视为成功|仅429等待2秒重试一次；shortReport最多4000字符后加截断提示|

JSON请求Content-Type为application/json; charset=utf-8；Ntfy在有request时可传X-Forwarded-For（来自CF-Connecting-IP）。无配置则跳过推送。网络失败仅汇入pushResult；没有统一任务队列、重试归档或投递确认历史。日/周模式仍会在通知阶段之后尝试更新KV比较基准，通知失败不保证基准不前进；KV失败另记结果。源码：worker.js:661–766。以上是源码语义，未发出真实通知。

## 前台工具遥测与过期清理

普通聊天工具完成后还会自动排队证据遥测；不是Worker Cron，也不等待落库再答复。事件30日、daily聚合180日；持久化尾部按用户/UTC日尝试清理，每集合最多50条。源码无用户opt-in开关，只读/不保存市场意图不控制此写链，专用取消路径也可继续写元数据。详情、准确集合字段、权限、恢复和失败条件见21；本次仅模拟测试，未验证真实库/自动TTL部署。
