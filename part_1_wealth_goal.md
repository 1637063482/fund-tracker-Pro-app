# Part 1 — 累计收益目标与财富复盘

状态：`GREEN_FOCUSED`  
依赖：Part 0 `PLAN_VERIFIED`  
阻塞后继：Part 2、Part 7 最终验收  
对应决策：DEC-01、Q9 及其后续确认

## 1. 阶段目标

把财富目标从含混的“目标金额/总资产”改成明确的 `TARGET_CUMULATIVE_PROFIT`，使用当前全盘累计收益计算差额、剩余期限和月均新增收益目标，并在 UI 与 LLM Wrapper 使用同一领域合同。

## 2. 领域合同

### 2.1 输入

```text
targetCumulativeProfit: number
currentCumulativeProfit: number
targetDate: local calendar date
asOfDate: local calendar date
settledAtTargetClose: boolean
```

`currentCumulativeProfit` 沿用组合层统一口径：
```text
当前市值 + 历史卖出回款
+ 现金分红
- 历史买入金额
- 费用
```

包含清仓归档基金；不得改成当前持仓浮盈，不得把闲置资金加入收益分母。

### 2.2 派生值
```text
gap = max(0, targetCumulativeProfit - currentCumulativeProfit)
remainingDays = max(0, targetDate - asOfDate 的本地自然日差)
averageMonthLength = 365.2425 / 12
remainingMonthEquivalent = remainingDays / averageMonthLength
monthlyAverageTarget = remainingDays > 0 ? gap / remainingMonthEquivalent : null
```

为避免月初/月末失真，同时生成按自然月切分的计划桶：每个桶的目标等于 `gap × 该桶剩余天数 / remainingDays`。UI 主数值显示月均值，详情可显示自然月桶。

### 2.3 状态机

```text
ACTIVE                目标日前仍有差额
CURRENTLY_ACHIEVED     目标日前当前已达到，可再次回落到 ACTIVE
ACHIEVED               目标日收盘或用户明确结算后达成
OVERDUE                目标日收盘或结算时未达到
```

到期后 `monthlyAverageTarget = null`，禁止用一个月兜底继续制造目标。

## 3. 允许修改路径

```text
src/utils/wealthGoal.js                         新增，纯领域函数
src/test/wealthGoal.test.js                     新增，领域合同测试
src/hooks/useFundMetrics.js                     接入统一计算
src/test/targetAmountSemantics.test.js           语义回归
src/App.jsx                                     财富卡文案与状态展示
src/utils/ai/precompute.js                      预计算洞察同步
src/utils/ai/prompts/wrapper.js                 动态状态注入
src/utils/ai/prompts/system.js                  解释边界
src/test/systemPrompt.test.js                   Prompt 合同
part_0_execution_baseline.md                    基线修正
part_1_wealth_goal.md                           本分册文档
INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md     总纲同步
```

除非测试证明必要，本 Part 不修改聊天 pipeline、归档、主力资金、reasoning 或 Firestore Rules。

## 4. TDD 实施步骤

### Task 1.1：先锁定纯函数日期合同
1. 在 `src/test/wealthGoal.test.js` 新增测试 `uses exact local calendar day distance across month boundaries`。
2. 覆盖月末、闰日、同日和目标日在过去的输入。
3. RED：
```powershell
rtk npx vitest run src/test/wealthGoal.test.js --no-file-parallelism --maxWorkers=1
```
预期：因 `src/utils/wealthGoal.js` 不存在而失败；已验证出现 `Failed to resolve import "../utils/wealthGoal"`。

### Task 1.2：实现最小日期与分摊函数
1. 新增 `src/utils/wealthGoal.js`，导出 `deriveWealthGoal`。
2. 用本地日历日期归一化，不用毫秒差直接跨 DST 计算自然日。
3. 返回 `remainingDays`、`remainingMonthEquivalent`、`monthlyAverageTarget` 和 `calendarMonthBuckets`。
4. GREEN：重跑 Task 1.1 命令，预期 3 个测试全部通过。

### Task 1.3：锁定四态生命周期
1. 在 `wealthGoal.test.js` 新增：
   - `returns ACTIVE before target date when gap remains`
   - `returns CURRENTLY_ACHIEVED before target date and can fall back`
   - `locks ACHIEVED only at close or explicit settlement`
   - `returns OVERDUE without one-month fallback`
2. GREEN：运行定向测试，7 个测试全部通过。

### Task 1.4：替换 Hook 中的旧目标计算
1. 在 `src/test/targetAmountSemantics.test.js` 增加 `uses TARGET_CUMULATIVE_PROFIT instead of total asset target`。
2. 断言不再出现简单年月差、`max(1)` 月份兜底或 `AMBIGUOUS_FIELD`。
3. RED：未接入前 `targetAmountSemantics.test.js` 失败。
4. 修改 `src/hooks/useFundMetrics.js`，把既有累计收益结果传给 `deriveWealthGoal`；不得在 Hook 再复制公式。
5. GREEN：运行定向测试。

### Task 1.5：更新财富卡 UI
1. 在目标语义测试中锁定文案：
   - `累计收益目标（元）`
   - `距累计收益目标还差`
   - `月均新增收益目标`
