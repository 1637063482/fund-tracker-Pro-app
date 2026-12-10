# 记录只读审计范围、代码哈希和工作区版本，不读取私人备份或生产数据。
from pathlib import Path
import subprocess, hashlib, json
from datetime import datetime, timezone, timedelta

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'dot-migration-export'
EXCLUDED_DIRS = {'.git', 'node_modules', 'dist', '.local-backups', '.agents', '.claude', '.gemini', '.vscode', '.pytest_cache', '__pycache__', 'dot-migration-export', 'assets', 'icons'}
TEXT_SUFFIXES = {'.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.md', '.json', '.toml', '.yaml', '.yml', '.rules', '.html', '.css', '.txt', '.ps1', '.xml', '.gradle', '.properties'}

def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True, encoding='utf-8').strip()

def candidates():
    import os
    for folder, dirs, files in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDED_DIRS and not d.startswith('.'))
        for name in sorted(files):
            p = Path(folder) / name
            rel = p.relative_to(ROOT).as_posix()
            if p.suffix.lower() not in TEXT_SUFFIXES or name.startswith('.env') or any(t in name.lower() for t in ['service-account', 'serviceaccount', 'credential', 'keystore', 'google-services', 'local.properties']):
                continue
            # Cached artifacts and scratch JSON can contain private application exports: inventory paths only below.
            if rel.startswith('artifacts/') or name.startswith('scratch_'):
                yield p, False
            else:
                yield p, True

def main():
    rows=[]
    for p, inspectable in candidates():
        data=p.read_bytes()
        rows.append({'path':p.relative_to(ROOT).as_posix(),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'lines':data.count(b'\n')+1,'content_audit_allowed':inspectable,'scope_note':'source/document/test/config' if inspectable else 'metadata only; may contain private data'})
    baseline={'captured_at':datetime.now(timezone(timedelta(hours=9))).isoformat(),'timezone':'Asia/Tokyo','branch':git('branch','--show-current'),'head':git('rev-parse','HEAD'),'status_porcelain':git('status','--porcelain=v1','--untracked-files=all'),'scope':'Current local workspace, including uncommitted files; excludes credentials, private backups, build/dependency trees. No production database access.','files':rows}
    (OUT/'audit').mkdir(parents=True,exist_ok=True)
    (OUT/'audit'/'baseline.json').write_text(json.dumps(baseline,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'files':len(rows),'inspectable_files':sum(r['content_audit_allowed'] for r in rows),'branch':baseline['branch'],'head':baseline['head']},ensure_ascii=False))

if __name__=='__main__': main()
