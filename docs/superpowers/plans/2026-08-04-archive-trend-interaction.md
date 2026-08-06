# 历史趋势交互与布局修复计划

## 范围

仅修改数据归档历史趋势弹窗、归档抓取器及其直接测试，不触碰 LLM 注入链路、Worker 抓取链路；新增字段只用于归档快照，保持两套数据链路分离。

## 任务

1. 为 `src/test/ArchiveTrendModal.test.jsx` 增加选择器、默认全部 K 线、坐标刻度、缩放和横向滚动的失败用例；运行 `npm test -- --run src/test/ArchiveTrendModal.test.jsx` 确认 RED。
2. 在 `src/components/UI/AppleSelect.jsx` 增加可选的内容自适应宽度能力，在 `src/components/DataArchive/ArchiveTrendModal.jsx` 替换指数与交易日原生选择器；运行目标测试确认 GREEN。
3. 在 `ArchiveTrendModal.jsx` 为 K 线、分时和各历史趋势图增加可滚动的宽画布、横轴刻度、拖拽平移、滚轮缩放、缩放重置和默认全部 K 线；运行目标测试确认 GREEN。
4. 在 `ArchiveTrendModal.jsx` 调整趋势卡片、宏观表格和图表容器的居中与横向滚动样式；运行目标 ESLint、全量测试和生产构建。
5. 移除数据记录行重复的趋势按钮；将分时恢复为固定行情图画布并按半小时增加横轴刻度。
6. 在归档抓取器中分页保存完整行业列表，在趋势服务和界面中按行业构建跨日资金流序列；旧快照按已有样本显示缺失。
7. 使用本地浏览器进行登录态允许范围内的界面复核；无法进入归档页面时保留代码测试与构建证据，不修改认证数据。

## 本轮追加修复

1. 在 `src/test/ArchiveTrendModal.test.jsx` 增加图表无横向留白、画布增高、控件左对齐与下拉内容居中的失败用例；运行目标测试确认 RED。
2. 在 `src/components/DataArchive/ArchiveTrendModal.jsx` 为所有趋势 SVG 使用非等比填充，增大分时、普通趋势线与 K 线画布高度，并恢复指数/交易日/行业控制行左对齐。
3. 在 `src/components/UI/AppleSelect.jsx` 增加下拉选中内容居中能力，仅应用于归档趋势控制项；运行目标 ESLint、目标测试、全量测试和生产构建。

## 验证命令

- `npm test -- --run src/test/ArchiveTrendModal.test.jsx`
- `npx eslint src/components/UI/AppleSelect.jsx src/components/DataArchive/ArchiveTrendModal.jsx src/test/ArchiveTrendModal.test.jsx`
- `npm test -- --run`
- `npm run build`