2. 修改 `src/App.jsx`，展示四态和到期状态；隐私模式继续遮蔽金额。
3. 不常驻显示隐含收益率；只有用户主动询问时由助手做情景推演。

### Task 1.6：同步 LLM Wrapper 与 Precompute
1. 在 `src/test/targetAmountSemantics.test.js` 增加 Wrapper fixture，断言注入：目标累计收益、当前累计收益、差额、目标日期、状态和月均目标。
2. 断言 Wrapper 不把 `targetAmount` 描述为总资产，也不把闲置资金加入收益率分母。
3. 修改 `src/utils/ai/precompute.js`、`src/utils/ai/prompts/wrapper.js` 和 `src/utils/ai/prompts/system.js` 静态说明。
4. GREEN：运行全部 Part 1 测试套件。

## 5. 阶段验收场景

自动化领域与接线测试已覆盖：
1. 当前累计收益为负、目标为正。
2. 目标日前短暂达到后再次跌破。
3. 目标日达到并结算。
4. 目标日未达到且不再显示虚假一个月。
5. 包含清仓回款和现金分红的组合。
6. 闲置资金存在但不进入收益目标分母。
7. 亮色、暗色和隐私模式的视觉与交互一致性尚未做登录态浏览器验收，留到 Part 7，不以构建或单元测试充数。

## 6. 验证命令

```powershell
rtk npx vitest run src/test/wealthGoal.test.js src/test/targetAmountSemantics.test.js src/test/systemPrompt.test.js --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk git diff --check
```

必须读取完整输出；本 Part 的 build 通过只证明源代码可构建，不证明登录态浏览器或真实 Provider。

## 7. 出口门
- 新旧 UI、Hook、Wrapper 共用一个累计收益目标合同。
- 精确日期、自然月桶和四态测试均绿色。
- 旧“总资产目标”歧义在受控路径无命中。
- 没有修改固定风险预算或自动生成交易动作。
- 达到 `GREEN_FOCUSED`；全量门留到 Part 7。

## 8. 回退

回退 `App.jsx`、Hook、Wrapper 和 Prompt 接线时，同时回退对应测试；新 `wealthGoal.js` 不得在仍有引用时单独删除。回退后恢复旧 UI 只作为临时兼容，不得宣称 DEC-01 已完成。

## 9. 建议提交边界

仅在用户授权后：

```text
feat(goal): align wealth review with cumulative profit target
```

---

## 10. 实际执行记录（2026-08-24）

- **执行状态**：`GREEN_FOCUSED`
- **执行时间与时区**：`2026-08-24 20:04:00+09:00` (JST / UTC+9)
- **TDD RED 证据**：
  - Task 1.1: `wealthGoal.test.js` 因缺少 `src/utils/wealthGoal.js` 失败 (exit code 1)
  - Task 1.4/1.6: `targetAmountSemantics.test.js` 因 `TARGET_CUMULATIVE_PROFIT` 尚未接入失败 (exit code 1)
  - 审计补测：`useFundMetrics` 未实际调用统一领域函数，因 `requiredMonthly is not defined` 失败 (exit code 1)
  - 审计补测：目标日当天被提前判定为 `OVERDUE`，预期结算前仍为 `ACTIVE` / `CURRENTLY_ACHIEVED` (exit code 1)
  - 审计补测：畸形或不存在的日历日期未被拒绝 (exit code 1)
- **TDD GREEN 证据**：
  - 定向测试：`rtk npx vitest run src/test/wealthGoal.test.js src/test/targetAmountSemantics.test.js src/test/systemPrompt.test.js --no-file-parallelism --maxWorkers=1`
  - 结果：**3 passed / 26 tests passed / 0 failed / 0 skipped** (exit code 0)
- **构建结果**：`rtk npm run build` $\rightarrow$ `✓ built in 4.24s` (exit code 0；仅证明本地生产构建成功，不代表浏览器或外部服务验收)
- **本次提交前仓库级复验**：`rtk npm test -- --no-file-parallelism --maxWorkers=1` $\rightarrow$ **108 test files passed / 706 tests passed / 1 skipped / 0 failed** (exit code 0)
- **其他本地门禁**：Worker 构建、LLM ESLint regression 和 LLM changed-line diff 均通过；不将这些结果表述为 Provider、浏览器、Firestore、Worker 部署或生产验收。
- **语法与空白检查**：`rtk git diff --check` $\rightarrow$ 0 errors (exit code 0)
- **用户备份 SHA-256 比较**：
  - Part 1 启动基线：`6EA12005DC4E7261940251804A5FC4C28BBC24774E33D5BD0D3AC641E9D8BD4A`
  - Part 1 完成计算：`6EA12005DC4E7261940251804A5FC4C28BBC24774E33D5BD0D3AC641E9D8BD4A`
  - 比较结论：前后 Hash 完全一致；随后按用户授权仅移动到 Git 忽略的 `.local-backups/`，内容保持不变。
- **出口门判定**：`PASS`，Part 1 已达成 `GREEN_FOCUSED`。
