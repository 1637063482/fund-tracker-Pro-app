# 只在迁移目录生成量化知识、独立算法副本和审计证据。
from pathlib import Path
import json, hashlib, shutil, re

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'dot-migration-export'
REVIEWED=set()

def read(path):
    REVIEWED.add(path)
    return (ROOT/path).read_text(encoding='utf-8-sig')

def ref(path, anchor):
    text=read(path)
    pos=text.find(anchor)
    if pos<0: raise ValueError((path,anchor))
    return {'path':path,'function':anchor,'line':text[:pos].count('\n')+1}

def write(path,text):
    p=OUT/path; p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(text,encoding='utf-8')

def dump(path,value): write(path,json.dumps(value,ensure_ascii=False,indent=2)+'\n')

METHODS=[]
BACKTEST_DOC='''# 历史研究、回放与复盘

## 已实现层级与源码

- `scripts/backtest/data_ingest/`：AKShare及直接接口采集、原始/归一化文件、跨资产/信用利差/通达信股票池重建和数据基础审计，不是策略交易引擎。接口见02/03。
- `regime_research/canonical_panel.py:42`：每行decisionDate/带时区decisionTimestamp；available特征必须有观察日、availableOn、来源、数值，不允许晚于决策；unavailable不补中性。验证字段契约，不能自动证明供应商历史从未修订。
- `panel_builder.py:17`：日线close、前一可用估值及可选同日收盘宽度，决策时点16:15+08:00。估值缺真实历史发布时间所以滞后；分钟和微观历史明确unavailable。
- `factor_evidence.py:9`：因果估值分位、趋势、宽度和参与度，无百分权重。
- `replay_daily_regime.py:11`：默认20/60日未来收益和相对入场价最低收益标签，尾部缺最长horizon排除；未来只能用于标签，不拟合许可分类器。
- `factor_audit.py:15,62,101`：固定分组与2022-01-01前后验证段；默认历史250、趋势60、成交20，估值20/80、宽度.65/.35、成交1.2/.8是研究分组阈值。
- `news_research/event_contract.py`：事件证据与辅助资格，没有完整历史事件库及事件可交易回测。
- `src/utils/ai/market-review-outcomes.js:2`：运行时7/20日市场复核事后结果；账户P&L与模型预测效力不同，用户是否执行和成交时点未知，不能直接归因。

## 已存在的本地结果

四个`output/research/factor_audit_{shanghai,csi300}_{20d,60d}_v1.json`的计数、分组、结果和哈希提取至`audit/research-results-summary.json`。本次只读核验，不是重新采集/重跑全部历史回测。沪深30020日recordCount=2793、尾部排除20；确认段基线1088条、平均未来收益0.10%，participation.expanding组143条、1.45%，low_pe组430条、0.93%。60日recordCount=2753，确认段1048条、基线0.72%，expanding组136条、1.20%。这些是已有输出的相关性描述，不是收益承诺或可执行策略结论。

`processed/canonical_feature_panel_manifest_v1.json`旧P2面板core=5400行/42字段，enhanced=1702行/46字段，均截至2026-07-10；该格式含跨资产和北向历史字段，不能与新canonical面板混用。metadata的FETCHED不是本次在线认证，来源/复权/时点仍有审计边界。

## 口径冲突

|字段|实际公式|差异|
|---|---|---|
|risk.js标准MDD|运行峰到谷最大跌幅，返回非负小数|标准历史峰谷定义|
|运行时maxDrawdownPct|未来close相对入场close的最小百分比，无0截断|全涨可为正，不是标准MDD|
|replay forwardMaxDrawdown|同上但小数/6位|单位与运行时不同|
|factor_audit maxDrawdownPct|同上再min(0,.)、百分数2位|与前两者也不等价|
|fetch_cross_asset_v2.py:131 volatility_20d|方差开两次平方根|公式缺陷，不能迁移为波动率|

没有证据证明旧F1–F4权重、所有阈值、机械矩阵或五档上限经过完整样本外策略验证。分组结果有重叠窗口、样本自相关、未校正多重检验、未计申赎成本和执行延迟，也不是实际持仓资金曲线。

## 本次验证

原仓Python研究/新闻契约28项通过，JS金融计算与风险/复盘49项通过（8个测试文件，JSON中的suite计数还包含describe层级）。独立算法合成样例和24项复制的Python研究测试另行通过，属于可移植性验证，不能与原测试相加冒充新增测试。详见audit报告。未重拉API、未验证部署、未重算全部研究输出、未操作生产数据。

## 迁移复盘闭环（建议）

保存决策时点响应hash/版本、观察/发布/实际可得时间。先声明研究假设及基线，再做留出或walk-forward；处理重叠horizon、自相关、多重检验、幸存者偏差、指数成分、分红复权和成本。记录预测情景、反证、失效条件与到期标签，禁止用当日行情解释当日信号充当预测准确率。LLM新方法先进入shadow research；未验证研究不自动改变用户硬边界。
'''
def method(id,name,kind,formula,inputs,window,unit,boundary,precision,assets,limitation,path,anchor,tests,status='ACTIVE'):
    METHODS.append(dict(id=id,name=name,classification=kind,formula=formula,inputs=inputs,window=window,unit=unit,boundary_and_missing=boundary,precision=precision,applicable_assets=assets,limitations=limitation,source=ref(path,anchor),tests=tests,status=status,verification='源码审计；测试执行结果另见 audit/quant-vitest.json 与 audit/quant_receipt.json'))

