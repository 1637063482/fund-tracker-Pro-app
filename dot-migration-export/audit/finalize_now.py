# 只做现有交付物的末次一致性校验与打包，不新增审计范围或运行业务测试。
from pathlib import Path
import json,runpy,sys
OUT=Path(__file__).resolve().parents[1]
def main():
    p=OUT/'03_DATA_SOURCE_REGISTRY.json';v=json.loads(p.read_text(encoding='utf-8'))
    for item in v['sources']:
        if item['id']=='fund_nav_tiantian_estimate':
            item['response']['frequency']='最新已确认日净值；此运行路径读取dwjz/jzrq，不消费盘中gsz'
            item['response']['history']='仅最近一条已确认日净值；endpoint/id名称不代表应用使用盘中估值'
            item['parsingAndDerivation']='JSONP jsonpgz，核对fundcode并仅解析dwjz与jzrq；不读取gsz。日期按应用约定映射上海15:00，并非源时分证明。来源src/services/navFetcher.js:112-116。'
        if item['id']=='fund_nav_sina':
            item['headers']=[x for x in item.get('headers',[]) if 'GBK' not in str(x)]
    p.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    for name in ['merge_domain_schemas.py','integrate_audit.py','render_registry_manual.py','build_summary.py','validate_export.py']:
        print('FINALIZE '+name,flush=True)
        try:runpy.run_path(str(OUT/'audit'/name),run_name='__main__')
        except SystemExit as exc:
            if exc.code:raise
    print('FINALIZE package_export.py',flush=True)
    runpy.run_path(str(OUT/'audit/package_export.py'),run_name='__main__')
if __name__=='__main__':main()
