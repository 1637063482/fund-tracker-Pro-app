# 量化指标、算法与研究方法

本章以当前工作区为准；逐项机器清单见 `schemas/quantitative-methods.json`。分类区分确定性计算、统计估计、经验阈值、情景假设及历史缺陷；任何分类都不表示收益已实证。代码行号相对仓库根目录。

## Q01 账本现金流与市值

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：买入/fee 记负现金流，sell/dividend_cash 记正；dividend_reinvest 不记现金；自动市值=shares×NAV，手工市值=表达式，归档=0。
- 输入/窗口/单位：transactions(type,date,amountRaw),shares,NAV,currentValueRaw；全账本；CNY。
- 边界及缺失：类型缺失按金额符号推定；NAV 缺失可 lastNav；自动市值为0可退回旧手工值。
- 精度：现金流与市值各四舍五入到分；适用：基金账本。
- 限制：不是券商成交确认器；表达式和回退值缺乏外部核验；终值日期取 UTC ISO 日，与上海 NAV 日可能不同。
- 源码：`src/hooks/useFundMetrics.js:25` `const baseFunds =`。测试证据：src/test/fundMetricSafety.test.js;src/test/targetAmountSemantics.test.js。

## Q02 累计收益与简单收益率

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：profit=currentValue+Σ赎回/现金分红−Σ买入/费用；simpleReturn=profit/Σ买入费用；netInvested=max(0,投入−回收)。
- 输入/窗口/单位：Q01；自建账以来；CNY/小数。
- 边界及缺失：投入=0 返回0；不按持仓周期时间加权。
- 精度：JS Number；输出展示到分/百分比2位；适用：基金及组合。
- 限制：总投入分母不等于当前成本；历史清仓仍参与累计收益。
- 源码：`src/hooks/useFundMetrics.js:80` `const profit =`。测试证据：src/test/fundMetricSafety.test.js。

## Q03 XIRR

- 分类/状态：数值求解 / ACTIVE。
- 定义与公式：求 Σ CF_i/(1+r)^((date_i−date_0)/365天)=0。
- 输入/窗口/单位：已确认现金流+当日市值终值；任意不等间距日期；年化小数。
- 边界及缺失：过滤无效日期；少于2条/无正负两类/同日返回0；二分区间[-0.999999,10]，最多100次。
- 精度：NPV残差<1e-5 或区间<1e-6；适用：具有正负现金流的账本。
- 限制：不验证根的括区条件；多根或根超范围不可靠；失败返回0与真实零收益混淆；365日不是ACT/ACT。
- 源码：`src/utils/helpers.js:58` `export const calculateXIRR`。测试证据：src/test/fundMetricSafety.test.js;algorithms/js/examples.test.mjs。

## Q04 持仓权重/收益贡献

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：holdingWeight=Vi/ΣV；contribution=profit_i/Σ投入；profitWeight只对与组合盈亏同号的基金计算。
- 输入/窗口/单位：基金市值、收益、投入；当前组合；小数。
- 边界及缺失：ΣV或Σ投入=0 返回0。
- 精度：JS Number；适用：基金组合。
- 限制：contribution 是收益贡献，不是方差风险贡献；分红再投份额需账本准确。
- 源码：`src/hooks/useFundMetrics.js:106` `const computedFundsWithMetrics =`。测试证据：src/test/fundMetricSafety.test.js。

## Q05 目标基线与界面 Alpha

- 分类/状态：经验估计 / ACTIVE。
- 定义与公式：baseline=max(0,Σ负CF绝对值×(1+目标年化)^years−Σ非终值正CF)；alpha=XIRR−目标年化；偏离=V−baseline。
- 输入/窗口/单位：目标利率、现金流、XIRR；到今天，年数天/365；CNY/年化小数。
- 边界及缺失：利率 Number(x)||5；0也会用5%；取出现金不再复利扣减。
- 精度：JS Number；适用：账本。
- 限制：这个 alpha 不是市场回归 Alpha；目标利率不是承诺收益。
- 源码：`src/hooks/useFundMetrics.js:210` `const rate =`。测试证据：src/test/targetAmountSemantics.test.js。