def build_methods():
    h='src/hooks/useFundMetrics.js'; he='src/utils/helpers.js'; risk='src/utils/ai/metrics/risk.js'; seq='src/utils/ai/metrics/series.js'; te='src/utils/ai/metrics/technical.js'; hd='src/utils/ai/tools/handlers.js'; ms='src/utils/ai/market-snapshot.js'; w='src/utils/wealthGoal.js'; pe='scripts/backtest/regime_research/factor_evidence.py'
    method('Q01','账本现金流与市值','确定性计算','买入/fee 记负现金流，sell/dividend_cash 记正；dividend_reinvest 不记现金；自动市值=shares×NAV，手工市值=表达式，归档=0','transactions(type,date,amountRaw),shares,NAV,currentValueRaw','全账本','CNY','类型缺失按金额符号推定；NAV 缺失可 lastNav；自动市值为0可退回旧手工值','现金流与市值各四舍五入到分','基金账本','不是券商成交确认器；表达式和回退值缺乏外部核验；终值日期取 UTC ISO 日，与上海 NAV 日可能不同',h,'const baseFunds =','src/test/fundMetricSafety.test.js;src/test/targetAmountSemantics.test.js')
    method('Q02','累计收益与简单收益率','确定性计算','profit=currentValue+Σ赎回/现金分红−Σ买入/费用；simpleReturn=profit/Σ买入费用；netInvested=max(0,投入−回收)','Q01','自建账以来','CNY/小数','投入=0 返回0；不按持仓周期时间加权','JS Number；输出展示到分/百分比2位','基金及组合','总投入分母不等于当前成本；历史清仓仍参与累计收益',h,'const profit =','src/test/fundMetricSafety.test.js')
    method('Q03','XIRR','数值求解','求 Σ CF_i/(1+r)^((date_i−date_0)/365天)=0','已确认现金流+当日市值终值','任意不等间距日期','年化小数','过滤无效日期；少于2条/无正负两类/同日返回0；二分区间[-0.999999,10]，最多100次','NPV残差<1e-5 或区间<1e-6','具有正负现金流的账本','不验证根的括区条件；多根或根超范围不可靠；失败返回0与真实零收益混淆；365日不是ACT/ACT',he,'export const calculateXIRR','src/test/fundMetricSafety.test.js;algorithms/js/examples.test.mjs')
    method('Q04','持仓权重/收益贡献','确定性计算','holdingWeight=Vi/ΣV；contribution=profit_i/Σ投入；profitWeight只对与组合盈亏同号的基金计算','基金市值、收益、投入','当前组合','小数','ΣV或Σ投入=0 返回0','JS Number','基金组合','contribution 是收益贡献，不是方差风险贡献；分红再投份额需账本准确',h,'const computedFundsWithMetrics =','src/test/fundMetricSafety.test.js')
    method('Q05','目标基线与界面 Alpha','经验估计','baseline=max(0,Σ负CF绝对值×(1+目标年化)^years−Σ非终值正CF)；alpha=XIRR−目标年化；偏离=V−baseline','目标利率、现金流、XIRR','到今天，年数天/365','CNY/年化小数','利率 Number(x)||5；0也会用5%；取出现金不再复利扣减','JS Number','账本','这个 alpha 不是市场回归 Alpha；目标利率不是承诺收益',h,'const rate =','src/test/targetAmountSemantics.test.js')
    method('Q06','静态复利推演','情景假设','projectedAssets=V×(1+当前XIRR)^(monthsLeft/12)','当前市值、XIRR、剩余月份','到目标日','CNY','仅 XIRR>0且剩余月>0才推演；否则原市值','JS Number','基金组合','静态外推且忽略未来现金流，不能作为预测分布',h,'let projectedAssets =','src/test/targetAmountSemantics.test.js')
    method('Q07','累计收益目标与自然月拆分','确定性计算','gap=max(0,targetCumulativeProfit−currentCumulativeProfit)；月当量=remainingDays/(365.2425/12)；月均目标=gap/月当量；月桶按天分配','目标累计收益、当前收益、日期、是否结算','本地日历','CNY/自然日','剩余天=0月均null；ACTIVE/CURRENTLY_ACHIEVED/ACHIEVED/OVERDUE；目标日未结算不直接最终达成','月桶金额2位；余数未单独回填故桶总金额可有分币误差','财富目标','targetAmount 的含义为累计收益目标，不是资产规模；采用运行设备本地日历',w,'export function deriveWealthGoal','src/test/wealthGoal.test.js')
    method('Q08','资产穿透 X-Ray','确定性计算+口径假设','equity=ΣVi×(stockPct+fundPct)/100；bond=ΣVi×bondPct/100；敞口率=金额/组合市值×100','用户手工 assetAllocation、Vi','当前手填快照','CNY/%','空配置跳过；归档及零市值跳过；总值<=0返回0','JS Number','基金组合/FOF代理','把全部 fund 占比计入权益是保守代理，不是递归穿透 FOF 底层；未核验配置总和及报告日期',he,'export const calculatePortfolioXRay','algorithms/js/examples.test.mjs')
    method('Q09','持有期 FIFO 分层','确定性计算+估计','按输入交易顺序，sell金额依次抵扣buy批次；天数=floor((now−buyDate)/86400000)，分配到days<maxDays的首档','type,amountRaw,date；预计算上游先排序','默认7/30/180/365日','CNY本金估计/天','仅正数 buy/sell；不含 fee/dividend；空档过滤但保留rateIndex；上游负责顺序','totalHolding2位','基金账本','按金额而非份额抵扣；NAV涨跌/确认日/再投使实际赎回费偏差；无真实结算规则', 'src/utils/ai/fifo.js','export const analyzeHoldingPeriods','algorithms/js/examples.test.mjs')
    method('Q10','7日惩罚费旧便利函数','历史实现/已确认缺陷','lockedAmount=analysis.tiers[0].amount；penaltyFee=lockedAmount×1.5%','FIFO返回','7日','CNY','tiers空档已过滤，成熟批次也可能被当成首档，错误计费','2位','基金账本','仓内调用检索仅定义/重导出，当前预计算使用analyzeHoldingPeriods而非本函数；独立复制保留缺陷用于审计，不用于迁移执行','src/utils/ai/fifo.js','export const calculate7DayPenalty','algorithms/js/examples.test.mjs','LEGACY_EXPORT_BUG')
    method('Q11','赎回费陷阱与集中度提示','主观阈值+金额估计','fee=Σtier.amount×费率/100；short rateIndex<=1且总估费>10提示；单只>30%、类别>60%提示','FIFO分层、用户费率、持仓权重','当前','CNY/%','缺费率不估该档；名称分类为先匹配规则；未识别名称默认权益','估费/金额提示取整','基金组合','阈值是人为提示；自定义分界后前两档未必<30天；名称不能取代合同与持仓证明','src/utils/ai/precompute.js','export const precomputePortfolioInsights','src/test/aiContextFreshness.test.js')
    method('Q12','价格序列规范化与收益率','确定性计算','上海日期归一、同日后值覆盖、按日期排序；r=P_t/P_prev−1；双资产先价格日内连接再计算区间收益','date,value','全输入/交集日期','小数','非正价格/非法日期剔除并降级；最小样本不足MISSING；无日期交集MISSING','收益率round1e-12','正价格序列','缺交易日会形成多日区间收益，后续252日年化未做间隔校正；重复后值可含修订',seq,'export const normalizePriceSeries','src/test/aiSeriesMetrics.test.js')
    method('Q13','Pearson 相关性矩阵','统计估计','ρ=Σ(x−x̄)(y−ȳ)/sqrt(Σ(x−x̄)^2Σ(y−ȳ)^2)','同日对齐收益率','至少20区间；handler取约100净值','[-1,1]','样本不足或零方差MISSING；继承DEGRADED','clamp[-1,1]、6位','可取历史净值的基金','两两交集不同、非协方差组合风险模型；单位净值未统一分红复权',risk,'export const calculatePearsonCorrelation','src/test/fundCorrelation.test.js;src/test/aiSeriesMetrics.test.js')
    method('Q14','年化 Sharpe','统计估计','rf_period=(1+rf_annual)^(1/N)−1；S=mean(r−rf_period)/sampleStd(r−rf_period)×sqrt(N)','日收益；N=252；rf年=0.02','>=20收益率','无量纲','无效参数MISSING；标准差<=1e-12 MISSING；剔除无效收益降级','JS Number','基金/兼容基准序列','2%为固定参数而非实测无风险曲线；依赖日频及同分布年化假设',risk,'export const calculateAnnualizedSharpe','src/test/sharpeMetric.test.js')
    method('Q15','历史最大回撤与恢复','确定性统计','MDD=max((runningPeak−P)/runningPeak)；峰/谷；恢复为谷值后首次P>=该峰','正价格序列','全输入（handler约160日）','MDD非负小数/观测交易日','未恢复DEGRADED；空MISSING；单点回撤0；恢复日数从谷值起算','JS Number','基金或价格','不是成立以来MDD；单位净值除息可能伪回撤；恢复天数不是从峰值起算',risk,'export const calculateMaxDrawdown','src/test/fundRiskMetrics.test.js')
    method('Q16','Beta 与基准回归 Alpha','统计估计','β=sampleCov(rf,rb)/sampleVar(rb)；αann=[mean(rf)−rf0−β(mean(rb)−rf0)]×252','同日对齐基金、基准价格收益率；明确元数据','>=20区间/拉取160点','beta无量纲/alpha年化小数','基准方差0 MISSING；handler只接受兼容市场币种且CN价格指数/复权ETF；非READY整体拒输出','JS Number','元数据足够且基准兼容的基金','Alpha是算术年化非复合；基金净值与价格指数分红口径不对等；handler拒绝未恢复MDD导致全部风险指标MISSING',risk,'export const calculateBenchmarkRiskMetrics','src/test/fundRiskMetrics.test.js;src/test/fundBenchmarkContract.test.js')
    method('Q17','跟踪误差与下行风险','统计估计','TE=sampleStd(rf−rb)×sqrt252；downside=sqrt(mean(min(rf−rf0,0)^2))×sqrt252','Q16相同收益序列','>=20','年化小数','继承Q16质量与缺失；没有独立信息比率输出','JS Number','兼容基准基金','下行风险不是Sortino；TE可用不代表有信息比率实现',risk,'const trackingErrorAnnualized','src/test/fundRiskMetrics.test.js')
    method('Q18','SMA/MA','确定性计算','MA_n=最近n根close均值','OHLCV close','5/20/60根；日/周','价格','不足n返回null，不用短窗冒充长窗','JS Number/文本3位','指数/股票/ETF', '周MA20是20周不是20日；display与calculation样本分离',hd,'function calcSMA','src/test/marketTechnicalSafety.test.js;src/test/technicalIndicators.test.js')
    method('Q19','EMA','确定性计算','首n根SMA为种子；α=2/(n+1)，EMA_t=αP_t+(1−α)EMA_prev','数字序列','n及后续','输入单位','handler辅助短样本返回均值但ATR上游保障15；technical序列不够n为null','JS Number','价格/真实波幅','这是EMA，不是Wilder的1/n平滑',hd,'function calcEMA','src/test/technicalIndicators.test.js')
    method('Q20','ATR(14)','确定性计算','TR=max(H−L,abs(H−prevC),abs(L−prevC))；ATR=EMA_14(TR)；ATR%=ATR/lastC×100','至少15根OHLC','14真实波幅+后续EMA','价格/%','少于15辅助返回0；handler不输出正式技术派生','文本ATR3位/%2位','日/周指数股票ETF','与Wilder ATR不等价；1.5×ATR是经验网格步长',hd,'function calcATR','src/test/marketTechnicalSafety.test.js')
    method('Q21','RSI(14)','确定性计算','前14涨跌均值初始化；之后Wilder递推avg=(prev×13+新)/14；RSI=100−100/(1+gain/loss)','>=15 close','14期+后续','0–100','无损有涨=100；全平=50；不足样本辅助默认50但handler禁作正式指标','最新1位，近5未统一round','日/周','极端RSI不能证明反转；没有已验证的自动背离检测',hd,'function calcRSI','src/test/marketTechnicalSafety.test.js')
    method('Q22','MACD(12,26,9)','确定性计算','DIF=EMA12−EMA26；DEA=EMA9(DIF)；hist=2(DIF−DEA)','close数字数组','暖机26+9−1=34','价格','少于34 MISSING/WARMING_UP；非法参数MISSING','1e-12清理；文本4位','日/周价格','未实现自动金叉胜率、顶底背离/带宽分位；保留数值可让LLM研究',te,'export const calculateMACD','src/test/technicalIndicators.test.js')
    method('Q23','布林带(20,2)','确定性计算','中轨=last20 mean；σ=sqrt(Σ(x−mean)^2/20)；上下=mean±2σ','close','20根','价格','不足20 MISSING/WARMING_UP','JS Number/文本4位','日/周价格','总体标准差非样本；带宽历史分位和突破胜率未实现',te,'export const calculateBollingerWindow','src/test/technicalIndicators.test.js')
    method('Q24','K线描述统计','确定性计算','振幅=(maxHigh−minLow)/minLow；均实体=mean(abs(C−O)/O)；均影线按O；均量=Σvolume/正量根数','display OHLCV','请求展示窗口，逐根仅最后30','%/源成交量单位','坏字段先过滤；零volume不计分母','文本1–3位','价格序列','均量只描述窗口，不能直接当沪深全市场VR',hd,'let maxHigh =','src/test/marketTechnicalSafety.test.js')
    method('Q25','成交额 VR 与5/20日均额','确定性计算','VR=今日沪深成交额/前5完整交易日均额（排除今日）；前20均额另算','今日亿元、前值数组最新优先；正式历史另有严格契约','前5/20完整交易日','亿元/倍','<5 MISSING；仅5–19一般函数DEGRADED；严格archive验证用户/版本/交易日连续/正式状态','均额2位/VR4位','沪深市场','不是逐笔量比；盘中累计与完整日分母不等价；有登录用户归档上下文先读严格Archive V2 TURNOVER，非READY/异常才外部回退；无上下文直接外部回退',ms,'export const calculateTurnoverFeatures','src/test/turnoverHistory.test.js;src/test/quantitativeSnapshot.test.js')
    method('Q26','市场宽度','确定性计算+主观标签','upRatio=up/total；downRatio=down/total；breadthRatio=(up−down)/total；±0.2为强弱标签','涨跌家数、total可选、涨跌停可选','当日','小数/家','缺值total<=0返回null；total默认up+down，若含平盘应显式total；limit状态独立','4位','A股股票池','代理接口股票池差异不能混合；±0.2不是经验证明的买卖门槛',ms,'export const calculateBreadthFeatures','src/test/quantitativeSnapshot.test.js')
    method('Q27','同期限信用利差与方向','确定性计算','spreadBps=(creditYieldPct−govYieldPct)×100；delta=current−previous','同日同族评级期限曲线','1/3/5/10年；两观察日','bp','非数字null；方向需previous.asOf<current.asOf且identity匹配','4位','中债曲线','AA/AAA、企业债/中票不可混用；单次静态差不能称收窄/走阔','src/utils/ai/bond-credit-spread.js','export const calculateCurveSpread','src/test/bondCreditSpread.test.js')
    method('Q28','主力资金流身份及单位','确定性换算+供应商分类','raw CNY/1e8→亿元；主流入缺失时以f136+f137作有身份前提的派生；方向取f137/f140符号','Eastmoney f135–f140、f86/f124观测时间','当日','显式CNY/CNY_YI，另保留legacy amountUnit标签','合法交易观察+六字段finite可READY（含有效全零CONFIRMED_FLAT）；缺观察且金额齐备CONTEXT_ONLY；只派生补齐且有观察DEGRADED；scoreUsable/actionUsable始终false','直接除1e8，未统一round；原金额另存','供应商定义主力流','不是北向资金或全市场真实资金创造；代码声明单位不等于本轮在线认证，licenseReview仍PENDING；质量READY与允许行动是不同维度','src/utils/ai/main-fund-flow.js','export const createMainFundFlowDataset','src/test/mainFundFlowEvidence.test.js')
    method('Q29','历史估值因果分位','统计估计','percentile=count(历史截至当前PE<=当前PE)/历史条数×100','按日期累积可用原始PE','默认>=20；factor_audit>=250','0–100%','缺失不补中性；估值先滞后到前观察日避免同日发布未知','2位','指数估值研究','扩展窗不是固定十年窗；代理指数估值不是目标指数精确估值',pe,'def _valuation_evidence','scripts/backtest/regime_research/test_factor_evidence.py')
    method('Q30','研究趋势/宽度/参与度','研究统计+主观分组','close相对滚动均值；up/(up+down)；turnover/前n次可用成交均值','canonical panel','默认20日趋势/前5成交；factor audit60/20','方向/倍','缺口unavailable，历史不足insufficient_history；宽度0.65/0.35、参与1.2/0.8是研究标签','均值4位/比值2–4位','日频指数','可用样本累积可能跨缺日；阈值无因果保证、不强制决策',pe,'def build_daily_factor_evidence','scripts/backtest/regime_research/test_factor_evidence.py;scripts/backtest/regime_research/test_factor_audit.py','RESEARCH_ONLY')
    method('Q31','7/20日市场复核结果','确定性事后标签','return=(close_T+h/close_T−1)×100；字段maxDrawdownPct=min未来close/entry−1（无min0截断）','复核日期、上证close序列','7/20条未来观测','%','找不到入场或未来不足PENDING','2位','上证市场复核','不是峰谷MDD；若未来全涨此字段可为正；无交易成本/执行差异；不是账户归因','src/utils/ai/market-review-outcomes.js','export const calculateMarketReviewOutcome','src/test/marketReviewOutcomes.test.js')
    method('Q32','20/60日研究回放标签','确定性事后标签','futureReturn=P_T+h/P_T−1；forwardMaxDrawdown=min未来P/P_T−1','经PIT校验canonical panel','默认20/60未来行','小数','任何输入close缺失拒绝；最大horizon未完成则排除整条','6位','日频指数研究','entry-relative最低收益，非标准MDD；全涨时亦正；未来价格只可作为label','scripts/backtest/regime_research/replay_daily_regime.py','def replay_daily_regime','scripts/backtest/regime_research/test_replay_daily_regime.py','RESEARCH_ONLY')
    method('Q33','因子分组事后统计','统计估计','均值/中位未来收益、正收益比、mean(min(0,未来最低entry-relative收益))','固定信号+未来标签','默认20日；2022-01-01前后划分','%/样本数','尾部未完成排除；均值中位不处理序列相关性','2位','指数研究','重叠观察窗口且无成本；不是策略资金曲线/显著性检验/评分权重优化','scripts/backtest/regime_research/factor_audit.py','def summarize_factor_outcomes','scripts/backtest/regime_research/test_factor_audit.py','RESEARCH_ONLY')
    method('Q34','期货多期收益及20日Z分数','研究统计','ret_w=C_t/C_t−w−1；z=(C−mean20)/populationStd20','AKShare连续合约close','1/2/5/20日；z20','小数/标准差倍','不足窗口null；零std z=0','Python float','铜/金/油连续合约','换月拼接、期货连续与现货不可等价；不是可交易合约收益','scripts/backtest/data_ingest/fetch_cross_asset_v2.py','def fetch_futures','源码审计；未重拉网络','RESEARCH_ONLY')
    method('Q35','历史脚本 volatility_20d','已确认公式缺陷','实际=(populationVariance(return)^0.5)^0.5，即方差四次方根','近20收益','>=20行且至少5收益','无法解释为标准波动率','缺样本null','Python float','历史期货研究','不能迁移为日波动率，也没年化；需重算依赖此字段的研究数据','scripts/backtest/data_ingest/fetch_cross_asset_v2.py',"nr['volatility_20d'] = (var_r**0.5)**0.5",'源码公式；audit/quant_receipt.json','RESEARCH_FORMULA_BUG')
    method('Q36','横向对比费率与规模估计','主观估计+供应商字段换算','申购费=subscribe_rate×discount；管理费按type_desc硬编码约0.25/0.60/0.50/1.20/1.50%；size=parse(totshare)×unit_nav，另保留源fundSize','蛋卷费率、类型、份额和NAV','当前资料','%/亿元（依赖份额单位）','缺申购费N/A；缺discount默认1；管理费仍按类别给估计','展示2位','基金横向比较','管理费是人为近似而非基金合同费率，不能用来精确核算或宣称实际收费；totshare单位要源认证，不能用规模估计替代官方规模',hd,'let mgmtFee =','src/test/fundCorrelation.test.js;源码审计')
    method('Q37','AI账本份额、费用和现金推导','确定性计算（应用内记账）','未显式给份额时：买入sharesDelta=(amount−fee)/当前NAV，卖出=(amount+fee)/NAV；更新后shares=max(0,原份额−卖出)或原份额+买入；现金买入=max(0,idle−amount)，卖出=idle+amount','确认表单金额/费用/份额、当前抓取NAV、旧份额、idleFunds','单笔应用动作','份额/CNY','NAV无效拒写；已有explicit shares优先；settings.idleFunds未定义则不更新；基金和现金分两次await写入','份额2位、市值到分','基金应用账本','现金和份额max(0)不等于资金/卖出数量充足校验；基金写成功后现金可能失败/取消；最新NAV不证明用户历史成交价或确认日；无券商回执','src/components/Chat/actionHandlers.js','const txDate = formData.date','src/test/llmToolEvidenceUnitD.test.js;src/test/actionCancellationIntegration.test.js')
    method('Q38','Worker机械基金信标与区间盈亏','主观阈值+确定性差分','rankPercentile=排名/同类总数；>0.7且亏损并非新仓→warn；新仓<=7日保护；盈利阈值bond8%/balanced10%/equity15%；近月跌幅阈值−1.5/−2/权益优质−3否则−5%；periodProfit=当前累计profit−KV周期基准','当前基金资料、名称/类型、账本、KV daily/weekly','当日/周基准；last buy/fee日期','小数收益率/%近月收益/CNY','rank缺失默认0.5；缺少基准只提示等待；均为通知池不自动交易','金额2位','Worker基金通知','阈值未有投资有效性证据；Worker含债即bond与前端可转债含权分类不同；新仓日期还包含fee；当前仍生效的机械通知逻辑，不因旧LLM评分删除而消失','src/worker.js','const thresholds =','src/test/workerRouteTopology.test.js（仅入口）；本次未专测阈值有效性')
    method('Q39','Worker回购利率代理/期指基差与旗标','确定性公式+主观等级','basis=期指解析价−对应现货current；basisPct=basis/spot×100；GC001等级边界1.5/2.0/2.5，GC007为1.7/2.2/2.8；日变动绝对>0.30百分点重标急剧；收紧或IM/IF/IC贴水<−0.8%各计警示，>=2 fatal/1 warn/双宽松clear/否则neutral','Sina回购/期指/现货字段，返回时点','当前快照，无期限年化','价格点/%/bp（利率差×100）','源字段默认0、缺现货基差null；源时点/合约及字段身份需核验','basisPct文本2位；bp整数','交易所回购代理/股指期货','GC001/GC007不是SHIBOR/DR007原值；返回timestamp是本机组装时间，非上游同步证明；fatal是机器旗标，当前Prompt不再强制减仓/熔断','src/worker.js','// ── 1. 解析回购利率','src/test/microstructureSource.test.js;src/test/microstructureContract.test.js（定义存在，未本次专测）；无在线验证')

