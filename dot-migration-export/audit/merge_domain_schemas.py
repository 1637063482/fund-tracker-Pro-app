# 合并已终态模块的细分Schema依赖为自包含中央定义，保留原域Schema和来源。
from pathlib import Path
import json,hashlib
OUT=Path(__file__).resolve().parents[1]
def main():
    target=OUT/'10_ENTITY_SCHEMAS.json';central=json.loads(target.read_text(encoding='utf-8'));defs=central['$defs'];domains=[]
    for source,prefix in [('schemas/archive_entities.schema.json','archive__'),('schemas/evidence_telemetry.schema.json','telemetry__')]:
        p=OUT/source
        if not p.is_file():raise RuntimeError('Missing completed domain schema '+source)
        s=json.loads(p.read_text(encoding='utf-8'));local=s.get('$defs',s.get('definitions',{}))
        if not local:raise RuntimeError('Domain schema must provide named definitions: '+source)
        names={k:prefix+k for k in local}
        def rewrite(v):
            if isinstance(v,list):return [rewrite(x) for x in v]
            if not isinstance(v,dict):return v
            result={}
            for k,x in v.items():
                if k=='$ref' and isinstance(x,str):
                    for token in ['#/$defs/','#/definitions/']:
                        if x.startswith(token):
                            name,*tail=x[len(token):].split('/')
                            if name in names:x='#/$defs/'+names[name]+('' if not tail else '/'+('/'.join(tail)))
                if k=='$id':continue
                result[k]=rewrite(x)
            return result
        for old,new in names.items():defs[new]=rewrite(local[old])
        domains.append({'source':source,'prefix':prefix,'definitions':len(local),'definition_names':names,'source_sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'note':'原域内JSON指针重命名并合入10；不把建议迁移字段说成当前存储字段。'})
    central['x-domain-index']=domains
    target.write_text(json.dumps(central,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (OUT/'audit/domain-schema-merge.json').write_text(json.dumps({'domains':domains,'central_definitions':len(defs)},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'central_definitions':len(defs),'domains':[{k:v for k,v in d.items() if k in ['source','definitions']} for d in domains]}))
if __name__=='__main__':main()