## Q06 静态复利推演

- 分类/状态：情景假设 / ACTIVE。
- 定义与公式：projectedAssets=V×(1+当前XIRR)^(monthsLeft/12)。
- 输入/窗口/单位：当前市值、XIRR、剩余月份；到目标日；CNY。
- 边界及缺失：仅 XIRR>0且剩余月>0才推演；否则原市值。
- 精度：JS Number；适用：基金组合。
- 限制：静态外推且忽略未来现金流，不能作为预测分布。
- 源码：`src/hooks/useFundMetrics.js:205` `let projectedAssets =`。测试证据：src/test/targetAmountSemantics.test.js。

## Q07 累计收益目标与自然月拆分

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：gap=max(0,targetCumulativeProfit−currentCumulativeProfit)；月当量=remainingDays/(365.2425/12)；月均目标=gap/月当量；月桶按天分配。
- 输入/窗口/单位：目标累计收益、当前收益、日期、是否结算；本地日历；CNY/自然日。
- 边界及缺失：剩余天=0月均null；ACTIVE/CURRENTLY_ACHIEVED/ACHIEVED/OVERDUE；目标日未结算不直接最终达成。
- 精度：月桶金额2位；余数未单独回填故桶总金额可有分币误差；适用：财富目标。
- 限制：targetAmount 的含义为累计收益目标，不是资产规模；采用运行设备本地日历。
- 源码：`src/utils/wealthGoal.js:132` `export function deriveWealthGoal`。测试证据：src/test/wealthGoal.test.js。

## Q08 资产穿透 X-Ray

- 分类/状态：确定性计算+口径假设 / ACTIVE。
- 定义与公式：equity=ΣVi×(stockPct+fundPct)/100；bond=ΣVi×bondPct/100；敞口率=金额/组合市值×100。
- 输入/窗口/单位：用户手工 assetAllocation、Vi；当前手填快照；CNY/%。
- 边界及缺失：空配置跳过；归档及零市值跳过；总值<=0返回0。
- 精度：JS Number；适用：基金组合/FOF代理。
- 限制：把全部 fund 占比计入权益是保守代理，不是递归穿透 FOF 底层；未核验配置总和及报告日期。
- 源码：`src/utils/helpers.js:112` `export const calculatePortfolioXRay`。测试证据：algorithms/js/examples.test.mjs。

## Q09 持有期 FIFO 分层

- 分类/状态：确定性计算+估计 / ACTIVE。
- 定义与公式：按输入交易顺序，sell金额依次抵扣buy批次；天数=floor((now−buyDate)/86400000)，分配到days<maxDays的首档。
- 输入/窗口/单位：type,amountRaw,date；预计算上游先排序；默认7/30/180/365日；CNY本金估计/天。
- 边界及缺失：仅正数 buy/sell；不含 fee/dividend；空档过滤但保留rateIndex；上游负责顺序。
- 精度：totalHolding2位；适用：基金账本。
- 限制：按金额而非份额抵扣；NAV涨跌/确认日/再投使实际赎回费偏差；无真实结算规则。
- 源码：`src/utils/ai/fifo.js:14` `export const analyzeHoldingPeriods`。测试证据：algorithms/js/examples.test.mjs。

## Q10 7日惩罚费旧便利函数

- 分类/状态：历史实现/已确认缺陷 / LEGACY_EXPORT_BUG。
- 定义与公式：lockedAmount=analysis.tiers[0].amount；penaltyFee=lockedAmount×1.5%。
- 输入/窗口/单位：FIFO返回；7日；CNY。
- 边界及缺失：tiers空档已过滤，成熟批次也可能被当成首档，错误计费。
- 精度：2位；适用：基金账本。
- 限制：仓内调用检索仅定义/重导出，当前预计算使用analyzeHoldingPeriods而非本函数；独立复制保留缺陷用于审计，不用于迁移执行。
- 源码：`src/utils/ai/fifo.js:2` `export const calculate7DayPenalty`。测试证据：algorithms/js/examples.test.mjs。

