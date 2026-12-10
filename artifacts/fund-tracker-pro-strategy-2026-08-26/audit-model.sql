-- Fund Tracker Pro 综合审计报告的可复现结构化快照。
-- 这些 VALUES 来自 source-notes.md 中记录的 Git、代码与自动化验证结果；
-- 它们不是生产数据库、投资数据或外部服务查询。

WITH audit_baseline(
  base_sha, initial_audit_head, final_head, commits, changed_files,
  insertions, deletions, reachable_commits, root_histories,
  tool_count, documented_tool_count, tests_passed, test_files_passed,
  tests_skipped, archive_domains, archive_assets
) AS (
  VALUES (
    'd321069', '3f13008', 'e8a180b', 200, 246,
    66636, 4456, 326, 3,
    27, 26, 873, 117,
    1, 6, 13
  )
)
SELECT * FROM audit_baseline;

WITH maturity_status_counts(status, count, meaning, sort_order) AS (
  VALUES
    ('已成形', 2, '持仓流水；LLM 工具与多 Provider', 1),
    ('部分闭环', 3, '证据合同；动作确认；Archive V2', 2),
    ('早期', 2, '长期决策记忆；后验与校准', 3),
    ('本地可构建', 1, 'Worker / 代理 / Firebase 生产边界', 4),
    ('明确非目标', 1, '自动交易', 5)
)
SELECT status, count, meaning
FROM maturity_status_counts
ORDER BY sort_order;

WITH risk_priority_counts(priority, count, sort_order) AS (
  VALUES ('P0', 3, 1), ('P1', 5, 2), ('P2', 2, 3)
)
SELECT priority, count
FROM risk_priority_counts
ORDER BY sort_order;

WITH validation(gate, result, status, sort_order) AS (
  VALUES
    ('串行 Vitest', '117 文件；873 通过、1 跳过', 'PASS', 1),
    ('应用生产构建', 'Vite 8 构建完成', 'PASS', 2),
    ('Worker 构建', '87.00 kB；gzip 26.04 kB', 'PASS', 3),
    ('LLM 增量质量门', '46 变更文件新增行错误 0', 'PASS', 4),
    ('git diff --check', '无输出', 'PASS', 5),
    ('Firestore Rules 模拟器刷新', 'Java/Netty loopback 初始化失败两次', 'INFRA_BLOCKED', 6),
    ('真实 Provider', '未执行', 'NOT_VERIFIED', 7),
    ('生产 Firebase / Rules', '未执行', 'NOT_VERIFIED', 8),
    ('生产 Worker / 代理', '未部署、未核对 revision', 'NOT_VERIFIED', 9)
)
SELECT gate, result, status
FROM validation
ORDER BY sort_order;

