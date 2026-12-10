# 历史技术验收材料（非本次验证）

来源：`artifacts/investment-assistant-remediation-2026-08-24/browser.md`。仅技术审计/验收上下文；日期和代码终点属于历史，不能当作当前结果。URL、凭据式值与邮箱已遮蔽。

# Part 7B 浏览器验收

状态：`PARTIAL`

阻塞状态：`BLOCKED_EXTERNAL_ACCEPTANCE`

- candidate/testedCodeHead：`7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`
- Part 7A 证据提交 HEAD：`bb2ff870943572b3a40c5f13dce6de64cac3a057`；本次 Part 7B browser evidence commit=`1c69cca104a6b3a879db3f19977da8194e87a6d5`；两次提交均仅封装证据，不改变候选业务代码。
- 本次使用本地目标 `<HISTORICAL_URL_REDACTED> 已有明确指向本仓库 `node_modules/vite/vite.js` 的 Vite 进程（PID 15396），仅复用，未启动或停止不明进程。
- 浏览器：Chrome 扩展连接；版本未由浏览器控制接口暴露（`VERSION_NOT_EXPOSED_BY_BROWSER_API`）。登录方式类别：`EXISTING_VISIBLE_LOGIN_STATE`；未输入、读取或请求账号、密码、密钥。
- 进入主界面后立即启用隐私模式；硬刷新后再次启用。未截图：`SCREENSHOT_WITHHELD_PRIVACY`。未发送 AI 问题，未调用真实 Provider，未确认会写 Firestore 的 memo/todo/ledger。
- 已执行默认桌面视口（约 `2560x1215`）和 `390x844` 移动窄屏检查，并恢复默认视口；没有发现文档横向溢出。亮/暗色切换已切换并恢复，金额隐藏控件在刷新后可重新启用。

## Task 7.5 场景矩阵（2026-08-25）

| # | 场景 | 结果 | 脱敏浏览器证据与限制 |
|---:|---|---|---|
| 1 | 普通市场问题不注入持仓；明确“我的组合”才个性化 | `BLOCKED` | 对话入口、输入框和发送按钮可见，但未发送问题；无安全 fixture/专用账号，不能以现有登录数据或真实 Provider 推断注入边界。 |
| 2 | 主力资金为上证指数/东方财富口径或上下文参考，无北向/全市场误称 | `BLOCKED` | 只读打开 Archive 可见“上证指数主力资金流（东方财富口径）”栏目；未调用 Provider，不能将静态栏目标题替代助手回答口径验收。 |
| 3 | 局部缺证时正文完整，claim audit 默认折叠且可展开 | `BLOCKED` | 未使用真实 Provider 或不明来源 fixture；没有安全的缺证响应可供正文/claim audit 验证。 |
| 4 | 缺证精确金额仍可见，但无 ledger/买入动作 | `BLOCKED` | 未发送缺证问题、未生成动作卡；真实持仓数据和写入路径均未触碰。 |
| 5 | DATA_GAP memo/todo 可确认和取消 | `BLOCKED` | 无专用测试账号；现有页面待办仅作可见性参考，未点击任何会写入或删除数据的控件，页面没有可安全执行的通用取消动作。 |
| 6 | 用户既成交易事实可产生待确认 ledger；模型建议不能 | `BLOCKED` | 无安全 fixture/专用账号，未生成或确认 ledger 动作。 |
| 7 | reasoning 默认折叠、刷新保留、切会话不串线、下一轮 payload 不含 reasoning | `BLOCKED` | 面板和现有折叠提示可见，但未读取网络 payload；无安全 fixture，不能验证刷新持久化、会话隔离或下一轮请求边界。 |
| 8 | 格式修复失败显示 `UNVERIFIED_OUTPUT_FORMAT`，正文保留且动作为空 | `BLOCKED` | 未构造或发送格式失败响应；无安全 fixture/Provider。 |
| 9 | 取消证据恢复后无后续请求或误导错误 | `BLOCKED` | 未触发证据恢复或取消流程；未观察网络请求，不能替代实测。 |
| 10 | Archive 历史按需调用；VR 历史不足时明确 MISSING | `BLOCKED` | Archive 仅只读打开/关闭；可见“成交额与 VR”等栏目，但未触发采集/刷新或 Provider，不能证明按需调用与 MISSING 语义。 |
| 11 | 移动窄屏、桌面宽屏、亮色、暗色、隐私模式无截断或金额泄露 | `PASS` | 桌面与 `390x844` 下文档宽度未超过视口；对话入口、关闭和输入控件在窄屏可见；亮/暗色图标切换成功并恢复；隐私模式可见且可确认的未脱敏货币文本为 0。无截图，像素级证据仍受隐私约束。 |

## 本次可声明状态

- 浏览器证据：`PARTIAL`（11 场景中 1 项通过，10 项因真实 Provider/安全 fixture/写入或 payload 限制为阻塞）。
- Part 7 最高可声明状态仍为 `AUTOMATED_ACCEPTED`（仅 Part 7A 自动化/静态证据）；`part7OverallStatus=IN_PROGRESS`。
- `providers.md`、`firestore.md`、`worker-proxy.md` 仍为 `BLOCKED_EXTERNAL_ACCEPTANCE`；deployment=`NOT_DEPLOYED`。