## Q11 赎回费陷阱与集中度提示

- 分类/状态：主观阈值+金额估计 / ACTIVE。
- 定义与公式：fee=Σtier.amount×费率/100；short rateIndex<=1且总估费>10提示；单只>30%、类别>60%提示。
- 输入/窗口/单位：FIFO分层、用户费率、持仓权重；当前；CNY/%。
- 边界及缺失：缺费率不估该档；名称分类为先匹配规则；未识别名称默认权益。
- 精度：估费/金额提示取整；适用：基金组合。
- 限制：阈值是人为提示；自定义分界后前两档未必<30天；名称不能取代合同与持仓证明。
- 源码：`src/utils/ai/precompute.js:129` `export const precomputePortfolioInsights`。测试证据：src/test/aiContextFreshness.test.js。

## Q12 价格序列规范化与收益率

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：上海日期归一、同日后值覆盖、按日期排序；r=P_t/P_prev−1；双资产先价格日内连接再计算区间收益。
- 输入/窗口/单位：date,value；全输入/交集日期；小数。
- 边界及缺失：非正价格/非法日期剔除并降级；最小样本不足MISSING；无日期交集MISSING。
- 精度：收益率round1e-12；适用：正价格序列。
- 限制：缺交易日会形成多日区间收益，后续252日年化未做间隔校正；重复后值可含修订。
- 源码：`src/utils/ai/metrics/series.js:58` `export const normalizePriceSeries`。测试证据：src/test/aiSeriesMetrics.test.js。

## Q13 Pearson 相关性矩阵

- 分类/状态：统计估计 / ACTIVE。
- 定义与公式：ρ=Σ(x−x̄)(y−ȳ)/sqrt(Σ(x−x̄)^2Σ(y−ȳ)^2)。
- 输入/窗口/单位：同日对齐收益率；至少20区间；handler取约100净值；[-1,1]。
- 边界及缺失：样本不足或零方差MISSING；继承DEGRADED。
- 精度：clamp[-1,1]、6位；适用：可取历史净值的基金。
- 限制：两两交集不同、非协方差组合风险模型；单位净值未统一分红复权。
- 源码：`src/utils/ai/metrics/risk.js:21` `export const calculatePearsonCorrelation`。测试证据：src/test/fundCorrelation.test.js;src/test/aiSeriesMetrics.test.js。

## Q14 年化 Sharpe

- 分类/状态：统计估计 / ACTIVE。
- 定义与公式：rf_period=(1+rf_annual)^(1/N)−1；S=mean(r−rf_period)/sampleStd(r−rf_period)×sqrt(N)。
- 输入/窗口/单位：日收益；N=252；rf年=0.02；>=20收益率；无量纲。
- 边界及缺失：无效参数MISSING；标准差<=1e-12 MISSING；剔除无效收益降级。
- 精度：JS Number；适用：基金/兼容基准序列。
- 限制：2%为固定参数而非实测无风险曲线；依赖日频及同分布年化假设。
- 源码：`src/utils/ai/metrics/risk.js:53` `export const calculateAnnualizedSharpe`。测试证据：src/test/sharpeMetric.test.js。

## Q15 历史最大回撤与恢复

- 分类/状态：确定性统计 / ACTIVE。
- 定义与公式：MDD=max((runningPeak−P)/runningPeak)；峰/谷；恢复为谷值后首次P>=该峰。
- 输入/窗口/单位：正价格序列；全输入（handler约160日）；MDD非负小数/观测交易日。
- 边界及缺失：未恢复DEGRADED；空MISSING；单点回撤0；恢复日数从谷值起算。
- 精度：JS Number；适用：基金或价格。
- 限制：不是成立以来MDD；单位净值除息可能伪回撤；恢复天数不是从峰值起算。
- 源码：`src/utils/ai/metrics/risk.js:91` `export const calculateMaxDrawdown`。测试证据：src/test/fundRiskMetrics.test.js。

## Q16 Beta 与基准回归 Alpha

