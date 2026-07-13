# 双核打分系统改进方向报告

> 生成日期: 2026-07-03
> 最后更新: 2026-07-03
> 状态: 双系统并行验证阶段（V1 旧系统 + V2 预测系统已上线）
> 代码版本: v1.10.0 (双系统并行)

---

## 目录

1. [当前架构概述](#1-当前架构概述)
2. [诊断：五个结构性问题](#2-诊断五个结构性问题)
3. [Gemini 分析的交叉验证结论](#3-gemini-分析的交叉验证结论)
4. [改进方案分级](#4-改进方案分级)
5. [P0 快速修复（1-2 小时）](#5-p0-快速修复1-2-小时)
6. [P1 短期优化（1-2 天）](#6-p1-短期优化1-2-天)
7. [P2 架构级重构（1-2 周）](#7-p2-架构级重构1-2-周)
8. [附录：受影响的文件清单](#8-附录受影响的文件清单)

---

## 1. 当前架构概述

### 脑体分离设计

```
[数据层]                       [JS 决策树]                  [LLM]
market-data.js ──→ scoring-tree.js ──── 预判块注入 ──→ system.js
  F3 量价数据           classifyF1a()              ±1 语义调整
  多周期K线             classifyF1b()              F1a:20 + F1b:15
  涨跌家数              classifyF2()               F2:25 + F3:25 + F4:15
  微观结构              calcVRAndIntercept(F3)     动量修正 ±10
  跨资产数据            classifyF4()               CIO 矩阵判定
                       classifyBondF1/F2()
                              │
                              ▼
                    auto-tuner.js (Track B, 静默)
                      └─ OLS Walk-Forward 校准权重
                    backtest.js (Track A, LLM 工具)
                      └─ 方向准确率 + 前向衰减
```

### 当前权重体系

| 因子 | 默认 Max | 职责 | 时间尺度 |
|------|----------|------|----------|
| F1a 上证赔率 | 20 | 宏观估值 + 均线位置 | 中长期 |
| F1b 双创校验 | 15 | 创业板/科创50配合 | 中长期 |
| F2 微观反转 | 25 | 超跌/背离/企稳形态 | 短线 |
| F3 量价验证 | 25 | VR + 拦截器链 | 短线 |
| F4 跨资产 | 15 | 汇率/商品/利差 | 中长期 |

---

## 2. 诊断：五个结构性问题

### 问题 A：F1b `corrAdj` 相关性衰减 + scoreRange 公式 bug ⚠️ P0

**文件**: `src/utils/quant/scoring-tree.js:568-574`

```js
const corrAdj = correlationWithSH > 0.85 ? 0.6  // ← 0.6x！惩罚太强
```

当双创与上证相关系数 >0.85（跟随行情）时 baseScore 打 6 折。但 F1b 的职责是**校验/确认**上证信号，跟随时应该维持分数而调整 confidence，而非主动衰减分数值。

**雪上加霜**：scoreRange 下界公式 `14 * corrAdj * 0.5` 存在多余的 `*0.5`（疑似复制粘贴残留），导致下界最低可到 3/15，与 F1b 偏空档位 (0-4) 严重重叠。

**影响范围**：F1b 的有效区分度几乎丧失，导致回测中 F1b 方向准确率接近随机。

---

### 问题 B：F3 拦截器链过度敏感 + 语义误判 ⚠️ P0

**文件**: `src/utils/quant/scoring-tree.js:402-411`

```js
if (shChange > 0.005 && downCount > upCount * 2) {
  score: 2, f3Cap: 3, f1CapIfAbove25: 25  // ← 三重惩罚
}
```

| 问题 | 表现 | 后果 |
|------|------|------|
| 阈值太松 | `跌 > 涨 × 2` 在 A 股太常见 | 频繁触发，F3 经常被打到 3 分以下 |
| 语义误判 | 将大盘结构性行情识别为"虚假繁荣" | 模型在 2023-2024 红利慢牛中会系统性偏空 |
| 级联惩罚 | score 2 + f3Cap 3 + f1Cap 25 | 总权益分被三个独立封顶叠加压低 |

**`calcVRAndIntercept` 的条件文本不一致**（line 430-438）：`VR > 1.5` 的条件写着 `(>1.8)` 的理由。

---

### 问题 C：时间周期错配 — Auto-Tuner/OLS 对所有因子用同一短窗口 ⚠️ P1

**文件**: `src/utils/quant/auto-tuner.js:103`

```js
for (let h = 1; h <= 3; h++)  // 所有因子都用 T+1~T+3
```

F1a（PE 分位）、F4（铜油金汇率）是决定 3-6 个月胜率的慢变量，不应通过 T+1~T+3 的涨跌来做权重优化。这导致：
- OLS 回归中的 F1/F4 β 系数不稳定（拟合短期噪音）
- Auto-tuner 在"显著 → 增权"和"不显著 → 降权"之间来回切换
- 系统权重长期不稳定

**同时** `calibrateWeights`（backtest.js:755）的 `WF_HORIZON = 3` 也存在同样问题。

---

### 问题 D：右侧趋势跟随 + 顺周期动量修正导致 whipsaw ⚠️ P1

**文件**: `src/utils/ai/prompts/system.js:131`

```
权益分升≥8且上证站上20日线→+10  |  跌破20日线→-10
```

在 A 股区间震荡市中，这套规则的效果：
1. 突破均线 +10 → 追高
2. 回调破均线 -10 → 杀跌
3. 分数在 35-75 之间来回跳跃 → CIO 判定反复切换

**系统已有左侧极端信号**（底背离+布林带宽收窄=16-18分，月K下轨+底背离+估值<20%=18-20分），但中段区域（40-70 分）由右侧逻辑主导，叠加顺周期动量，形成完整的 whipsaw 链条。

---

### 问题 E：回测引擎的因子主导性映射存在循环依赖 ⚠️ P2

**文件**: `src/utils/quant/backtest.js:337-362`

```js
export function selectRelevantReturn(eq, returns) {
  const f1bRatio = f1b / total;   // 用打分值决定验证指数
  if (f1bRatio >= 0.25) return returns.cyb;
```

打分值与验证指数的选择形成**循环依赖**：
- F1b 分数因 corrAdj 衰减普遍偏低 → 永远不会被选为 dominant factor
- 不被选为 dominant → 不参与回测验证
- 不参与验证 → auto-tuner 不做调整
- 分数继续偏低（循环闭合）

---

## 3. Gemini 分析的交叉验证结论

此前将代码发送至 Gemini 做独立分析，以下是与我们自己诊断的对比：

| Gemini 论断 | 验证结果 | 说明 |
|------------|----------|------|
| 时间周期错配 | ✅ 正确但描述偏差 | backtest 主流程含 T+20，但 auto-tuner/OLS 确为全因子 T+1~3 |
| 右侧趋势导致 whipsaw | ✅ 基本正确 | 中段区域 + 顺周期动量 = 震荡市追涨杀跌 |
| F3 天量≠看多/地量≠看空 | ⚠️ 部分正确 | 系统已有反向机制（地量见地价/天量出货），问题是默认值和优先级 |
| 国家队结构性行情误判 | ✅ 正确 | 拦截器(d) 是当前最严重的问题之一 |
| 建议: 双层架构(Beta+Alpha) | ✅ 方向正确但工作量大 | 需渐进式迁移，不能一次性切换 |
| 建议: BIAS/极端偏离加强 | ✅ 具体可执行 | BIAS 检查、非线性阻尼都合理 |
| 建议: 国家队异动探针 | ✅ 创新且可执行 | 监控 ETF 下午量价尖峰是新的数据维度 |
| 建议: OLS 因子依赖窗口 | ✅ 最佳修复点 | 代码改动最小，影响最大 |

**Gemini 的两处误读**：
1. 说系统"缺少"地量见天价/天量出货机制 — 实际已有，是默认值和优先级问题
2. 示例中把"虚假繁荣"改为 score 12 过激 — 应从 2 → 7-9（中性偏弱），同时传递风格警告

**Gemini 未提及但同等重要的点**：
- `selectRelevantReturn` 打分值与验证指数的循环依赖
- F1b corrAdj 0.6x + scoreRange `*0.5` 的公式 bug
- F1b 的 KC50 降级逻辑未被实际使用

---

## 4. 改进方案分级

| 优先级 | 名称 | 改动量 | 影响范围 | 预期效果 |
|--------|------|--------|----------|----------|
| **P0** | 快速修复 | 5 个点, 每点 <10 行 | scoring-tree.js, system.js 文案 | 消除明显 bug 和误判 |
| **P1** | 短期优化 | 2-3 个文件, 中等改动 | auto-tuner.js, backtest.js | 稳定权重, 减少 whipsaw |
| **P2** | 架构重构 | 4-5 个文件, 重大改动 | scoring-tree.js, system.js, backtest.js, auto-tuner.js, bl-calibration.js | 根本性改善 |

---

## 5. P0 快速修复（1-2 小时）

### 5.1 修复 F1b corrAdj 衰减系数

**文件**: `src/utils/quant/scoring-tree.js:568-574`

**改动**：
- corrAdj 0.6 → 0.9（高相关时 mild 衰减而非重伤）
- 删除 scoreRange 计算中的多余 `* 0.5`
- 将 corrAdj 的影响从 baseScore 转移到 confidence

```js
// 修改后
const corrAdj = correlationWithSH != null
  ? (correlationWithSH > 0.85 ? 0.9   // 0.6→0.9, 仅 mild 衰减
      : correlationWithSH < 0.65 ? 1.1  // 1.2→1.1, 降低放大系数
      : 1.0)
  : 1.0;
const isHighCorr = correlationWithSH != null && correlationWithSH > 0.85;
// 不再对 baseScore 乘 corrAdj
// confidence 改为: highCorr→'medium', lowCorr→'high'
// scoreRange 删除 *0.5 系数
```

**效果**: F1b 在跟随行情中不再被系统性压低，LLM 的 ±1 微调区间恢复到合理宽度。

---

### 5.2 修复 F3 拦截器(d) 阈值和惩罚力度

**文件**: `src/utils/quant/scoring-tree.js:402-411`

**改动**：
- 触发条件从 `downCount > upCount * 2` 改为 `downCount > upCount * 3`
- 分数从 2 提高到 8（中性偏弱，而非熔断级）
- 删除 f3Cap 和 f1CapIfAbove25，改为传递 `styleWarning`
- 注入上下文标记供 LLM 做风格调整而非总分惩罚

```js
// 修改后
if (shChange > 0.005 && downCount > upCount * 3) {
  return {
    score: 8,  // 2→8, 非熔断级别
    category: '⚠️结构性分化(权重拉指数,中小盘承压)',
    reason: `上证+${(shChange*100).toFixed(1)}%但跌${downCount}>>涨${upCount}，A股典型的结构性行情/红利托底`,
    scoreRange: [6, 10],
    overrides: { styleWarning: 'LARGE_CAP_FOCUS' },
    VR, vrSource
  };
}
```

**效果**: 结构性行情不再触发三重惩罚，改为信号提示。

---

### 5.3 修复 F3 "恐慌宣泄" 文本不一致

**文件**: `src/utils/quant/scoring-tree.js:430-438`

**改动**: `reason` 中的 `(>1.8)` 改为 `(>1.5)`。

---

### 5.4 修复 F3 "地量见地价" 的条件默认值

**文件**: `src/utils/quant/scoring-tree.js:496-507`

**改动**: 添加成交量相对水平的自主判断，减少对外部参数的依赖。

```js
// 增加独立判据：成交额 < 60日均量的60%
const extremeLowVolume = VR < 0.5 && validRecent.length >= 10;
const isConsecutiveDrop = ctx.isConsecutiveDrop || false;
const isNearLow = ctx.isNearLow || false;

if (extremeLowVolume && isConsecutiveDrop && isNearLow) {
  // 原来的"地量见地价"分支，优先级保持不变
}
// 新增: 极致缩量（即使没有连跌和低位参数）
if (extremeLowVolume && validRecent.length >= 10) {
  return {
    score: 14,
    category: '极致缩量(空头衰竭,变盘信号)',
    scoreRange: [12, 16],
    VR, vrSource
  };
}
```

---

### 5.5 修改 system.js 动量修正规则

**文件**: `src/utils/ai/prompts/system.js:131`

**改动**: 从顺周期二值逻辑改为非线性阻尼规则。

```
━━━ 步骤2.5：动量修正(权益±10 / 纯债±10) ━━━
【旧规则】
权益分升≥8且上证站上20日线→+10 | 权益分降≥8且上证跌破20日线→-10
【新规则】
① 突破确认(非超买): 上证站上20日线且乖离率<3% → +8
② 均值回归预警: 上证偏离20日线向上>5%（超买）→ -5（压制过热）
③ 左侧买入: 上证跌破布林下轨且RSI<25 → +5
④ 股价偏离20日线<-8%（超卖）且缩量企稳 → +5（空头衰竭）
⑤ 其余情况: 0（无修正）
```

---

## 6. P1 短期优化（1-2 天）

### 6.1 Auto-Tuner 因子依赖窗口

**文件**: `src/utils/quant/auto-tuner.js:103` + `backtest.js:755`

**改动**：
- F1a/F1b/F4 → T+20 窗口（而非 T+1~3）
- F2/F3 → T+3 窗口（保留短线验证）
- OLS 的 `WF_HORIZON` 也改为因子依赖

```js
// buildFactorSamples 中
for (const key of Object.keys(factors)) {
  const horizon = (key === 'F2' || key === 'F3') ? 3 : 20;
  // ...原有的样本构建逻辑，但使用 factor-specific horizon
}
```

### 6.2 F1a BIAS 超买抑制

**文件**: `src/utils/quant/scoring-tree.js:185-205`

在"站上关键均线+MACD多头"分支中增加乖离率检查：

```js
if (aboveDaily60 && aboveWeekly20 && ctx.weeklyMACDGoldenCross) {
  const deviationFrom60 = (price - dailyMA60) / dailyMA60;
  if (deviationFrom60 > 0.08) {
    // 右侧+超买 → 降分防追高
    baseScore: 9, scoreRange: [8, 10]
  } else {
    // 右侧+健康位置
    baseScore: 13, scoreRange: [12, 14]
  }
}
```

### 6.3 F1b KC50 降级逻辑

**文件**: `src/utils/quant/scoring-tree.js:558-696`

当 399006（创业板）与 000688（科创50）近 3 日方向不一致时，F1b 实际使用 KC50 数据做决策而非仅注释提及。这需要在 handler/数据层补拉 KC50 的周线 MACD 信号。

---

## 7. P2 架构级重构（1-2 周）

### 7.1 双层打分体系

将当前 `F1+F2+F3+F4 = 总分` 改为两层：

```
【宏观赔率层 (Base Beta)】= F1a + F1b + F4
  决定: 仓位上限（允许权益最高%）
  时间尺度: 3-6 个月
  权重固定（常识先验，不参与 auto-tuner）

【战术择时层 (Alpha Timing)】= F2 + F3
  决定: 当下买卖时机
  时间尺度: T+3 ~ T+10
  参与 auto-tuner 短窗口 OLS
```

**受影响的文件**：
- `scoring-tree.js` → 增加组合函数 `compositeScore(betaWeights, alphaWeights)`，输出两个独立分数
- `system.js` → 重写"步骤二"评分指令，改为双层逻辑
- `backtest.js` → `deriveExpectedDirection` 需要处理双层分数映射
- `auto-tuner.js` → 自然分离因子窗口，F2/F3 走短窗，F1/F4 冻结
- Context manager → 可能需要调整预判块的展示格式

### 7.2 F3 国家队异动探针

**文件**: `src/utils/ai/market-data.js`

在行情抓取阶段加入：
- 定时（13:00-15:00）监控 `sh510300`（华泰柏瑞300ETF）、`sh510050`（华夏上证50ETF）等核心 ETF 的成交额同比前 5 日同时段均值
- 若成交额飙升 > 300% 且大盘指数下跌 → 标记为"左侧强力托底信号"
- 将此标记注入 F3 预判块，作为 LLM 的交叉验证参考

### 7.3 修复回测引擎循环依赖

**文件**: `src/utils/quant/backtest.js:337-362`

`selectRelevantReturn` 改为基于**因子自身语义**而非分数占比：

```js
export function selectRelevantReturn(eq, returns) {
  // 不再用分数占比决定验证指数
  // 改为: 当前因子是否在极端区域
  const f1b = eq.F1b ?? 0;
  const f3 = eq.F3 ?? 0;
  
  // F1b 在极端区域(>12或<3) → 用创业板验证
  if (f1b > 12 || f1b < 3) return returns.cyb;
  // F3 在极端区域(>20或<5) → 用多指数加权
  if (f3 > 20 || f3 < 5) return weighted;
  // 默认上证
  return returns.sh;
}
```

---

## 8. 附录：受影响的文件清单

| 文件 | P0 | P1 | P2 | 主要改动 |
|------|----|----|----|---------|
| `src/utils/quant/scoring-tree.js` | ✅ | ✅ | ✅ | corrAdj, F3拦截器, BIAS, 地量默认值, KC50降级 |
| `src/utils/ai/prompts/system.js` | ✅ | — | ✅ | 动量修正规则, 双层评分指令 |
| `src/utils/quant/auto-tuner.js` | — | ✅ | ✅ | 因子依赖窗口, F1/F4冻结 |
| `src/utils/quant/backtest.js` | — | ✅ | ✅ | WF_HORIZON因子化, selectRelevantReturn修复 |
| `src/utils/ai/market-data.js` | — | — | ✅ | 国家队ETF量价探针 |
| `src/utils/ai/tools/handlers.js` | — | — | ✅ | 预判块格式调整 |
| `src/utils/quant/quantLogger.js` | ✅ | — | — | F3文案修正 |

---

### 实施建议

**建议顺序**：P0 → P1 → P2，每阶段交付后跑一次 `run_backtest` 验证效果再进入下一阶段。

- P0（5 个点，1-2 小时）→ 修复 F1b corrAdj、F3拦截器阈值、文本不一致、地量默认值、动量修正规则
- P1（3 个点，1-2 天）→ Auto-Tuner 因子依赖窗口、F1a BIAS超买抑制、deriveExpectedDirection null映射
- P2（架构重构，1-2 周）→ 已拆分为双系统并行方案（见 PREDICTIVE_SCORING_PLAN.md）

每个阶段的回测结论（方向准确率、前向衰减、Spearman ρ）应作为 pass/fail gate。

---

## 当前进展（v1.10.0 双系统并行）

### 已完成

| 阶段 | 状态 | 内容 |
|------|------|------|
| P0-1 F1b corrAdj | ✅ 完成 | 0.6→0.9, 删除 baseScore 乘法和 scoreRange *0.5 |
| P0-2 F3 拦截器(d) | ✅ 完成 | 阈值×2→×3, score 2→8, 改为风格警告 |
| P0-3 F3 文本 | ✅ 完成 | (>1.8)→(>1.5) |
| P0-4 F3 地量 | ✅ 完成 | 新增 extremeLowVolume 独立分支 |
| P0-5 动量修正 | ✅ 完成 | 顺周期→非线性阻尼(5条规则) |
| P1-1 Auto-Tuner窗口 | ✅ 完成 | F2/F3 用 T+3, F1a/F1b/F4 用 T+20 |
| P1-2 F1a BIAS | ✅ 完成 | 偏离60日线>8% 降分防追高 |
| P1-3 deriveExpectedDirection | ✅ 完成 | 35-54→null, 修复 run_backtest 偏差 |
| P2 双系统并行 | ✅ **v1.10.0** | V2 全量决策树 + 并行注入 + compareScoringSystems |

### 待观察

- V2 预测系统需要 **2-4 周数据积累**才能做有效对比
- 切换决策基于 `run_backtest` 输出的 V1 vs V2 方向准确率对比
- 见 PREDICTIVE_SCORING_PLAN.md 第 13 节详细操作指南
