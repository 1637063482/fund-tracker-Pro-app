# 历史研究、回放与复盘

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

## 历史批处理与数据基础审计辅助脚本

`scripts/backtest/data_ingest/run_all.py:28–36,53–91`只顺序执行6个默认脚本：kline、valuation、breadth、macro、bond、microstructure，每个子进程600秒超时，非零/异常记录后继续，不是常驻调度器。北向历史已从默认列表移除；新cross_asset/credit_spread V2和通达信解析并非都由此入口执行，因此“统一入口”不等于覆盖所有研究脚本。

`audit_historical_data_foundation_v2.py:25–64`统计JSONL行数/首末日期，并把通达信与参考宽度按日期内连接，对up/down/flat给Pearson相关、MAE=mean(abs(left−right))和偏差=mean(left−right)，对up/(up+down)另给相关/MAE及“是否>0.5”的方向一致率。这是源口径对照，不证明样本独立、全股票池相同或点时可得。其reader把非标准NaN常量转为None；行数/日期覆盖不等于数值无缺失。未在本次重跑该脚本或其数据集。

`smoke_test.py:15–49`检查MAIN_FUND_FLOW与旧Northbound输出命名空间：拒绝旧北向文件中混入f136–f140，拒绝旧snapshot文件名，要求主力流score/action均false。它是本地输出的烟测定义，本次未运行，不能把存在脚本写成已经通过。

旧P2 manifest的42/46字段记录不等于当前仓库中找到其完整特征面板构造器；本次未确认每个旧特征可从当前脚本逐行重建，故只保留元数据与限制，不据字段名编造历史RSI/MACD/波动率公式。