- 分类/状态：统计估计 / ACTIVE。
- 定义与公式：β=sampleCov(rf,rb)/sampleVar(rb)；αann=[mean(rf)−rf0−β(mean(rb)−rf0)]×252。
- 输入/窗口/单位：同日对齐基金、基准价格收益率；明确元数据；>=20区间/拉取160点；beta无量纲/alpha年化小数。
- 边界及缺失：基准方差0 MISSING；handler只接受兼容市场币种且CN价格指数/复权ETF；非READY整体拒输出。
- 精度：JS Number；适用：元数据足够且基准兼容的基金。
- 限制：Alpha是算术年化非复合；基金净值与价格指数分红口径不对等；handler拒绝未恢复MDD导致全部风险指标MISSING。
- 源码：`src/utils/ai/metrics/risk.js:141` `export const calculateBenchmarkRiskMetrics`。测试证据：src/test/fundRiskMetrics.test.js;src/test/fundBenchmarkContract.test.js。

## Q17 跟踪误差与下行风险

- 分类/状态：统计估计 / ACTIVE。
- 定义与公式：TE=sampleStd(rf−rb)×sqrt252；downside=sqrt(mean(min(rf−rf0,0)^2))×sqrt252。
- 输入/窗口/单位：Q16相同收益序列；>=20；年化小数。
- 边界及缺失：继承Q16质量与缺失；没有独立信息比率输出。
- 精度：JS Number；适用：兼容基准基金。
- 限制：下行风险不是Sortino；TE可用不代表有信息比率实现。
- 源码：`src/utils/ai/metrics/risk.js:178` `const trackingErrorAnnualized`。测试证据：src/test/fundRiskMetrics.test.js。

## Q18 SMA/MA

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：MA_n=最近n根close均值。
- 输入/窗口/单位：OHLCV close；5/20/60根；日/周；价格。
- 边界及缺失：不足n返回null，不用短窗冒充长窗。
- 精度：JS Number/文本3位；适用：指数/股票/ETF。
- 限制：周MA20是20周不是20日；display与calculation样本分离。
- 源码：`src/utils/ai/tools/handlers.js:1048` `function calcSMA`。测试证据：src/test/marketTechnicalSafety.test.js;src/test/technicalIndicators.test.js。

## Q19 EMA

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：首n根SMA为种子；α=2/(n+1)，EMA_t=αP_t+(1−α)EMA_prev。
- 输入/窗口/单位：数字序列；n及后续；输入单位。
- 边界及缺失：handler辅助短样本返回均值但ATR上游保障15；technical序列不够n为null。
- 精度：JS Number；适用：价格/真实波幅。
- 限制：这是EMA，不是Wilder的1/n平滑。
- 源码：`src/utils/ai/tools/handlers.js:1040` `function calcEMA`。测试证据：src/test/technicalIndicators.test.js。

## Q20 ATR(14)

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：TR=max(H−L,abs(H−prevC),abs(L−prevC))；ATR=EMA_14(TR)；ATR%=ATR/lastC×100。
- 输入/窗口/单位：至少15根OHLC；14真实波幅+后续EMA；价格/%。
- 边界及缺失：少于15辅助返回0；handler不输出正式技术派生。
- 精度：文本ATR3位/%2位；适用：日/周指数股票ETF。
- 限制：与Wilder ATR不等价；1.5×ATR是经验网格步长。
- 源码：`src/utils/ai/tools/handlers.js:1054` `function calcATR`。测试证据：src/test/marketTechnicalSafety.test.js。

## Q21 RSI(14)

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：前14涨跌均值初始化；之后Wilder递推avg=(prev×13+新)/14；RSI=100−100/(1+gain/loss)。
- 输入/窗口/单位：>=15 close；14期+后续；0–100。
- 边界及缺失：无损有涨=100；全平=50；不足样本辅助默认50但handler禁作正式指标。
- 精度：最新1位，近5未统一round；适用：日/周。
- 限制：极端RSI不能证明反转；没有已验证的自动背离检测。
- 源码：`src/utils/ai/tools/handlers.js:1066` `function calcRSI`。测试证据：src/test/marketTechnicalSafety.test.js。

