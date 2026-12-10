# 交叉核验JSON、Schema、源码引用、基线完整性与敏感信息模式；绝不输出可疑值。
from pathlib import Path
import json,re,hashlib,sys,subprocess
from datetime import datetime,timezone,timedelta
import jsonschema
ROOT=Path(__file__).resolve().parents[2]; OUT=ROOT/'dot-migration-export'
REQUIRED=['00_README.md','01_PROJECT_ARCHITECTURE.md','02_FINANCIAL_DATA_SOURCES.md','03_DATA_SOURCE_REGISTRY.json','04_QUANTITATIVE_METHODS.md','05_AI_RUNTIME_ARCHITECTURE.md','06_PROMPT_LIBRARY.md','07_TOOL_CATALOG.json','08_SCORING_AND_DECISION_AUDIT.md','09_ASSET_AND_MEMORY_MODEL.md','10_ENTITY_SCHEMAS.json','11_INVESTMENT_WORKFLOW.md','12_NEWS_AND_MACRO_RESEARCH.md','13_DATA_QUALITY_AND_EVIDENCE.md','14_AUTOMATION_AND_REPORTING.md','15_BACKTEST_AND_REVIEW.md','16_DOT_MIGRATION_ARCHITECTURE.md','17_USER_INVESTMENT_CONSTRAINTS.md','18_MIGRATION_GAP_ANALYSIS.md','19_TRACEABILITY_MATRIX.csv','20_ASSET_IMPORT_TEMPLATE.json','MASTER_CONTEXT.md','AUDIT_SUMMARY.md']
TEXT={'.md','.json','.jsonl','.js','.mjs','.py','.csv','.txt'}
REQUIRED.extend(['21_EVIDENCE_RECOVERY_AND_TELEMETRY.md','22_ARCHIVE_ENTITY_MODEL.md','23_HISTORICAL_AUDIT_CONTEXT.md'])
PATTERNS={
 'google_api_key':r'AIza[0-9A-Za-z_-]{30,}',
 'openai_style_key':r'\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}',
 'private_key':r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
 'jwt':r'\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{15,}',
 'embedded_bearer':r'Bearer\s+[A-Za-z0-9_-]{25,}',
 'credentialed_url':r'https?://[^/\s:@]+:[^/\s@]+@',
 'secret_query':r'[?&](?:api_?key|access_token|token|secret|password|ut)=(?!<|\{|\$|REDACTED|%3C)[A-Za-z0-9_-]{12,}'
}
def reject_json_constant(value):raise ValueError('Non-standard JSON constant: '+value)
def unique_json_object(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise ValueError('Duplicate JSON object key: '+key)
        result[key]=value
    return result

def main():
    problems=[]; parsed=[]; schemas=[]; leaks=[]; refs=[]
    for name in REQUIRED:
        if not (OUT/name).is_file():problems.append({'kind':'missing_deliverable','path':name})
    for folder in ['prompts','algorithms','schemas','examples']:
        if not (OUT/folder).is_dir():problems.append({'kind':'missing_directory','path':folder})
    instance_checks=[]
    if (OUT/'10_ENTITY_SCHEMAS.json').exists() and (OUT/'20_ASSET_IMPORT_TEMPLATE.json').exists():
        try:
            entity_schema=json.loads((OUT/'10_ENTITY_SCHEMAS.json').read_text(encoding='utf-8-sig'))
            template=json.loads((OUT/'20_ASSET_IMPORT_TEMPLATE.json').read_text(encoding='utf-8-sig'))
            jsonschema.validators.validator_for(entity_schema)(entity_schema).validate(template)
            instance_checks.append({'instance':'20_ASSET_IMPORT_TEMPLATE.json','schema':'10_ENTITY_SCHEMAS.json','status':'PASS'})
        except Exception as e:problems.append({'kind':'invalid_template_instance','error':str(e)[:500]})
    if (OUT/'07_TOOL_CATALOG.json').exists():
        try:
            catalog=json.loads((OUT/'07_TOOL_CATALOG.json').read_text(encoding='utf-8-sig'))
            for definition in catalog['definitions']:
                jsonschema.Draft202012Validator.check_schema(definition['function']['parameters'])
                schemas.append('07_TOOL_CATALOG.json#'+definition['function']['name'])
            source=(ROOT/'src/utils/ai/tools/handlers.js').read_text(encoding='utf-8-sig')
            handlers=set(re.findall(r"\['([a-z_]+)',\s*handle",source))
            names={x['function']['name'] for x in catalog['definitions']}
            if names!=handlers:problems.append({'kind':'tool_handler_name_mismatch','missing_handlers':sorted(names-handlers),'missing_definitions':sorted(handlers-names)})
            instance_checks.append({'catalog':'07_TOOL_CATALOG.json','tool_parameter_schemas':len(names),'matching_handlers':len(handlers),'status':'PASS' if names==handlers else 'FAIL'})
        except Exception as e:problems.append({'kind':'invalid_tool_catalog','error':str(e)[:500]})
    for name, key in [('algorithms/manifest.json',None),('prompts/manifest.json','runtime_source_copies')]:
        if not (OUT/name).exists():continue
        manifest=json.loads((OUT/name).read_text(encoding='utf-8-sig'))
        records=manifest if key is None else manifest[key]
        for record in records:
            for field,base,pathfield in [('source_sha256',ROOT,'source'),('output_sha256',OUT,'destination')]:
                if field in record and hashlib.sha256((base/record[pathfield]).read_bytes()).hexdigest()!=record[field]:
                    problems.append({'kind':'copy_manifest_hash_mismatch','manifest':name,'path':record[pathfield]})
    for p in sorted(OUT.rglob('*')):
        if not p.is_file() or '__pycache__' in p.parts or p.suffix not in TEXT:continue
        rel=p.relative_to(OUT).as_posix(); s=p.read_text(encoding='utf-8-sig')
        if p.suffix=='.json':
            try:v=json.loads(s,parse_constant=reject_json_constant,object_pairs_hook=unique_json_object);parsed.append(rel)
            except Exception as e:problems.append({'kind':'invalid_json','path':rel,'error':str(e)});continue
            # Validate JSON Schema documents recursively when an explicit dialect exists.
            def check_schema(value,where):
                if isinstance(value,dict):
                    if '$schema' in value:
                        try:jsonschema.validators.validator_for(value).check_schema(value);schemas.append(where)
                        except Exception as e:problems.append({'kind':'invalid_schema','path':where,'error':str(e)[:300]})
                    else:
                        for k,x in value.items():check_schema(x,where+'/'+k)
                elif isinstance(value,list):
                    for i,x in enumerate(value):check_schema(x,where+'/'+str(i))
            check_schema(v,rel)
            if isinstance(v,dict) and '$schema' in v:
                def local_refs(value):
                    if isinstance(value,dict):
                        if isinstance(value.get('$ref'),str) and value['$ref'].startswith('#/'):
                            pointer=value['$ref'];node=v
                            try:
                                for key in pointer[2:].split('/'):
                                    key=key.replace('~1','/').replace('~0','~')
                                    node=node[int(key)] if isinstance(node,list) else node[key]
                            except (KeyError,IndexError,ValueError,TypeError):problems.append({'kind':'unresolved_local_schema_reference','path':rel,'reference':pointer})
                        for x in value.values():local_refs(x)
                    elif isinstance(value,list):
                        for x in value:local_refs(x)
                local_refs(v)
            if rel=='03_DATA_SOURCE_REGISTRY.json':
                ids=[x['id'] for x in v['sources']]
                if len(ids)!=len(set(ids)):problems.append({'kind':'duplicate_data_source_ids'})
        for kind,pattern in PATTERNS.items():
            for match in re.finditer(pattern,s,re.I):
                leaks.append({'kind':kind,'path':rel,'line':s[:match.start()].count('\n')+1})
        # Concrete code line references; avoid matching network URLs or generated artifacts.
        for match in re.finditer(r'(?<![A-Za-z0-9_/])((?:src|scripts|docs|public)/[A-Za-z0-9_./-]+\.(?:js|jsx|mjs|py|md|rules|json)):(?:L)?(\d+)',s):
            if rel.startswith('history/'):continue # 历史行号只对应当时版本，不与当前源码混验。
            path,line=match.group(1),int(match.group(2)); target=ROOT/path
            if not target.is_file():problems.append({'kind':'missing_source_reference','path':rel,'source':path,'line':line})
            else:
                length=target.read_bytes().count(b'\n')+1
                if line<1 or line>length:problems.append({'kind':'invalid_line_reference','path':rel,'source':path,'line':line})
                else:refs.append((path,line))
    baseline=json.loads((OUT/'audit/baseline.json').read_text(encoding='utf-8')); changed=[]
    git=lambda *args:subprocess.check_output(['git',*args],cwd=ROOT,text=True,encoding='utf-8').strip()
    final_head=git('rev-parse','HEAD');final_branch=git('branch','--show-current')
    git_status=git('status','--porcelain=v1','--untracked-files=all')
    non_export_status='\n'.join(x for x in git_status.splitlines() if 'dot-migration-export' not in x)
    preexisting_status=baseline.get('preexisting_status_porcelain','')
    state={'head':final_head,'branch':final_branch,'preexisting_status_preserved':non_export_status==preexisting_status,'workspace_status_excluding_export':non_export_status,'git_committed_or_pushed_by_audit':False}
    (OUT/'audit/final-git-state.json').write_text(json.dumps(state,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    if final_head!=baseline['head'] or final_branch!=baseline['branch']:problems.append({'kind':'git_version_changed_since_baseline'})
    if non_export_status!=preexisting_status:problems.append({'kind':'preexisting_workspace_status_changed_since_baseline'})
    for row in baseline['files']:
        p=ROOT/row['path']
        if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=row['sha256']:changed.append(row['path'])
    if changed:problems.append({'kind':'original_file_changed_since_baseline','paths':changed})
    if leaks:problems.append({'kind':'sensitive_pattern_candidates','count':len(leaks)})
    result={'checked_at':datetime.now(timezone(timedelta(hours=9))).isoformat(),'status':'PASS' if not problems else 'FAIL','required_deliverables':len(REQUIRED),'json_files_validated':len(parsed),'schema_documents_validated':len(schemas),'instance_and_tool_checks':instance_checks,'distinct_concrete_source_line_references':len(set(refs)),'baseline_files_checked':len(baseline['files']),'baseline_files_changed':changed,'sensitive_candidates':leaks,'limitations':['Pattern scan is not proof that every possible secret form is impossible. No private backup or production data read.','Line reference check verifies path existence and range, not semantic truth. Semantic cross-review is separate.','JSON Schema meta-validation checks schemas, not production database instances.'],'problems':problems}
    (OUT/'audit/export-validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({k:v for k,v in result.items() if k not in ['limitations','sensitive_candidates']},ensure_ascii=False))
    if leaks:print(json.dumps({'sensitive_candidate_locations_only':leaks},ensure_ascii=False))
    return 0 if not problems else 1
if __name__=='__main__':sys.exit(main())
