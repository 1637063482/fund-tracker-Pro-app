# Batch 1：不可靠金融输出立即止血

## 目标

在算法完全修复前，阻止伪信用利差、错误 MACD、伪 POC/VA、错误相关矩阵和风险指标进入 LLM 决策。该批次只做安全禁用与准确降级，不接入新数据源。

## Task 1.1：禁用伪信用利差

**Files:** `src/utils/ai/tools/handlers.js`、`src/utils/ai/tools-definitions.js`、`src/utils/ai/prompts/system.js`、`src/test/bondMarketTool.test.js`。

1. RED：企业债 +0.20%、国债 +0.05% 时不得生成 15bp 或“利差收窄/走阔”。
2. RED：无真实收益率/利差源时输出 `DISABLED` 和“指数涨跌不是信用利差”。
3. 删除 `corpPct - govPct` 及方向性文案；指数表现可保留但单位和含义分开。
4. GREEN：`rtk npx vitest run src/test/bondMarketTool.test.js --no-file-parallelism --maxWorkers=1`。

**Commit:** `fix(ai): disable false credit spread output`

## Task 1.2：禁用错误 MACD 和 POC/VA

**Files:** `src/utils/ai/tools/handlers.js`、`src/utils/ai/tools-definitions.js`、`src/test/marketTechnicalSafety.test.js`。

1. RED：当前 K 线工具不得向 LLM 输出 MACD、POC、VA 或“筹码分布”。
2. 保留可验证的 OHLCV、MA、ATR、RSI；布林分位改为实际窗口标签或暂时降级。
3. 明确日线 OHLCV 不能还原真实 volume-at-price；未来最多命名为“按收盘价归集的成交量近似直方图”。
4. GREEN：运行新增测试和 `src/test/marketData.test.js`。

**Commit:** `fix(ai): suppress invalid macd and volume profile signals`

## Task 1.3：禁用相关矩阵和风险决策输出

**Files:** `src/utils/ai/tools/handlers.js`、`src/utils/ai/tools-definitions.js`、`src/test/fundMetricSafety.test.js`。

1. RED：`get_fund_comparison` 不再输出当前相关矩阵或据此评价分散度。
2. RED：`get_fund_risk_metrics` 在新算法上线前返回 `DISABLED`，不得输出 Beta/MDD/恢复天数/IR。
3. 基础基金资料和原始净值序列可继续返回，但必须标明哪些衍生指标已禁用。
4. GREEN 后运行工具注册 parity 测试，确保定义与 handler 无缺项。

**Commit:** `fix(ai): gate unreliable comparison and risk metrics`

## Task 1.4：更新能力声明和回归保护

**Files:** `src/utils/ai/prompts/system.js`、`src/utils/ai/prompts/analysis.js`、`src/test/systemPrompt.test.js`。

1. Prompt 不得声称已提供被禁用指标。
2. 缺指标时只能要求补证或使用原始序列，不得心算替代。
3. 将禁用原因和预计恢复条件写入工具结果。

**Batch exit gate:** 五类不可靠输出均不可进入 LLM；禁用行为有测试，且不影响安全的原始数据读取。