## Q22 MACD(12,26,9)

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：DIF=EMA12−EMA26；DEA=EMA9(DIF)；hist=2(DIF−DEA)。
- 输入/窗口/单位：close数字数组；暖机26+9−1=34；价格。
- 边界及缺失：少于34 MISSING/WARMING_UP；非法参数MISSING。
- 精度：1e-12清理；文本4位；适用：日/周价格。
- 限制：未实现自动金叉胜率、顶底背离/带宽分位；保留数值可让LLM研究。
- 源码：`src/utils/ai/metrics/technical.js:20` `export const calculateMACD`。测试证据：src/test/technicalIndicators.test.js。

## Q23 布林带(20,2)

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：中轨=last20 mean；σ=sqrt(Σ(x−mean)^2/20)；上下=mean±2σ。
- 输入/窗口/单位：close；20根；价格。
- 边界及缺失：不足20 MISSING/WARMING_UP。
- 精度：JS Number/文本4位；适用：日/周价格。
- 限制：总体标准差非样本；带宽历史分位和突破胜率未实现。
- 源码：`src/utils/ai/metrics/technical.js:60` `export const calculateBollingerWindow`。测试证据：src/test/technicalIndicators.test.js。

## Q24 K线描述统计

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：振幅=(maxHigh−minLow)/minLow；均实体=mean(abs(C−O)/O)；均影线按O；均量=Σvolume/正量根数。
- 输入/窗口/单位：display OHLCV；请求展示窗口，逐根仅最后30；%/源成交量单位。
- 边界及缺失：坏字段先过滤；零volume不计分母。
- 精度：文本1–3位；适用：价格序列。
- 限制：均量只描述窗口，不能直接当沪深全市场VR。
- 源码：`src/utils/ai/tools/handlers.js:1177` `let maxHigh =`。测试证据：src/test/marketTechnicalSafety.test.js。

## Q25 成交额 VR 与5/20日均额

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：VR=今日沪深成交额/前5完整交易日均额（排除今日）；前20均额另算。
- 输入/窗口/单位：今日亿元、前值数组最新优先；正式历史另有严格契约；前5/20完整交易日；亿元/倍。
- 边界及缺失：<5 MISSING；仅5–19一般函数DEGRADED；严格archive验证用户/版本/交易日连续/正式状态。
- 精度：均额2位/VR4位；适用：沪深市场。
- 限制：不是逐笔量比；盘中累计与完整日分母不等价；有登录用户归档上下文先读严格Archive V2 TURNOVER，非READY/异常才外部回退；无上下文直接外部回退。
- 源码：`src/utils/ai/market-snapshot.js:441` `export const calculateTurnoverFeatures`。测试证据：src/test/turnoverHistory.test.js;src/test/quantitativeSnapshot.test.js。

## Q26 市场宽度

- 分类/状态：确定性计算+主观标签 / ACTIVE。
- 定义与公式：upRatio=up/total；downRatio=down/total；breadthRatio=(up−down)/total；±0.2为强弱标签。
- 输入/窗口/单位：涨跌家数、total可选、涨跌停可选；当日；小数/家。
- 边界及缺失：缺值total<=0返回null；total默认up+down，若含平盘应显式total；limit状态独立。
- 精度：4位；适用：A股股票池。
- 限制：代理接口股票池差异不能混合；±0.2不是经验证明的买卖门槛。
- 源码：`src/utils/ai/market-snapshot.js:443` `export const calculateBreadthFeatures`。测试证据：src/test/quantitativeSnapshot.test.js。

## Q27 同期限信用利差与方向

- 分类/状态：确定性计算 / ACTIVE。
- 定义与公式：spreadBps=(creditYieldPct−govYieldPct)×100；delta=current−previous。
- 输入/窗口/单位：同日同族评级期限曲线；1/3/5/10年；两观察日；bp。
- 边界及缺失：非数字null；方向需previous.asOf<current.asOf且identity匹配。
- 精度：4位；适用：中债曲线。
- 限制：AA/AAA、企业债/中票不可混用；单次静态差不能称收窄/走阔。
- 源码：`src/utils/ai/bond-credit-spread.js:108` `export const calculateCurveSpread`。测试证据：src/test/bondCreditSpread.test.js。

