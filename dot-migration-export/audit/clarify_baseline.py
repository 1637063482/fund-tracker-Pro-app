# 区分审计启动前已有修改与基线捕获脚本自身的新文件，不重写源文件指纹。
from pathlib import Path
import json
OUT=Path(__file__).resolve().parents[1]
def main():
    p=OUT/'audit/baseline.json'; v=json.loads(p.read_text(encoding='utf-8'))
    status=v.get('status_porcelain','').splitlines()
    v['preexisting_status_porcelain']='\n'.join(x for x in status if 'dot-migration-export/' not in x)
    v['audit_created_status_at_capture']=[x for x in status if 'dot-migration-export/' in x]
    v['baseline_note']='源文件哈希在模块写入前捕获。原始git状态保留；preexisting_status_porcelain排除已经创建的审计脚本自身。首轮git status亦确认同一分支和这些已有修改。'
    p.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('Baseline status provenance clarified; original file hashes unchanged.')
if __name__=='__main__':main()