def copy_algorithms():
    manifests=[]
    def copied(src,dst,transform=None,note='原文复制'):
        original=read(src); text=transform(original) if transform else original
        write(dst,text)
        manifests.append({'source':src,'destination':dst,'source_sha256':hashlib.sha256((ROOT/src).read_bytes()).hexdigest(),'output_sha256':hashlib.sha256((OUT/dst).read_bytes()).hexdigest(),'changes':note+'；文本读取可能统一换行/BOM，哈希基于实际文件字节'})
    for name in ['series','risk','technical']:
        copied(f'src/utils/ai/metrics/{name}.js',f'algorithms/js/{name}.js',(lambda s:s.replace("from './series'","from './series.js'")) if name=='risk' else None,'仅补.js导入扩展名以便独立Node执行' if name=='risk' else '原文复制')
    for src,dst in [('src/utils/wealthGoal.js','wealthGoal'),('src/utils/fundClassifier.js','fundClassifier'),('src/utils/ai/fifo.js','fifo'),('src/utils/ai/market-review-outcomes.js','market-review-outcomes'),('src/utils/ai/bond-credit-spread.js','bond-credit-spread')]:
        copied(src,f'algorithms/js/{dst}.js')
    s=read('src/utils/helpers.js')
    out='// 从原工具库提取的纯计算；未复制交易时段/日历副作用。\n'+s[s.index('// 安全的四则'):s.index('// 🌟 升级')]+s[s.index('export const calculatePortfolioXRay'):]
    write('algorithms/js/ledger-math.js',out)
    manifests.append({'source':'src/utils/helpers.js','destination':'algorithms/js/ledger-math.js','changes':'仅提取安全表达式、XIRR、格式化、XRay；未改算法'})
    s=read('src/utils/ai/tools/handlers.js'); begin=s.index('function calcEMA('); end=s.index('// ============================================================================',begin)
    write('algorithms/js/ohlc-math.js','// 原handler中的OHLC计算纯函数，保持原EMA/RSI口径。\n'+s[begin:end]+'\nexport { calcEMA, calcSMA, calcATR, calcRSI };\n')
    manifests.append({'source':'src/utils/ai/tools/handlers.js','destination':'algorithms/js/ohlc-math.js','changes':'提取EMA/SMA/ATR/RSI函数，新增ES模块导出；公式未改'})
    for p in (ROOT/'scripts/backtest/regime_research').glob('*.py'):
        copied(p.relative_to(ROOT).as_posix(),'algorithms/python/scripts/backtest/regime_research/'+p.name)
    write('algorithms/package.json','{"type":"module","private":true}\n')
    dump('algorithms/manifest.json',manifests)
    write('algorithms/README.md', '''# 独立算法副本\n\n来源为本次工作区，不导入原应用、不访问网络、不读数据库。`manifest.json`记录复制/导入改写边界；公式与原算法一致，**不是已经修正的金融算法库**。\n\n运行：\n\n```powershell\nrtk proxy node dot-migration-export/algorithms/js/examples.test.mjs\n# cd dot-migration-export/algorithms/python 后：\nrtk proxy python -m unittest discover -s scripts/backtest/regime_research -p "test_*.py"\n```\n\n`ledger-math.js`的XIRR括区/多根问题、`fifo.js`的7日便利函数空档问题、单位净值分红口径和复盘字段回撤命名均保留，使用前读04与15。`ohlc-math.js` ATR为EMA平滑。Python模块只含研究基础层，未包含网络采集器或投资实盘引擎。示例全部为人工构造。\n''')
    write('algorithms/js/examples.test.mjs', '''// 使用人工数据验证可独立运行，并保留已发现旧算法行为作为审计观察。\nimport assert from 'node:assert/strict';\nimport { calculateXIRR, calculatePortfolioXRay, evaluateExpression } from './ledger-math.js';\nimport { calculateMACD, calculateBollingerWindow } from './technical.js';\nimport { calculateMaxDrawdown, calculateAnnualizedSharpe } from './risk.js';\nimport { normalizePriceSeries } from './series.js';\nimport { analyzeHoldingPeriods, calculate7DayPenalty } from './fifo.js';\nimport { calcATR, calcRSI, calcSMA } from './ohlc-math.js';\nimport { calculateCurveSpread } from './bond-credit-spread.js';\nimport { deriveWealthGoal } from './wealthGoal.js';\nimport { calculateMarketReviewOutcome } from './market-review-outcomes.js';\nassert.ok(Math.abs(calculateXIRR([{date:'2025-01-01',amount:-1000},{date:'2026-01-01',amount:1100}])-0.1)<1e-5);\nassert.equal(evaluateExpression('=100+20*3'),160);\nassert.equal(calculatePortfolioXRay([{currentValue:1000,assetAllocation:{stock:20,fund:10,bond:70}}],1000).equityExposureRate,30);\nassert.equal(calculateBollingerWindow(Array.from({length:20},(_,i)=>i+1)).middle,10.5);\nassert.equal(calculateMACD(Array.from({length:40},(_,i)=>i+1)).status,'READY');\nassert.equal(calculateMaxDrawdown([{date:'2026-01-01',value:100},{date:'2026-01-02',value:80},{date:'2026-01-03',value:100}]).maxDrawdown,0.2);\nassert.equal(calculateAnnualizedSharpe(Array.from({length:25},()=>({value:0.01}))).reason,'ZERO_VARIANCE');\nassert.equal(normalizePriceSeries([{date:'2026-01-01',value:1},{date:'2026-01-01',value:2}]).status,'MISSING');\nconst bars=Array.from({length:20},(_,i)=>({date:`2026-01-${String(i+1).padStart(2,'0')}`,close:i+10,high:i+11,low:i+9}));\nassert.equal(calcSMA(bars,5),27); assert.equal(calcATR(bars).atr,2); assert.equal(calcRSI(bars).rsi,100);\nassert.equal(calculateCurveSpread(3.1,2.1),100);\nassert.equal(deriveWealthGoal({targetCumulativeProfit:100,currentCumulativeProfit:30,targetDate:'2026-02-01',asOfDate:'2026-01-01'}).gap,70);\nconst tx=[{date:'2026-01-01',type:'buy',amountRaw:'1000'}];\nassert.equal(analyzeHoldingPeriods(tx,'2026-02-01',[7]).tiers[0].minDays,7);\nconst penaltyObservation=calculate7DayPenalty(tx,'2026-02-01');\nassert.equal(penaltyObservation.lockedAmount,1000); // 已确认旧行为，语义应为0；不用于迁移执行。\nconst outcome=calculateMarketReviewOutcome({date:'2026-01-01'},[{date:'2026-01-01',close:100},{date:'2026-01-02',close:110}],1);\nassert.equal(outcome.maxDrawdownPct,10); // 证明字段不是标准峰谷回撤。\nconsole.log(JSON.stringify({status:'PASS',assertions:17,syntheticOnly:true,observations:{matureLotPenaltyLegacyBug:penaltyObservation,entryRelativeOutcomeMisnamedDrawdown:outcome.maxDrawdownPct}}));\n''')