## Q28 主力资金流身份及单位

- 分类/状态：确定性换算+供应商分类 / ACTIVE。
- 定义与公式：raw CNY/1e8→亿元；主流入缺失时以f136+f137作有身份前提的派生；方向取f137/f140符号。
- 输入/窗口/单位：Eastmoney f135–f140、f86/f124观测时间；当日；显式CNY/CNY_YI，另保留legacy amountUnit标签。
- 边界及缺失：合法交易观察+六字段finite可READY（含有效全零CONFIRMED_FLAT）；缺观察且金额齐备CONTEXT_ONLY；只派生补齐且有观察DEGRADED；scoreUsable/actionUsable始终false。
- 精度：直接除1e8，未统一round；原金额另存；适用：供应商定义主力流。
- 限制：不是北向资金或全市场真实资金创造；代码声明单位不等于本轮在线认证，licenseReview仍PENDING；质量READY与允许行动是不同维度。
- 源码：`src/utils/ai/main-fund-flow.js:110` `export const createMainFundFlowDataset`。测试证据：src/test/mainFundFlowEvidence.test.js。

## Q29 历史估值因果分位

- 分类/状态：统计估计 / ACTIVE。
- 定义与公式：percentile=count(历史截至当前PE<=当前PE)/历史条数×100。
- 输入/窗口/单位：按日期累积可用原始PE；默认>=20；factor_audit>=250；0–100%。
- 边界及缺失：缺失不补中性；估值先滞后到前观察日避免同日发布未知。
- 精度：2位；适用：指数估值研究。
- 限制：扩展窗不是固定十年窗；代理指数估值不是目标指数精确估值。
- 源码：`scripts/backtest/regime_research/factor_evidence.py:61` `def _valuation_evidence`。测试证据：scripts/backtest/regime_research/test_factor_evidence.py。

## Q30 研究趋势/宽度/参与度

- 分类/状态：研究统计+主观分组 / RESEARCH_ONLY。
- 定义与公式：close相对滚动均值；up/(up+down)；turnover/前n次可用成交均值。
- 输入/窗口/单位：canonical panel；默认20日趋势/前5成交；factor audit60/20；方向/倍。
- 边界及缺失：缺口unavailable，历史不足insufficient_history；宽度0.65/0.35、参与1.2/0.8是研究标签。
- 精度：均值4位/比值2–4位；适用：日频指数。
- 限制：可用样本累积可能跨缺日；阈值无因果保证、不强制决策。
- 源码：`scripts/backtest/regime_research/factor_evidence.py:9` `def build_daily_factor_evidence`。测试证据：scripts/backtest/regime_research/test_factor_evidence.py;scripts/backtest/regime_research/test_factor_audit.py。

## Q31 7/20日市场复核结果

- 分类/状态：确定性事后标签 / ACTIVE。
- 定义与公式：return=(close_T+h/close_T−1)×100；字段maxDrawdownPct=min未来close/entry−1（无min0截断）。
- 输入/窗口/单位：复核日期、上证close序列；7/20条未来观测；%。
- 边界及缺失：找不到入场或未来不足PENDING。
- 精度：2位；适用：上证市场复核。
- 限制：不是峰谷MDD；若未来全涨此字段可为正；无交易成本/执行差异；不是账户归因。
- 源码：`src/utils/ai/market-review-outcomes.js:2` `export const calculateMarketReviewOutcome`。测试证据：src/test/marketReviewOutcomes.test.js。

## Q32 20/60日研究回放标签

- 分类/状态：确定性事后标签 / RESEARCH_ONLY。
- 定义与公式：futureReturn=P_T+h/P_T−1；forwardMaxDrawdown=min未来P/P_T−1。
- 输入/窗口/单位：经PIT校验canonical panel；默认20/60未来行；小数。
- 边界及缺失：任何输入close缺失拒绝；最大horizon未完成则排除整条。
- 精度：6位；适用：日频指数研究。
- 限制：entry-relative最低收益，非标准MDD；全涨时亦正；未来价格只可作为label。
- 源码：`scripts/backtest/regime_research/replay_daily_regime.py:11` `def replay_daily_regime`。测试证据：scripts/backtest/regime_research/test_replay_daily_regime.py。

