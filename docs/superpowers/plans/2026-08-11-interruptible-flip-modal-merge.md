# 可中断 FLIP 弹窗合并计划

## 目标

将当前共享 `useModalAnimation` 的统一生命周期、聊天内手写 FLIP 的触发源体验，与 `interruptible-flip-modal` 要求的当前帧续播、统一遮罩控制、body-level 全局弹层和可靠清理合并。

## 范围

- 全局弹窗：共享 motion controller、`AnimatedModal`、基金详情、组合分析、系统设置、数据归档及确认弹窗。
- 聊天内弹窗：长期记忆、历史对话、市场复核历史继续保留局部容器语义，但改用同一 motion controller。
- 市场机会池：改为 body-level Portal，并保留独立机会记录与触发按钮起始位置。
- 不改动：普通按钮的 `active:scale`、图标 hover 旋转、业务数据过滤、Firestore 数据结构。

## 计划任务

### Task 1：建立中断续播回归测试（RED）

1. 在 `src/test/hooks/useModalAnimation.test.js` 增加 close 中途 reopen 测试：模拟非默认 dialog transform/opacity 和 backdrop opacity，断言下一轮动画从这些值开始。
2. 增加关闭遮罩保持测试：断言 backdrop 在关闭动画前 70% 保持当前 opacity。
3. 在 `src/test/AnimatedModal.test.jsx` 增加 Portal、grid 根节点、dialog 语义、Escape 关闭和焦点恢复断言。
4. 运行定向 Vitest，确认新增测试因当前实现缺失而失败。

### Task 2：升级共享 motion controller（GREEN）

1. 修改 `src/hooks/useModalAnimation.js`：增加 overlay/backdrop/panel refs、sequence token、computed frame capture、WAAPI 播放和 CSS transition fallback。
2. 关闭时从当前 dialog frame 开始，backdrop 使用 70% hold + 末段 fade。
3. 重开时先捕获并提交当前 frame，再取消旧动画；旧完成回调不得改变新状态。
4. 保留现有 `phase`、`openRequest`、`onOpenComplete`、`useScrollLock` API 兼容行为。
5. 运行 Task 1 定向测试，确认 GREEN。

### Task 3：统一全局弹窗结构

1. 修改 `src/components/UI/AnimatedModal.jsx`：Portal 到 `document.body`，使用 fixed/grid 根节点，接入 refs、dialog 语义、Escape 和焦点陷阱。
2. 将直接使用 Hook 的 `FundProfileModal.jsx`、`PortfolioAnalysisModal.jsx`、`ProxySettingsModal.jsx` 改为 body Portal，并接入新的 refs/ARIA 属性。
3. 保持 `onCloseStart`、`onOpenComplete` 和现有调用方的关闭语义。
4. 运行共享 modal、归档及相关组件测试。

### Task 4：合并聊天内局部弹窗与机会池

1. 将 `PortfolioChat.jsx` 中长期记忆、历史对话、市场复核历史的重复 FLIP 状态改为共享 controller 的 scoped/absolute 模式。
2. 将 `MarketOpportunityPool.jsx` 改为共享 controller + body Portal，保留机会状态筛选和触发矩形。
3. 保留 transition token 的意图，但由 controller 统一处理中断、清理和关闭完成。
4. 更新相关组件测试，确认数据过滤和局部/全局层级未回归。

### Task 5：验证与交付

1. 运行动画相关定向测试（Windows 串行 worker）。
2. 运行完整 Vitest、`npm run build` 和 `git diff --check`。
3. 检查 `git diff`，确认只包含本任务相关源码、测试和计划文档；不 stage、commit 或 push。
4. 明确报告自动化验证结果，以及仍需人工浏览器检查的视觉项。
