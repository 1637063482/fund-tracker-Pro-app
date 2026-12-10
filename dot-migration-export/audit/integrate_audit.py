# 汇总终态审计回执、覆盖、计数和追溯矩阵；不改动业务文件。
from pathlib import Path
import json,csv,re,hashlib
from datetime import datetime,timezone,timedelta
ROOT=Path(__file__).resolve().parents[2]; OUT=ROOT/'dot-migration-export'

def norm(path):
    value=str(path).replace('\\','/')
    root=ROOT.as_posix()+'/'
    return value[len(root):] if value.startswith(root) else value.removeprefix('./')

def main():
    baseline=json.loads((OUT/'audit/baseline.json').read_text(encoding='utf-8'))
    scan=json.loads((OUT/'audit/source-scan-index.json').read_text(encoding='utf-8'))
    receipts=[]; reviewed=set(); traces=[];automatic_history=set()
    guidance=[]
    for name in ['data_receipt.json','ai_receipt.json','entities_receipt.json','quant_receipt.json','primary-review-receipt.json','ai_evidence_receipt.json','archive_entities_receipt.json','history_receipt.json']:
        p=OUT/'audit'/name
        if not p.exists():raise RuntimeError('Missing terminal audit receipt: '+name)
        v=json.loads(p.read_text(encoding='utf-8')); receipts.append({'file':'audit/'+name,'counts':v.get('counts'),'validation':v.get('validation',v.get('test_results')),'contradictions':v.get('contradictions',v.get('contradictions_and_gaps')),'gaps':v.get('gaps')})
        for item in v.get('files_reviewed',v.get('filesReviewed',[])):
            p=norm(item.get('path',item.get('file',''))) if isinstance(item,dict) else norm(item)
            if ':' in p or p.startswith('dot-migration-export/'):
                guidance.append(p)
            else:reviewed.add(p)
        for row in v.get('traceability',[]):traces.append(row)
        automatic_history.update(v.get('files_extracted_automatically',[]))
    catalog=json.loads((OUT/'07_TOOL_CATALOG.json').read_text(encoding='utf-8'))
    tool_source=(ROOT/'src/utils/ai/tools-definitions.js').read_text(encoding='utf-8-sig')
    handler_source=(ROOT/'src/utils/ai/tools/handlers.js').read_text(encoding='utf-8-sig')
    for definition in catalog['definitions']:
        name=definition['function']['name']
        m=re.search(r"name\s*:\s*['\"]"+re.escape(name)+r"['\"]",tool_source)
        h=re.search(r"\['"+re.escape(name)+r"',\s*(\w+)\]",handler_source)
        handler=h.group(1) if h else ''
        start=re.search(r'(?:const|function)\s+'+re.escape(handler)+r'\b',handler_source) if handler else None
        traces.append({'feature':name,'category':'ai_tool_schema_and_handler','status':'REGISTERED; exposure conditional; see 07','source':['src/utils/ai/tools-definitions.js','src/utils/ai/tools/handlers.js'],'function':handler,'line':[tool_source[:m.start()].count('\n')+1 if m else None,handler_source[:start.start()].count('\n')+1 if start else None],'tests':'audit/ai_receipt.json；暴露/通道验证不等于每个handler全部路径实测','validation':'27 schemas/27 handlers independently crosschecked; no live API','notes':definition.get('runtimePermissions',{})})
    registry=json.loads((OUT/'03_DATA_SOURCE_REGISTRY.json').read_text(encoding='utf-8'))
    existing_features={str(row.get('feature','')) for row in traces}
    for item in registry['sources']:
        if item['id'] in existing_features:continue
        traces.append({'feature':item['id'],'category':'financial_data_interface','status':item.get('implementationStatus',item.get('status','')),'source':item.get('sourceRefs',[]),'function':item.get('libraryFunction',item.get('function',item.get('functionName','见sourceRefs及02/03解析函数说明'))),'line':'见sourceRefs精确行号','tests':item.get('verification',{}).get('test',[]),'validation':item.get('verification',{}),'notes':item.get('parsingAndDerivation','')})
    covered=[]
    for row in baseline['files']:
        p=row['path']; covered.append({'path':p,'sha256':row['sha256'],'bytes':row['bytes'],'review':'SEMANTIC_MODULE_REVIEW' if p in reviewed else 'TECHNICAL_HISTORY_BODY_EXTRACTION' if p in automatic_history else 'FULL_TEXT_LEXICAL_SCAN' if row['content_audit_allowed'] else 'METADATA_ONLY_DUPLICATE_OR_POTENTIALLY_SENSITIVE','initial_content_audit_allowed':row['content_audit_allowed']})
    # Retain reviewed files not present in the initial suffix-based inventory, but do not claim a baseline hash for them.
    additional=sorted(p for p in reviewed if p not in {x['path'] for x in covered} and p)
    for p in additional:
        target=ROOT/p
        covered.append({'path':p,'review':'SEMANTIC_MODULE_REVIEW_ADDITIONAL','exists':target.is_file()})
    counts={'baseline_files':len(baseline['files']),'eligible_text_files_scanned':scan['files_scanned'],'semantic_module_review_files':len(reviewed),'technical_history_bodies_extracted':len(automatic_history),'initial_metadata_only_scope_entries':sum(not x['content_audit_allowed'] for x in baseline['files']),'metadata_only_privacy_excluded':sum(x['review']=='METADATA_ONLY_DUPLICATE_OR_POTENTIALLY_SENSITIVE' for x in covered),'traceability_rows':len(traces)}
    result={'version':'1.0','baseline_head':baseline['head'],'branch':baseline['branch'],'captured_at':baseline['captured_at'],'count_definitions':{'semantic_module_review_files':'模块审计回执实际读取的仓内文件去重并集；排除导出文件及外部规则；局部定向读取与完整读取不混称逐行人工认证','eligible_text_files_scanned':'在允许范围内实际解码扫描全部内容的文件数；不等于语义审计','baseline_files':'基线哈希盘点；含仅元数据盘点的材料'},'counts':counts,'files':covered,'external_guidance_or_generated_context':sorted(set(guidance)),'module_receipts':receipts}
    (OUT/'audit/coverage-report.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    fields=['feature','category','status','source','function','line','tests','validation','notes']
    with (OUT/'19_TRACEABILITY_MATRIX.csv').open('w',encoding='utf-8-sig',newline='') as fp:
        writer=csv.DictWriter(fp,fieldnames=fields,extrasaction='ignore');writer.writeheader()
        for row in traces:
            out={}
            for key in fields:
                value=row.get(key,'')
                out[key]=json.dumps(value,ensure_ascii=False) if isinstance(value,(dict,list)) else value
            writer.writerow(out)
    print(json.dumps(counts,ensure_ascii=False))
if __name__=='__main__':main()