## Q33 因子分组事后统计

- 分类/状态：统计估计 / RESEARCH_ONLY。
- 定义与公式：均值/中位未来收益、正收益比、mean(min(0,未来最低entry-relative收益))。
- 输入/窗口/单位：固定信号+未来标签；默认20日；2022-01-01前后划分；%/样本数。
- 边界及缺失：尾部未完成排除；均值中位不处理序列相关性。
- 精度：2位；适用：指数研究。
- 限制：重叠观察窗口且无成本；不是策略资金曲线/显著性检验/评分权重优化。
- 源码：`scripts/backtest/regime_research/factor_audit.py:62` `def summarize_factor_outcomes`。测试证据：scripts/backtest/regime_research/test_factor_audit.py。

## Q34 期货多期收益及20日Z分数

- 分类/状态：研究统计 / RESEARCH_ONLY。
- 定义与公式：ret_w=C_t/C_t−w−1；z=(C−mean20)/populationStd20。
- 输入/窗口/单位：AKShare连续合约close；1/2/5/20日；z20；小数/标准差倍。
- 边界及缺失：不足窗口null；零std z=0。
- 精度：Python float；适用：铜/金/油连续合约。
- 限制：换月拼接、期货连续与现货不可等价；不是可交易合约收益。
- 源码：`scripts/backtest/data_ingest/fetch_cross_asset_v2.py:63` `def fetch_futures`。测试证据：源码审计；未重拉网络。

## Q35 历史脚本 volatility_20d

- 分类/状态：已确认公式缺陷 / RESEARCH_FORMULA_BUG。
- 定义与公式：实际=(populationVariance(return)^0.5)^0.5，即方差四次方根。
- 输入/窗口/单位：近20收益；>=20行且至少5收益；无法解释为标准波动率。
- 边界及缺失：缺样本null。
- 精度：Python float；适用：历史期货研究。
- 限制：不能迁移为日波动率，也没年化；需重算依赖此字段的研究数据。
- 源码：`scripts/backtest/data_ingest/fetch_cross_asset_v2.py:131` `nr['volatility_20d'] = (var_r**0.5)**0.5`。测试证据：源码公式；audit/quant_receipt.json。

## Q36 横向对比费率与规模估计

- 分类/状态：主观估计+供应商字段换算 / ACTIVE。
- 定义与公式：申购费=subscribe_rate×discount；管理费按type_desc硬编码约0.25/0.60/0.50/1.20/1.50%；size=parse(totshare)×unit_nav，另保留源fundSize。
- 输入/窗口/单位：蛋卷费率、类型、份额和NAV；当前资料；%/亿元（依赖份额单位）。
- 边界及缺失：缺申购费N/A；缺discount默认1；管理费仍按类别给估计。
- 精度：展示2位；适用：基金横向比较。
- 限制：管理费是人为近似而非基金合同费率，不能用来精确核算或宣称实际收费；totshare单位要源认证，不能用规模估计替代官方规模。
- 源码：`src/utils/ai/tools/handlers.js:726` `let mgmtFee =`。测试证据：src/test/fundCorrelation.test.js;源码审计。

## Q37 AI账本份额、费用和现金推导

- 分类/状态：确定性计算（应用内记账） / ACTIVE。
- 定义与公式：未显式给份额时：买入sharesDelta=(amount−fee)/当前NAV，卖出=(amount+fee)/NAV；更新后shares=max(0,原份额−卖出)或原份额+买入；现金买入=max(0,idle−amount)，卖出=idle+amount。
- 输入/窗口/单位：确认表单金额/费用/份额、当前抓取NAV、旧份额、idleFunds；单笔应用动作；份额/CNY。
- 边界及缺失：NAV无效拒写；已有explicit shares优先；settings.idleFunds未定义则不更新；基金和现金分两次await写入。
- 精度：份额2位、市值到分；适用：基金应用账本。
- 限制：现金和份额max(0)不等于资金/卖出数量充足校验；基金写成功后现金可能失败/取消；最新NAV不证明用户历史成交价或确认日；无券商回执。
- 源码：`src/components/Chat/actionHandlers.js:383` `const txDate = formData.date`。测试证据：src/test/llmToolEvidenceUnitD.test.js;src/test/actionCancellationIntegration.test.js。

