# 把词法URL候选与最终登记表交叉核对；未匹配不自动等于漏项，需按调用用途审阅。
from pathlib import Path
import json,re
from urllib.parse import urlsplit,parse_qs
ROOT=Path(__file__).resolve().parents[2];OUT=ROOT/'dot-migration-export'
def urls(value):
    if isinstance(value,str):return re.findall(r'https?://[^\s\x27\x22<>`]+',value)
    if isinstance(value,dict):return [u for v in value.values() for u in urls(v)]
    if isinstance(value,list):return [u for v in value for u in urls(v)]
    return []
def normalize(url):
    url=re.sub(r'\$\{[^}]*\}|\{[^}]*\}','PLACEHOLDER',url)
    try:p=urlsplit(url)
    except ValueError:return None
    path=p.path.rstrip('/').replace('PLACEHOLDER','*')
    query=parse_qs(p.query)
    return (p.hostname or '',path,query.get('reportName',[''])[0])
def main():
    registry=json.loads((OUT/'03_DATA_SOURCE_REGISTRY.json').read_text(encoding='utf-8'));candidates=json.loads((OUT/'audit/url-candidate-index.json').read_text(encoding='utf-8'))['candidates']
    registered={}
    for item in registry['sources']:
        for url in urls(item):registered.setdefault(normalize(url),[]).append(item['id'])
    results={}
    for x in candidates:
        path=x['path']
        if x['is_test'] or x['is_documentation'] or not path.startswith(('src/','scripts/backtest/data_ingest/')) or '<CONFIGURED' in x['url_template']:continue
        key=normalize(x['url_template'])
        if not key:continue
        # Provider transport endpoints are accounted in AI runtime rather than financial-data registry.
        if any(h in key[0] for h in ['openai.com','deepseek.com','googleapis.com','siliconflow.cn']):continue
        matched=registered.get(key,[])
        if not matched:
            for candidate,ids in registered.items():
                if candidate and candidate[0]==key[0] and candidate[2]==key[2] and ('*' in candidate[1] or '*' in key[1]):
                    pattern='^'+re.escape(candidate[1]).replace(r'\*',r'[^/]+')+'$'
                    if re.match(pattern,key[1]):matched+=ids
        result=results.setdefault(str(key),{'endpoint_family':key,'registry_ids':sorted(set(matched)),'source_locations':[]})
        result['source_locations'].append({'path':path,'line':x['line']})
    missing=[x for x in results.values() if not x['registry_ids']]
    out={'financial_url_families_discovered':len(results),'matched_families':len(results)-len(missing),'unmatched_lexical_candidates':missing,'all_families':list(results.values()),'limitations':'词法候选可能是证据URL、注释、库管理接口或静态公开页面；匹配不证明字段合同完整，未匹配须人工分类。'}
    (OUT/'audit/endpoint-coverage-check.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({k:v for k,v in out.items() if k not in ['all_families','limitations']},ensure_ascii=False))
if __name__=='__main__':main()
