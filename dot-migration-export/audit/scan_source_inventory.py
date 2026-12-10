# 对基线允许文件做结构化全内容扫描，不输出凭据或配置值。
from pathlib import Path
import json,re,hashlib
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parents[2]; OUT=ROOT/'dot-migration-export'
PUBLIC_FINANCIAL=('eastmoney.com','danjuanfunds.com','xueqiu.com','sina.com','sina.com.cn','sinajs.cn','gtimg.cn','qq.com','10jqka.com.cn','legulegu.com','akshare.akfamily.xyz','chinabond.com.cn','pbc.gov.cn','stats.gov.cn','csrc.gov.cn','sse.com.cn','szse.cn','bse.cn','csindex.com.cn','chinamoney.com.cn','chinaclear.cn','fund123.cn','fundgz.1234567.com.cn','1234567.com.cn','frankfurter.app','frankfurter.dev','exchangerate.host','finance.yahoo.com','stooq.com','tavily.com','exa.ai','serper.dev','bing.com','google.com','baidu.com','openai.com','deepseek.com','generativelanguage.googleapis.com','siliconflow.cn')
SENSITIVE=re.compile(r'([?&](?:ut|api_?key|key|token|access_token|secret|password|auth|signature|sign|deviceid|uid|user_id|openid)=)[^&#\s]*',re.I)
def clean_url(value):
    value=SENSITIVE.sub(r'\1<REDACTED>',value)
    try: host=(urlsplit(value).hostname or '').lower()
    except ValueError: return '<DYNAMIC_URL>'
    if not any(host==d or host.endswith('.'+d) for d in PUBLIC_FINANCIAL): return '<CONFIGURED_OR_NONFINANCIAL_URL>'
    return value

def main():
    baseline=json.loads((OUT/'audit/baseline.json').read_text(encoding='utf-8')); rows=[]; endpoints=[]
    for f in baseline['files']:
        if not f['content_audit_allowed']:continue
        p=ROOT/f['path']; data=p.read_bytes(); s=data.decode('utf-8-sig',errors='replace'); lines=s.splitlines()
        symbols=[]; markers=[]
        for i,line in enumerate(lines,1):
            m=re.match(r'\s*(?:export\s+)?(?:async\s+)?(?:function|class|def)\s+(\w+)|\s*export\s+(?:const|let)\s+(\w+)',line)
            if m:symbols.append({'name':next(x for x in m.groups() if x),'line':i})
            if re.search(r'fetch\(|axios\.|requests\.|ak\.|https?://|onSnapshot\(|setDoc\(|addDoc\(|deleteDoc\(',line):
                markers.append({'line':i,'kinds':[k for k,pattern in [('network',r'fetch\(|axios\.|requests\.|ak\.'),('url',r'https?://'),('persistence',r'onSnapshot\(|setDoc\(|addDoc\(|deleteDoc\(')] if re.search(pattern,line)]})
            for match in re.finditer(r'https?://[^\s\x27\x22<>`]+',line):
                endpoints.append({'path':f['path'],'line':i,'url_template':clean_url(match.group()),'is_test':('/test/' in f['path'] or '/test_' in f['path']),'is_documentation':p.suffix=='.md','verification':'LEXICAL_CANDIDATE_NOT_A_CERTIFIED_ENDPOINT'})
        rows.append({'path':f['path'],'sha256':hashlib.sha256(data).hexdigest(),'line_count':len(lines),'category':'test' if '/test' in f['path'] else 'documentation' if p.suffix=='.md' else 'source_or_config','symbols':symbols,'entry_markers':markers,'scan':'FULL_TEXT_LEXICAL_SCAN_NOT_EQUIVALENT_TO_SEMANTIC_REVIEW'})
    (OUT/'audit/source-scan-index.json').write_text(json.dumps({'files_scanned':len(rows),'files':rows},ensure_ascii=False,indent=2),encoding='utf-8')
    (OUT/'audit/url-candidate-index.json').write_text(json.dumps({'count':len(endpoints),'note':'重复、注释、测试、文档、代理及非金融链接均保留为候选；不能据此数作接口数量。敏感参数已遮蔽；未知配置域名不导出。','candidates':endpoints},ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'files_scanned':len(rows),'url_occurrences':len(endpoints),'source_files_with_network_markers':sum(any('network' in m['kinds'] for m in r['entry_markers']) for r in rows if r['category']=='source_or_config')}))
if __name__=='__main__':main()
