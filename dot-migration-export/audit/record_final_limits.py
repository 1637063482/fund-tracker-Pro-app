# 交付前记录实际受限项并刷新现有包，不扩展审计或执行测试。
from pathlib import Path
import runpy
OUT=Path(__file__).resolve().parents[1]
def main():
    addition='''\n\n## 实际未解析项与自动审查限制\n\n数据注册表已逐项登记93条调用/路由/库接口/候选，但不宣称所有上游路径完整解析：部分standalone my-cors/Worker上游细节仍未核实，Frankfurter只确认历史来源声明，未建立对应仓内调用链。配置相关UI候选和news_research宽泛端点检索曾被自动审查拒绝，原因是可能打印私有代理端点或凭据文本；没有返回相应源内容或私有主机值。已采用脱敏占位和源位置记录，未绕过审查，也未把未知路径编造成API。详情见audit/data_source_coverage.json、audit/data_receipt.json。\n\n所有在线可达性、许可、生产部署和真实数据验证仍为未执行。该限制不影响现有JSON/Schema、文件完整性和不改原源码的检查结果，但意味着本包不能宣称接口端到端完整覆盖。\n'''
    for name in ['AUDIT_SUMMARY.md','18_MIGRATION_GAP_ANALYSIS.md']:
        p=OUT/name;s=p.read_text(encoding='utf-8')
        if '## 实际未解析项与自动审查限制' not in s:p.write_text(s+addition,encoding='utf-8')
    try:runpy.run_path(str(OUT/'audit/validate_export.py'),run_name='__main__')
    except SystemExit as exc:
        if exc.code:raise
    runpy.run_path(str(OUT/'audit/package_export.py'),run_name='__main__')
if __name__=='__main__':main()
