# 从已鉴别的仓内技术审计报告只提取技术正文；不复制snapshot数据集、HTML或私人备份。
from pathlib import Path
import json,re,hashlib
ROOT=Path(__file__).resolve().parents[2];OUT=ROOT/'dot-migration-export'
def sanitize(s):
    s=re.sub(r'AIza[0-9A-Za-z_-]{20,}|\bsk-(?:proj-)?[A-Za-z0-9_-]{15,}','<CREDENTIAL_REDACTED>',s)
    s=re.sub(r'https?://[^\s<>\x22)]+','<HISTORICAL_URL_REDACTED>',s)
    s=re.sub(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}','<EMAIL_REDACTED>',s)
    s=re.sub(r'((?:apiKey|api_key|token|password|secret|userId|uid|appId)\s*[:=]\s*)[\x27\x22][^\x27\x22\n]+[\x27\x22]',r'\1<REDACTED>',s,flags=re.I)
    return s
def write(name,s):
    p=OUT/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(s,encoding='utf-8')
def main():
    reviewed=[];automatic=[];records=[]
    for p in sorted((ROOT/'artifacts').glob('*/artifact.json')):
        v=json.loads(p.read_text(encoding='utf-8-sig'));manifest=v.get('manifest',{})
        # This verified artifact layout is a technical report, not an asset backup.
        blocks=[b for b in manifest.get('blocks',[]) if b.get('type')=='markdown' and isinstance(b.get('body'),str)]
        text='\n\n'.join(b['body'] for b in blocks)
        rel=p.relative_to(ROOT).as_posix();target='history/'+p.parent.name+'.md'
        header=f"# 历史技术报告正文：{manifest.get('title',p.parent.name)}\n\n来源：`{rel}`，原文件SHA-256 `{hashlib.sha256(p.read_bytes()).hexdigest()}`。此处仅摘录manifest的Markdown正文；snapshot.datasets、HTML渲染、表格数据和sources载荷未导出。**历史陈述不等于当前工作区事实或本次测试结果。**URL、凭据式值与邮箱均遮蔽。\n\n"
        write(target,header+sanitize(text)+'\n');automatic.append(rel);records.append({'source':rel,'destination':target,'markdown_blocks':len(blocks),'snapshot_datasets_exported':False,'historical_status':'NOT_CURRENT_RUNTIME_PROOF'})
    docs=[ROOT/'artifacts/fund-tracker-pro-strategy-2026-08-26/source-notes.md',*sorted((ROOT/'artifacts/investment-assistant-remediation-2026-08-24').glob('*.md'))]
    for p in docs:
        rel=p.relative_to(ROOT).as_posix();dst='history/'+p.parent.name+'--'+p.name
        s=p.read_text(encoding='utf-8-sig');write(dst,'# 历史技术验收材料（非本次验证）\n\n来源：`'+rel+'`。仅技术审计/验收上下文；日期和代码终点属于历史，不能当作当前结果。URL、凭据式值与邮箱已遮蔽。\n\n'+sanitize(s))
        reviewed.append(rel);records.append({'source':rel,'destination':dst,'historical_status':'NOT_CURRENT_RUNTIME_PROOF'})
    write('history/README.md','本目录为仓内历史技术审计/验收正文的脱敏提取，未导出报告snapshot数据集、HTML重复渲染、scratch代码提取JSON、私人备份或真实资产。历史行号和版本只对当时的代码成立，不由当前源码行号验证器背书。当前事实以01–22及源码基线为准；历史对比见23。\n')
    write('23_HISTORICAL_AUDIT_CONTEXT.md','''# 历史技术材料与当前事实的对照

最初将artifacts统一作潜在敏感派生物仅盘点；随后经文件结构鉴别，确认其中有8份manifest/snapshot布局的技术审计报告及6份技术验收Markdown。此次只提取manifest Markdown正文和技术文档，保留原文件hash；不导出snapshot.datasets、HTML渲染、scratch提取文件或任何私人备份。详见history/和audit/history_receipt.json。历史正文经过URL/凭据式字段/邮箱遮蔽，不能当完整原始数据包。

## 已核实的历史文档冲突

|历史材料陈述|当前工作区事实|解释|
|---|---|---|
|2026-08-26 source-notes称市场决策有只读工具白名单及Provider/运行时双拦截|当前context-router恒FULL_REVIEW、旧market-decision mode不可达；只读没有移除全部写schema（05）|历史实现/设计已变化，不能移植旧安全保证|
|旧报告称NAV失败仍用1、fee未存|当前actionHandlers.js:375拒绝无效NAV，:397–400记录fee|旧缺陷不能冒充本次仍存在；当前仍有双写/余额截断边界|
|旧报告称所有市场记录经用户确认后保存|当前研究复核/机会可自动持久化（05/09）|当前Prompt与实际行为也有不一致，分开审计|
|旧source-notes记录873通过/1跳过、构建和Lint通过|只证明旧e8a180b等终点及当时环境|未在本次重跑全套，不纳入本次通过数|
|历史Firestore emulator有成功和环境启动失败记录|本次未运行或连接真实生产Rules/数据库|不能借旧7/7或旧失败推定本次环境结果|
|旧评估认为后验仅上证7/20日、报告只是文本、Archive手动采集|当前相应功能仍需以源码核对（09/14/15/22）|保留为历史研究脉络，避免把旧成熟度等级当现状|

来源主要为artifacts/fund-tracker-pro-strategy-2026-08-26/source-notes.md及2026-08-24验收Markdown。历史artifact正文保留演进脉络、旧风险假说、证据合同与当时验证边界；当前实现优先，真实历史资产/交易未采集或迁移。未逐提交恢复已删除Prompt，也未读取私人备份。
''')
    baseline=json.loads((OUT/'audit/baseline.json').read_text(encoding='utf-8'));remaining=[x['path'] for x in baseline['files'] if not x['content_audit_allowed'] and x['path'] not in reviewed+automatic]
    receipt={'files_reviewed':reviewed,'files_extracted_automatically':automatic,'scope':'Technical manifest markdown bodies and technical validation notes only; no snapshot datasets or private backups','initial_scope_exception':'These artifacts were initially metadata-only. Their technical-report layout was triaged before reading selected text. Baseline hashes are unchanged.','counts':{'historical_markdown_files_reviewed':len(reviewed),'report_body_files_extracted_automatically':len(automatic),'historical_copies':len(records),'remaining_metadata_only_entries':len(remaining)},'remaining_metadata_only':remaining,'exports':records,'traceability':[{'feature':'历史审计保证与当前运行差异','category':'historical_design','status':'HISTORICAL_NOT_CURRENT_PROOF','source':'artifacts/fund-tracker-pro-strategy-2026-08-26/source-notes.md','function':'current code facts / validation sections','line':1,'tests':'历史结果不计入本次测试','validation':'Current comparisons source-reviewed in05/09 and actionHandlers:375–438','notes':'Readonly whitelist / NAV fallback1 / fee persistence statements have changed.'}]}
    write('audit/history_receipt.json',json.dumps(receipt,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(receipt['counts']))
if __name__=='__main__':main()