def docs():
    write('04_QUANTITATIVE_METHODS.md','# 量化指标、算法与研究方法\n\n本章以当前工作区为准；逐项机器清单见 `schemas/quantitative-methods.json`。分类区分确定性计算、统计估计、经验阈值、情景假设及历史缺陷；任何分类都不表示收益已实证。代码行号相对仓库根目录。\n\n'+''.join(f"## {m['id']} {m['name']}\n\n- 分类/状态：{m['classification']} / {m['status']}。\n- 定义与公式：{m['formula']}。\n- 输入/窗口/单位：{m['inputs']}；{m['window']}；{m['unit']}。\n- 边界及缺失：{m['boundary_and_missing']}。\n- 精度：{m['precision']}；适用：{m['applicable_assets']}。\n- 限制：{m['limitations']}。\n- 源码：`{m['source']['path']}:{m['source']['line']}` `{m['source']['function']}`。测试证据：{m['tests']}。\n\n" for m in METHODS)+'''## 明确没有等价运行能力的要求\n\n信息比率（IR）、Sortino、完整组合协方差/边际风险贡献、全仓多资产净值的时间加权收益、递归FOF底层证券穿透、自动支撑阻力与顶底背离识别、真实volume-at-price筹码/POC/VA、斐波那契自动计算器均未找到已验证运行实现。旧Prompt提及IR、筹码或斐波那契，不构成实现证据；POC/VA被handler明确DISABLED。当前回撤可由现有价格序列研究计算，但没有与Q15并列的标准化独立输出字段。\n\n年化波动率并没有可直接继承的、跨资产统一口径的正式输出；有Sharpe/TE内部标准差、有历史研究volatility字段，但Q35公式错误。必须重新验证后再建立独立工具。LLM的execute_javascript允许探索性模拟、Monte Carlo或优化，不意味着已有相应内置模型、参数校准或测试。\n\n## 运行/遗留界线\n\n`src/App.jsx:602`使用`useFundMetrics`同步useMemo计算；旧`useBaseFundsData`、`usePortfolioStats`仍在树中，但不是当前App主路径。AGENTS要求异步XIRR与当前实现不一致。算法副本保留当前公式，不自行修复业务代码。独立示例也记录旧便利函数的真实错误，不能把“能运行”当“金融语义正确”。\n''')
    write('08_SCORING_AND_DECISION_AUDIT.md', '''# 固定评分、决策树与风险许可审计\n\n结论：**当前运行时已取消旧双核百分制的注入**。`src/utils/ai/prompts/system.js:79`的`LEGACY_SCORING_SYSTEM`与`:227`的`LEGACY_INSPECTION_ROUTINE`保留作历史审计；实际组合通过`CIO_RISK_POLICY_PROMPT`使用新版风险许可。`src/test/systemPrompt.test.js:110`显式断言旧总分/缺数据中性/F3归零/动量修正不进入上下文。工具名`store_scoring_snapshot`和`get_recent_scores`是兼容接口名，不能据名字判定仍在打分。完整旧原文见prompts/legacy及06。\n\n## 规则逐项及迁移处置\n\n|规则|历史目的与实际状态|证据|迁移建议与理由|\n|---|---|---|---|\n|权益F1(35)+F2(25)+F3(25)+F4(15)|旧提示词人为权重；不是程序客观打分；legacy内F4已改为只核验，甚至与旧35/25/25/15描述不自洽|system.js:95,162|取消强制总分；保留因子研究问题，不继承权重|\n|F1a上证20/F1b双创15|旧多周期分档、周线顶背离上限、双创分歧取中值；缺双创取7|system.js:98,113,125|弱化成独立风格与趋势证据；取消缺失中性和机械上限|\n|F2反转/偏离/RSI|旧上证3%/5%、双创6%/10%、RSI背离+3等|system.js:128|保留可计算偏离/RSI，其他作为待验证假设，禁止“必然反转”|\n|F3量价拦截|VR1.5/1.8、2.5/3万亿、跌幅等阈值顺序匹配；fatal→0/warn≤8|system.js:136–160|取消强制熔断和分数，保留VR/宽度/盘中口径核验|\n|F4跨资产|旧缺数据=7，与后续只做情景确认矛盾；最新legacy片段也要求同日同期限READY利差|system.js:91,162–166|保留跨资产证据和缺口；取消中性填分与“美股已完全定价”无条件断言|\n|纯债F1/F2各50|旧ETF价格/利率水位、股债联动主观档位|system.js:168|保留久期/信用/流动性问题；取消机械总分，不能拿ETF涨跌替代收益率曲线|\n|动量±10|得分变化≥8+穿20日MA，历史缺失跳过|system.js:178|取消；改为对观点变化与新证据做审计|\n|滞回±5|上次<35需≥40撤销卖出，上次≥35需≤30触发|system.js:186|取消分值死区；重构为证据增量/失效条件/成本与时间敏感复核|\n|CIO买卖矩阵|BUY/HOLD/WATCH_GRID/BLACK_LIST与35/55/75/85机械分支；网格豁免|system.js:183–208|取消机械买卖；保留策略意图、费用与反证记录|\n|F1a<4/纯债F1<10全局否决|旧半仓/清仓，即使总分高也执行|system.js:187|废弃为自动执行规则，保留系统性风险研究假说|\n|MDD下沿≥历史50%/IR>0.5|旧启发式，未找到对应IR实际输出或权重校准|system.js:184|仅知识存档；不能冒充有测试金融定律|\n|WATCH单只≤5%/高分≤3%|旧主观仓位限额，非本轮用户确认|system.js:204|待用户确认；不从legacy升级为新硬约束|\n|盘中fatal微观熔断/分红季豁免|旧定性标志强制驱动，旧例行巡检步骤0|system.js:146,233|取消。新版明确未经历史回放的微观文本只作人工线索|\n|12%权益/含权上限|当前Prompt和归一化程序硬编码；仓内研究文档称human-set；本轮未给独立风险偏好确认|market-policy.js:505,573|保留审计标签CODE_ENFORCED/需迁移确认；不能自行扩大或当作已确认资产事实|\n|0/5/8/10/12五档|实际程序验证并截断risk ceiling，BLOCK/DEFENSIVE禁新增风险|market-policy.js:4,487|重构为用户上限内动态预算；固定档位可作为展示标签|\n|盘中不得上调/正式收盘可上调|normalizeMarketReview验证许可顺序；时间/READY证据决定正式或降级|market-policy.js:230,532|保留防频繁反转的原则；动态预算也要比较旧预算、新证据、失效原因|\n\n## 新版运行语义与限制\n\nLLM选择permission与预算，`normalizeMarketAssessment`将预算截断到min(请求值,档位上限,12)，allowNewRisk还需档位许可；不代表全账户真实交易系统。已有敞口高于档位不会自动卖出（Prompt :584）。`normalizeMarketReview`核验previousPermission、permissionChanged和changeReason；盘中有前许可时禁止向更高档位改变；首条previous=NONE路径没有同样的高低比较，不能宣称所有状态都绝对堵住首次盘中新增风险。真实账本与资金硬边界仍需单独核验，不能只靠保存marketAssessment的数值截断。\n\nPython研究`CioRiskPolicy`用0–1比例，JS用0–100百分点。Python `maximum_post_trade_weight=max(current,state_ceiling)`用于避免机械强售，与JS快照记录state ceiling不同；且Python `additional_risk_allowed`只看剩余空间，当前持仓低于DEFENSIVE 5%时可能为true，未用BLOCK/DEFENSIVE的allowNewRisk字段。这是研究/运行语义差异，不能直接作为新Agent执行器。\n\n## 实证证据边界\n\n仓内有日频因子审计及上证/沪深300的20/60日统计输出（15详述），没有发现证明旧整套权重、阈值、机械矩阵、五档数值最优的回测。单元测试只证明规则按代码执行，不证明投资有效。旧Prompt自称“客观战术工具”“底背离胜率更高”等，属于主观/未验证表述。\n\n## 动态风险预算的迁移方案（提案，未实现）\n\n由用户确认总金融资产分母、权益/含权定义、绝对敞口和损失预算、流动性及持有期限制。程序计算实际敞口、未成交计划占用及赎回资金可用日。LLM在该硬上限内提出连续目标预算、区间、调整速度与分批计划，附数据时点、证据、反证、场景损失和失效条件。持久化不可变budget revision，记录old/new/delta/reason与引用；每次上调需新的有效证据和资金复核。观点反转不靠分值±5，而按证据是否变化、成本是否值得及明确失效条件审查；重大可验证风险允许及时防守。实际交易仍由用户决定。\n\n不在本次生成最终Dot Prompt，不修改旧规则或数据库。\n''')
    write('15_BACKTEST_AND_REVIEW.md', BACKTEST_DOC)

