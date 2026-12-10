# 仅打包独立导出目录，保留文件哈希；不包含编译缓存或ZIP自身。
from pathlib import Path
import json,hashlib,zipfile
ROOT=Path(__file__).resolve().parents[2]; OUT=ROOT/'dot-migration-export'
def eligible(p):return p.is_file() and '__pycache__' not in p.parts and p.suffix not in {'.pyc','.zip'}
def main():
    validation=json.loads((OUT/'audit/export-validation.json').read_text(encoding='utf-8'))
    if validation['status']!='PASS':raise RuntimeError('Export validation must PASS before packaging')
    manifest=[]
    for p in sorted(OUT.rglob('*')):
        if eligible(p) and p.relative_to(OUT).as_posix()!='audit/package-manifest.json':
            manifest.append({'path':p.relative_to(OUT).as_posix(),'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
    m={'manifest_version':'1.0','count':len(manifest),'note':'SHA-256 covers all package files except the manifest itself; __pycache__,pyc and zip excluded.','files':manifest}
    (OUT/'audit/package-manifest.json').write_text(json.dumps(m,ensure_ascii=False,indent=2),encoding='utf-8')
    target=ROOT/'dot-migration-export.zip'
    with zipfile.ZipFile(target,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for p in sorted(OUT.rglob('*')):
            if eligible(p):z.write(p,'dot-migration-export/'+p.relative_to(OUT).as_posix())
    with zipfile.ZipFile(target) as z:
        error=z.testzip()
        if error:raise RuntimeError('CRC verification failed: '+error)
        count=len(z.namelist())
    digest=hashlib.sha256(target.read_bytes()).hexdigest()
    (ROOT/'dot-migration-export.zip.sha256').write_text(digest+'  dot-migration-export.zip\n',encoding='ascii')
    print(json.dumps({'zip':str(target),'bytes':target.stat().st_size,'files':count,'sha256':digest,'crc':'PASS'}))
if __name__=='__main__':main()