## Q38 Worker机械基金信标与区间盈亏

- 分类/状态：主观阈值+确定性差分 / ACTIVE。
- 定义与公式：rankPercentile=排名/同类总数；>0.7且亏损并非新仓→warn；新仓<=7日保护；盈利阈值bond8%/balanced10%/equity15%；近月跌幅阈值−1.5/−2/权益优质−3否则−5%；periodProfit=当前累计profit−KV周期基准。
- 输入/窗口/单位：当前基金资料、名称/类型、账本、KV daily/weekly；当日/周基准；last buy/fee日期；小数收益率/%近月收益/CNY。
- 边界及缺失：rank缺失默认0.5；缺少基准只提示等待；均为通知池不自动交易。
- 精度：金额2位；适用：Worker基金通知。
- 限制：阈值未有投资有效性证据；Worker含债即bond与前端可转债含权分类不同；新仓日期还包含fee；当前仍生效的机械通知逻辑，不因旧LLM评分删除而消失。
- 源码：`src/worker.js:548` `const thresholds =`。测试证据：src/test/workerRouteTopology.test.js（仅入口）；本次未专测阈值有效性。

## Q39 Worker回购利率代理/期指基差与旗标

- 分类/状态：确定性公式+主观等级 / ACTIVE。
- 定义与公式：basis=期指解析价−对应现货current；basisPct=basis/spot×100；GC001等级边界1.5/2.0/2.5，GC007为1.7/2.2/2.8；日变动绝对>0.30百分点重标急剧；收紧或IM/IF/IC贴水<−0.8%各计警示，>=2 fatal/1 warn/双宽松clear/否则neutral。
- 输入/窗口/单位：Sina回购/期指/现货字段，返回时点；当前快照，无期限年化；价格点/%/bp（利率差×100）。
- 边界及缺失：源字段默认0、缺现货基差null；源时点/合约及字段身份需核验。
- 精度：basisPct文本2位；bp整数；适用：交易所回购代理/股指期货。
- 限制：GC001/GC007不是SHIBOR/DR007原值；返回timestamp是本机组装时间，非上游同步证明；fatal是机器旗标，当前Prompt不再强制减仓/熔断。
- 源码：`src/worker.js:792` `// ── 1. 解析回购利率`。测试证据：src/test/microstructureSource.test.js;src/test/microstructureContract.test.js（定义存在，未本次专测）；无在线验证。

## 明确没有等价运行能力的要求

信息比率（IR）、Sortino、完整组合协方差/边际风险贡献、全仓多资产净值的时间加权收益、递归FOF底层证券穿透、自动支撑阻力与顶底背离识别、真实volume-at-price筹码/POC/VA、斐波那契自动计算器均未找到已验证运行实现。旧Prompt提及IR、筹码或斐波那契，不构成实现证据；POC/VA被handler明确DISABLED。当前回撤可由现有价格序列研究计算，但没有与Q15并列的标准化独立输出字段。

年化波动率并没有可直接继承的、跨资产统一口径的正式输出；有Sharpe/TE内部标准差、有历史研究volatility字段，但Q35公式错误。必须重新验证后再建立独立工具。LLM的execute_javascript允许探索性模拟、Monte Carlo或优化，不意味着已有相应内置模型、参数校准或测试。

## 运行/遗留界线

`src/App.jsx:602`使用`useFundMetrics`同步useMemo计算；旧`useBaseFundsData`、`usePortfolioStats`仍在树中，但不是当前App主路径。AGENTS要求异步XIRR与当前实现不一致。算法副本保留当前公式，不自行修复业务代码。独立示例也记录旧便利函数的真实错误，不能把“能运行”当“金融语义正确”。