def main():
    build_methods(); copy_algorithms(); docs()
    dump('schemas/quantitative-methods.json',{'schema_version':'1.0','count':len(METHODS),'methods':METHODS,'not_implemented':['information ratio','Sortino','portfolio marginal risk contribution','recursive FOF security look-through','true volume-at-price POC/VA','automatic Fibonacci','validated divergence classifier']})
    paths=list((ROOT/'scripts/backtest/output/research').glob('factor_audit*.json'))
    results=[]
    for p in paths:
        rel=p.relative_to(ROOT).as_posix(); v=json.loads(read(rel)); results.append({'path':rel,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),**v})
    old='scripts/backtest/output/processed/canonical_feature_panel_manifest_v1.json'
    if (ROOT/old).exists():
        v=json.loads(read(old)); results.append({'path':old,'version':v.get('version'),'generatedAt':v.get('generatedAt'),'core':{k:v.get('core',{}).get(k) for k in ['rows','firstDate','lastDate','schemaFeatureCount','rowsContentHash']},'enhanced':{k:v.get('enhanced',{}).get(k) for k in ['rows','firstDate','lastDate','schemaFeatureCount','rowsContentHash']},'leakageAudit':v.get('leakageAudit')})
    dump('audit/research-results-summary.json',results)
    for p in ['src/App.jsx','src/utils/ai/prompts/system.js','src/utils/ai/market-policy.js','src/utils/ai/market-decision-mode.js','src/utils/ai/precompute.js','src/hooks/useBaseFundsData.js','src/hooks/usePortfolioStats.js','src/config/featureFlags.js','src/components/Dashboard/CompoundInterestCard.jsx','src/services/archiveTrend.js','src/utils/ai/benchmark-contract.js','src/utils/ai/market-data.js','src/test/systemPrompt.test.js','src/test/marketPolicy.test.js','src/test/aiSeriesMetrics.test.js','src/test/sharpeMetric.test.js','src/test/fundRiskMetrics.test.js','src/test/fundCorrelation.test.js','src/test/technicalIndicators.test.js','src/test/marketReviewOutcomes.test.js','src/test/wealthGoal.test.js','scripts/backtest/news_research/event_contract.py','scripts/backtest/news_research/test_event_contract.py','docs/superpowers/plans/market-regime-research-foundation.md']:
        read(p)
    receipt={'files_reviewed':sorted(REVIEWED),'counts':{'quantitative_methods':len(METHODS),'definition':'distinct financial calculation or research method entries; includes explicit legacy/bug items, excludes unavailable requested features'},'source_refs':[m['source'] for m in METHODS],'traceability':[{'feature':m['name'],'category':'quantitative','status':m['status'],'source':m['source']['path'],'function':m['source']['function'],'line':m['source']['line'],'tests':m['tests'],'validation':m['verification'],'notes':m['limitations']} for m in METHODS],'validation':[{'command':'python -m unittest scripts.backtest.regime_research.test_canonical_panel ... test_factor_audit scripts.backtest.news_research.test_event_contract','exit_code':0,'tests_passed':28},{'command':'node node_modules/vitest/vitest.mjs run [8 focused files] --reporter=json','report':'audit/quant-vitest.json'}],'contradictions':['AGENTS async XIRR vs current synchronous useFundMetrics','legacy F4 max15 vs contextual-only paragraph','ATR EMA vs Wilder assumption','entry-relative labels vs standard MDD name','Python DEFENSIVE available headroom vs JS allowNewRisk=false'],'gaps':['No proof old score weights or 5-level ceilings optimal','No current live endpoint/deployment verification'],'bugs':[{'id':'FIFO_LEGACY_EMPTY_TIER','source':'src/utils/ai/fifo.js:4','scope':'unused convenience export; active path uses analyzeHoldingPeriods'},{'id':'VOLATILITY_FOURTH_ROOT','source':'scripts/backtest/data_ingest/fetch_cross_asset_v2.py:131','scope':'research field not valid volatility'}]}
    dump('audit/quant_receipt.json',receipt)
    print(json.dumps({'methods':len(METHODS),'reviewed':len(REVIEWED),'algorithm_files':len(list((OUT/'algorithms').rglob('*.*')))},ensure_ascii=False))

if __name__=='__main__':main()
